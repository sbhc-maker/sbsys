import {AmaranthSessionExpired,erpLogin,buildAmaranthBatches,checkAmaranthStock,readAmaranthLots,writeAmaranthBatch} from './amaranth-upload.js';

export function attachAmaranthUpload(button,getRows,notice,inventoryButton,getWarehouse,applyInventory){
 const dialog=document.createElement('dialog');
 dialog.innerHTML='<form><h2>아마란스 ERP 로그인</h2><div class="erp-form"><label>아이디<input name="id" required autocomplete="username"></label><label>비밀번호<input name="password" type="password" required autocomplete="current-password"></label><label>사원번호<input name="employee" required maxlength="100"></label></div><p role="alert"></p><div class="actions"><button class="primary" type="submit">로그인</button><button class="secondary" type="button">닫기</button></div></form>';
 document.body.append(dialog);
 const form=dialog.querySelector('form'),error=form.querySelector('[role=alert]'),login=form.querySelector('[type=submit]');
 form.querySelector('[type=button]').onclick=()=>dialog.close();
 const connection=document.getElementById('amaranth-login'),status=document.getElementById('amaranth-status');
 // 로그인 유지: 아마란스 세션(토큰·서명키·사원/부서 코드)만 이 브라우저 localStorage에 보관한다. 비밀번호는 저장하지 않는다.
 // 아마란스가 세션을 만료(401)시키거나 로그아웃을 누르면 지운다.
 const sessionKey='sbsys-amaranth-session-v1';
 function loadSession(){
  try{const value=JSON.parse(localStorage.getItem(sessionKey)||'null');
   return value&&typeof value.token==='string'&&typeof value.signKey==='string'&&typeof value.empCd==='string'?value:undefined;}catch{return undefined;}
 }
 function setSession(value){
  session=value;
  try{if(value)localStorage.setItem(sessionKey,JSON.stringify(value));else localStorage.removeItem(sessionKey);}catch{}
  showConnection();
 }
 let session=loadSession();
 function showConnection(){
  status.textContent=session?'ERP 로그인됨':'ERP 미로그인';
  status.dataset.connected=String(Boolean(session));
  connection.textContent=session?'ERP 로그아웃':'아마란스 로그인';
 }
 connection.onclick=()=>{
  if(session){setSession(undefined);return;}
  error.textContent='';dialog.showModal();
 };
 function requireSession(action){
  if(!session){notice('상단 오른쪽에서 아마란스에 먼저 로그인하세요.',true);return;}
  void action();
 }
 showConnection();
 // 한 번 로그인한 사원번호는 로그아웃해도 기억해 다음 로그인 때 미리 채운다(비밀이 아닌 값).
 const employeeKey='sbsys-amaranth-employee-v1';
 try{form.elements.employee.value=session?.empCd||localStorage.getItem(employeeKey)||'';}catch{}
 inventoryButton.onclick=()=>requireSession(updateInventory);
 button.onclick=()=>requireSession(upload);
 form.onsubmit=async event=>{
  event.preventDefault();
  if(login.disabled)return;
  login.disabled=true;error.textContent='';
  const fields=new FormData(form);
  form.elements.password.value='';
  try{
   setSession(await erpLogin(String(fields.get('id')).trim(),String(fields.get('password')),String(fields.get('employee'))));
   try{localStorage.setItem(employeeKey,String(fields.get('employee')).trim());}catch{}
   dialog.close();
  }catch(cause){error.textContent=cause.message;}
  finally{login.disabled=false;}
 };
 async function updateInventory(){
  if(inventoryButton.disabled)return;
  inventoryButton.disabled=true;connection.disabled=true;
  try{
   const warehouse=getWarehouse();
   const rows=await readAmaranthLots(session,{warehouse});
   applyInventory(rows,warehouse);
  }catch(cause){if(cause instanceof AmaranthSessionExpired){setSession(undefined);}notice(cause.message,true);}
  finally{inventoryButton.disabled=false;connection.disabled=false;}
 }
 async function upload(){
  const numbers=[];
  try{
   if(!navigator.locks)throw Error('ERP 등록은 HTTPS 연결이 필요합니다.');
   const rows=getRows();
   const batches=buildAmaranthBatches(rows,session);
   const returns=rows.filter(row=>Number(row.SO_QT)<0).length;
   if(!batches.length)throw Error('등록할 양수 출고 행이 없습니다. 취소 행은 엑셀을 사용하세요.');
   const count=batches.reduce((total,batch)=>total+batch.detail.length,0);
   if(!window.confirm('ERP에 출고 '+count+'행 / 전표 '+batches.length+'건을 등록합니다.'+
      (returns?' 음수 취소 '+returns+'행은 엑셀로 처리하세요.':'')+'\n기존 엑셀 또는 ERP 직접 등록과 중복되지 않는지 확인하셨습니까?'))return;
   button.disabled=true;connection.disabled=true;
   await navigator.locks.request('sbsys-amaranth-upload',async()=>{
    const pending=[];
    for(const batch of batches){
     const withoutEmployee=({empCd,deptCd,divCd,insertId,...row})=>row;
     const keyData=[batch.header.map(withoutEmployee),batch.detail.map(row=>JSON.stringify(withoutEmployee(row))).sort()];
     const bytes=new TextEncoder().encode(JSON.stringify(keyData));
     const digest=await crypto.subtle.digest('SHA-256',bytes);
     const key='sbsys-erp-write-'+Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
     const prior=window.localStorage.getItem(key);
     // 이전 전송이 실패·중단돼 'pending'으로 남은 자료는 확인 절차 없이 다시 등록한다.
     if(!prior||prior==='pending')pending.push({batch,key});
     // ERP에서 삭제하고 다시 올리는 경우가 있으므로, 이미 올린 이력이 있으면 막지 않고 물어본다.
     else{
      const header=batch.header[0];
      if(window.confirm('한 번 올린 이력이 있습니다 (출고번호 '+prior+' · '+header.isuDt+' · 고객 '+header.trCd+' · '+batch.detail.length+'행).\n다시 올리시겠습니까?'))pending.push({batch,key});
     }
    }
    if(!pending.length){notice('등록할 출고 자료가 없습니다. 이미 올린 자료를 다시 올리지 않았습니다.');return;}
    await checkAmaranthStock(session,pending.map(row=>row.batch));
    for(const {batch,key} of pending){
     window.localStorage.setItem(key,'pending');
     let number;
     try{number=await writeAmaranthBatch(session,batch);}
     catch(cause){window.localStorage.removeItem(key);throw cause;}
     numbers.push(number);
     window.localStorage.setItem(key,number);
    }
    notice('ERP 출고등록 완료 · '+numbers.join(', '));
   });
  }catch(cause){if(cause instanceof AmaranthSessionExpired){setSession(undefined);}notice((numbers.length?'등록 완료 '+numbers.join(', ')+' · ':'')+cause.message,true);}
  finally{connection.disabled=false;try{getRows();button.disabled=false;}catch{button.disabled=true;}}
 }
}
