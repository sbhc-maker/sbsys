import {AmaranthSessionExpired,erpLogin,buildAmaranthBatches,checkAmaranthStock,readAmaranthLots,writeAmaranthBatch} from './amaranth-upload.js';

export function attachAmaranthUpload(button,getRows,notice,inventoryButton,getWarehouse,applyInventory){
 const dialog=document.createElement('dialog');
 dialog.innerHTML='<form><h2>아마란스 ERP 로그인</h2><div class="erp-form"><label>아이디<input name="id" required autocomplete="username"></label><label>비밀번호<input name="password" type="password" required autocomplete="current-password"></label><label>사원번호<input name="employee" required maxlength="100"></label></div><p role="alert"></p><div class="actions"><button class="primary" type="submit">로그인</button><button class="secondary" type="button">닫기</button></div></form>';
 document.body.append(dialog);
 const form=dialog.querySelector('form'),error=form.querySelector('[role=alert]'),login=form.querySelector('[type=submit]');
 form.querySelector('[type=button]').onclick=()=>dialog.close();
 const connection=document.getElementById('amaranth-login'),status=document.getElementById('amaranth-status');
 let session;
 function showConnection(){
  status.textContent=session?'ERP 로그인됨':'ERP 미로그인';
  status.dataset.connected=String(Boolean(session));
  connection.textContent=session?'ERP 로그아웃':'아마란스 로그인';
 }
 connection.onclick=()=>{
  if(session){session=undefined;showConnection();return;}
  error.textContent='';dialog.showModal();
 };
 function requireSession(action){
  if(!session){notice('상단 오른쪽에서 아마란스에 먼저 로그인하세요.',true);return;}
  void action();
 }
 inventoryButton.onclick=()=>requireSession(updateInventory);
 button.onclick=()=>requireSession(upload);
 form.onsubmit=async event=>{
  event.preventDefault();
  if(login.disabled)return;
  login.disabled=true;error.textContent='';
  const fields=new FormData(form);
  form.elements.password.value='';
  try{
   session=await erpLogin(String(fields.get('id')).trim(),String(fields.get('password')),String(fields.get('employee')));
   dialog.close();
   showConnection();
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
  }catch(cause){if(cause instanceof AmaranthSessionExpired){session=undefined;showConnection();}notice(cause.message,true);}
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
     const withoutEmployee=({empCd,deptCd,divCd,...row})=>row;
     const keyData=[batch.header.map(withoutEmployee),batch.detail.map(row=>JSON.stringify(withoutEmployee(row))).sort()];
     const bytes=new TextEncoder().encode(JSON.stringify(keyData));
     const digest=await crypto.subtle.digest('SHA-256',bytes);
     const key='sbsys-erp-write-'+Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
     const prior=window.localStorage.getItem(key);
     if(prior==='pending'){
      const header=batch.header[0];
      const checked=window.prompt('이전 ERP 전송 결과 확인이 필요합니다. '+header.isuDt+' · 고객 '+header.trCd+' · 창고 '+header.whCd+' · '+batch.detail.length+'행을 ERP에서 대조하세요. 실제 출고번호를 입력하거나, 전표가 없음을 확인한 경우에만 미등록을 입력하세요.');
      if(checked===null)return;
      const value=checked.trim();
      if(value==='미등록'){
       window.localStorage.removeItem(key);
       notice('미등록으로 기록했습니다. ERP 출고등록을 다시 눌러 재시도할 수 있습니다.');
      }else if(/^[A-Za-z0-9-]{1,60}$/.test(value)){
       window.localStorage.setItem(key,value);
       notice('ERP 출고번호 '+value+' 기록 완료.');
      }else throw Error('ERP 출고번호 또는 미등록을 입력하세요.');
      return;
     }
     if(!prior)pending.push({batch,key});
    }
    if(!pending.length){notice('이 브라우저에서 동일한 출고 자료를 이미 등록했습니다.');return;}
    await checkAmaranthStock(session,pending.map(row=>row.batch));
    for(const {batch,key} of pending){
     window.localStorage.setItem(key,'pending');
     let number;
     try{number=await writeAmaranthBatch(session,batch);}
     catch(cause){if(cause instanceof AmaranthSessionExpired)window.localStorage.removeItem(key);throw cause;}
     numbers.push(number);
     window.localStorage.setItem(key,number);
    }
    notice('ERP 출고등록 완료 · '+numbers.join(', '));
   });
  }catch(cause){if(cause instanceof AmaranthSessionExpired){session=undefined;showConnection();}notice((numbers.length?'등록 완료 '+numbers.join(', ')+' · ':'')+cause.message,true);}
  finally{connection.disabled=false;try{getRows();button.disabled=false;}catch{button.disabled=true;}}
 }
}
