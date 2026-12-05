import {erpLogin,buildAmaranthBatches,checkAmaranthStock,readAmaranthLots,writeAmaranthBatch} from './amaranth-upload.js';

export function attachAmaranthUpload(button,getRows,notice,inventoryButton,getWarehouse,applyInventory){
 const dialog=document.createElement('dialog');
 dialog.innerHTML='<form><h2>아마란스 ERP 로그인</h2><div class="erp-form"><label>아이디<input name="id" required autocomplete="username"></label><label>비밀번호<input name="password" type="password" required autocomplete="current-password"></label><label>사원번호<input name="employee" required maxlength="100"></label></div><p role="alert"></p><div class="actions"><button class="primary" type="submit">로그인</button><button class="secondary" type="button">닫기</button></div></form>';
 document.body.append(dialog);
 const form=dialog.querySelector('form'),error=form.querySelector('[role=alert]'),login=form.querySelector('[type=submit]');
 form.querySelector('[type=button]').onclick=()=>dialog.close();
 let session,requestedInventory=false;
 inventoryButton.onclick=()=>{if(session)void updateInventory();else{requestedInventory=true;error.textContent='';dialog.showModal();}};
 button.onclick=()=>{if(session)void upload();else{requestedInventory=false;error.textContent='';dialog.showModal();}};
 form.onsubmit=async event=>{
  event.preventDefault();
  if(login.disabled)return;
  login.disabled=true;error.textContent='';
  const fields=new FormData(form);
  form.elements.password.value='';
  try{
   session=await erpLogin(String(fields.get('id')).trim(),String(fields.get('password')),String(fields.get('employee')));
   dialog.close();
   if(requestedInventory)await updateInventory();
   else notice('아마란스 로그인 완료. ERP 출고등록을 눌러 전송 내용을 확인하세요.');
  }catch(cause){error.textContent=cause.message;}
  finally{login.disabled=false;}
 };
 async function updateInventory(){
  if(inventoryButton.disabled)return;
  inventoryButton.disabled=true;
  try{
   const warehouse=getWarehouse();
   const rows=await readAmaranthLots(session,{warehouse});
   applyInventory(rows,warehouse);
  }catch(cause){notice(cause.message,true);}
  finally{inventoryButton.disabled=false;}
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
   button.disabled=true;
   await navigator.locks.request('sbsys-amaranth-upload',async()=>{
    const pending=[];
    for(const batch of batches){
     const withoutEmployee=({empCd,deptCd,divCd,...row})=>row;
     const keyData=[batch.header.map(withoutEmployee),batch.detail.map(row=>JSON.stringify(withoutEmployee(row))).sort()];
     const bytes=new TextEncoder().encode(JSON.stringify(keyData));
     const digest=await crypto.subtle.digest('SHA-256',bytes);
     const key='sbsys-erp-write-'+Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
     const prior=window.localStorage.getItem(key);
     if(prior==='pending')throw Error('이 브라우저에서 전송 결과를 확인하지 못한 전표가 있습니다. ERP에서 등록 여부를 확인하세요.');
     if(!prior)pending.push({batch,key});
    }
    if(!pending.length){notice('이 브라우저에서 동일한 출고 자료를 이미 등록했습니다.');return;}
    await checkAmaranthStock(session,pending.map(row=>row.batch));
    for(const {batch,key} of pending){
     window.localStorage.setItem(key,'pending');
     const number=await writeAmaranthBatch(session,batch);
     numbers.push(number);
     window.localStorage.setItem(key,number);
    }
    notice('ERP 출고등록 완료 · '+numbers.join(', '));
   });
  }catch(cause){notice((numbers.length?'등록 완료 '+numbers.join(', ')+' · ':'')+cause.message,true);}
  finally{try{getRows();button.disabled=false;}catch{button.disabled=true;}}
 }
}
