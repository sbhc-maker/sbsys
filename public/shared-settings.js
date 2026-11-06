import {SHARED_SETTING_KEYS,validateSharedValues} from './settings-schema.js';
const keys=new Set(SHARED_SETTING_KEYS),secretKeys=new Set(['order-desk-credentials','sb-naver-credentials-v1']);
let values={},revision=0,pending=new Map(),sending=false,timer,remote=null,legacy={},canApply=()=>true,blocked=false,refreshing=false,pushedRevision=0,pushTimer,eventStream;
export const sharedSettings={enabled:false,authenticated:false,ready:false,migrationPending:false,channelConfigured(key){const v=values[key];return Boolean(v?.configured||(key==='order-desk-credentials'?v?.vendor&&v.access&&v.secret:v?.clientId&&v.clientSecret));},setCanApply(fn){canApply=fn;resumeSettingsUpdates();}};
const memory=new Map();const raw=()=>globalThis.localStorage||{getItem:key=>memory.get(key)??null,setItem:(key,value)=>memory.set(key,String(value)),removeItem:key=>memory.delete(key)};
let saveState={phase:'connected',message:'공유 설정 · DB 연결됨',updatedAt:null,updatedByIp:null};
const seoulTime=value=>new Date(value||Date.now()).toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul',hour12:false,hour:'2-digit',minute:'2-digit',second:'2-digit'});
function paintSaveStatus(el){
 const dirty=el.dataset.unsaved==='true',phase=dirty?'dirty':sharedSettings.enabled?saveState.phase:'local';
 el.dataset.phase=phase;const label=document.createElement('span');label.textContent=dirty?'미저장 변경 · 매핑 저장을 눌러주세요':sharedSettings.enabled?saveState.message:'브라우저 저장 모드 · DB 미연결';el.replaceChildren(label);
 if(sharedSettings.enabled&&saveState.updatedAt){const meta=document.createElement('small');meta.className='settings-save-meta';meta.textContent='마지막 수정 '+new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date(saveState.updatedAt))+' · IP '+(saveState.updatedByIp||'기록 없음');el.append(meta);}

}
export function mountSettingsSaveStatus(anchor,id){const el=document.createElement('span');el.id=id;el.className='settings-save-badge';el.dataset.settingsSaveStatus='';el.setAttribute('role','status');el.setAttribute('aria-live','polite');anchor.append(el);if(id==='code-save-status'){const actions=document.getElementById('settings-sync-actions');if(actions)anchor.append(actions);}paintSaveStatus(el);return el;}
export function setSettingsSaveDirty(el,dirty){el.dataset.unsaved=String(dirty);paintSaveStatus(el);}
function status(message,error=false,phase=error?'error':'connected',metadata={}){
 saveState={...saveState,...metadata,phase,message};const el=globalThis.document?.getElementById('settings-sync-actions');
 if(el){el.hidden=!error&&!remote;el.querySelector('[data-settings-retry]').hidden=!error;el.querySelector('[data-settings-remote]').hidden=!remote;}
 globalThis.document?.querySelectorAll('[data-settings-save-status]').forEach(paintSaveStatus);
}

function changed(source='remote',savedKeys=[]){globalThis.document?.dispatchEvent(new CustomEvent('sb-shared-settings-changed',{detail:{source,savedKeys}}));updateAccess();}
function accept(state){if(typeof state.authenticated==='boolean')sharedSettings.authenticated=state.authenticated;sharedSettings.migrationPending=false;revision=state.revision;values=state.values;remote=null;status('DB에 설정 저장됨 · 최신 설정 반영',false,'synced',{updatedAt:state.updatedAt,updatedByIp:state.updatedByIp});changed();}
async function request(path='',options={}){
 let response;
 try{response=await fetch('/api/settings'+path,{...options,headers:{'Content-Type':'application/json',...options.headers},signal:AbortSignal.timeout(15000)});}
 catch(error){const timeout=['TimeoutError','AbortError'].includes(error.name);throw Object.assign(Error(timeout?'공유 설정 서버의 응답 시간이 초과됐습니다. 다시 연결해 주세요.':'공유 설정 서버에 접속하지 못했습니다. 네트워크 연결을 확인하세요.'),{code:timeout?'SETTINGS_REQUEST_TIMEOUT':'SETTINGS_NETWORK_FAILED'});}
 let data;try{data=await response.json();}catch{throw Object.assign(Error('공유 설정 서버가 올바른 JSON을 반환하지 않았습니다. HTTP '+response.status),{code:'SETTINGS_RESPONSE_INVALID',status:response.status});}
 if(!response.ok)throw Object.assign(Error(data.message||'공유 설정 요청 실패'),{status:response.status,code:data.code});return data;
}
export const settingsStorage={getItem(key){return sharedSettings.enabled&&keys.has(key)?Object.hasOwn(values,key)?JSON.stringify(values[key]):null:raw()?.getItem(key)??null;},setItem(key,text){if(!sharedSettings.enabled||!keys.has(key)){raw()?.setItem(key,text);return;}if(blocked)throw Error('저장 충돌이 있습니다. 최신 설정을 적용한 후 다시 수정하세요.');if(secretKeys.has(key)&&!sharedSettings.authenticated)throw Error('API 설정은 공용 비밀번호로 잠금을 해제하세요.');const value=JSON.parse(text);validateSharedValues({[key]:value});if(JSON.stringify(values[key])===text)return;values[key]=value;pending.set(key,value);status('DB 저장 중…',false,'saving');clearTimeout(timer);timer=setTimeout(flushSettings,150);},removeItem(key){if(!sharedSettings.enabled||!keys.has(key)){raw()?.removeItem(key);return;}if(blocked)throw Error('최신 설정을 먼저 적용하세요.');if(secretKeys.has(key)&&!sharedSettings.authenticated)throw Error('API 설정 잠금을 해제하세요.');delete values[key];pending.set(key,null);status('DB 저장 중…',false,'saving');clearTimeout(timer);timer=setTimeout(flushSettings,150);}};
export const isSettingSavePending=key=>sharedSettings.enabled&&pending.has(key);
export async function flushSettings(){
 if(!pending.size||sending||blocked)return;clearTimeout(timer);sending=true;const batch=new Map(pending),baseRevision=revision;
 try{const next=await request('',{method:'PUT',body:JSON.stringify({revision:baseRevision,changes:Object.fromEntries(batch)})});for(const [key,value]of batch)if(pending.has(key)&&JSON.stringify(pending.get(key))===JSON.stringify(value))pending.delete(key);revision=next.revision;values={...next.values,...Object.fromEntries([...pending].filter(([,v])=>v!==null))};for(const [key,value]of pending)if(value===null)delete values[key];status(pending.size?'DB 저장 중…':'DB 저장 완료 · '+seoulTime(next.updatedAt),false,pending.size?'saving':'saved',{updatedAt:next.updatedAt,updatedByIp:next.updatedByIp});changed('saved',[...batch.keys()]);}
 catch(error){if(error.status===409){blocked=true;try{remote=await request()}catch{}status('저장 충돌 · 최신 설정을 적용한 뒤 다시 수정하세요.',true);}else{status('DB 미저장 · '+error.message,true);if(error.status===401){sharedSettings.authenticated=false;updateAccess();}}}
 finally{sending=false;if(pending.size&&!blocked)timer=setTimeout(flushSettings,3000);resumeSettingsUpdates();}
}
export function resumeSettingsUpdates(){
 clearTimeout(pushTimer);if(!sharedSettings.enabled||blocked||pending.size||sending||refreshing||pushedRevision<=revision)return;
 if(!canApply()){status('다른 사용자의 변경이 도착했습니다. 편집 후 자동 반영됩니다.');return;}
 pushTimer=setTimeout(()=>{if(!pending.size&&!sending&&!blocked&&canApply())void refresh();},100);
}
function connectSettingsEvents(){
 if(!sharedSettings.enabled||typeof EventSource==='undefined')return;
 eventStream?.close();eventStream=new EventSource('/api/settings/events');
 const receive=event=>{try{const data=JSON.parse(event.data);if(Number.isSafeInteger(data.revision)){pushedRevision=Math.max(pushedRevision,data.revision);resumeSettingsUpdates();}}catch{}};
 eventStream.addEventListener('settings-ready',receive);eventStream.addEventListener('settings-changed',receive);
}
export function refreshSharedSettings(){return refresh();}
async function refresh(force=false){if(!sharedSettings.enabled||pending.size||sending||refreshing)return;refreshing=true;let fetched=false;try{let state=await request(force?'':'?since='+revision);if(typeof state.authenticated==='boolean'&&state.authenticated!==sharedSettings.authenticated){sharedSettings.authenticated=state.authenticated;state=await request();if(!state.authenticated){for(const key of secretKeys)delete values[key];updateAccess();}}fetched=true;if(state.unchanged){if(saveState.phase==='error'&&!pending.size&&!blocked)status('공유 설정 · DB 연결됨');return;}if(!force&&!canApply()){remote=state;status('다른 사용자의 변경이 있습니다. 편집 후 최신 설정을 적용하세요.');return;}accept(state);}catch(error){status('공유 설정 연결 확인 필요 · '+error.message,true);}finally{refreshing=false;if(fetched)resumeSettingsUpdates();}}
function updateAccess(){const panel=globalThis.document?.getElementById('database-settings');if(!panel)return;panel.querySelector('[data-db-login]').hidden=sharedSettings.authenticated;panel.querySelector('[data-db-logout]').hidden=!sharedSettings.authenticated;panel.querySelector('[data-db-import]').disabled=!sharedSettings.authenticated||revision!==0;panel.querySelector('[data-db-auth-state]').textContent=sharedSettings.authenticated?'API 설정 잠금 해제됨':'API 설정이 잠겨 있습니다. 공용 비밀번호로 잠금을 해제하세요.';for(const id of ['credentials','naver-credentials']){const form=document.getElementById(id);form.inert=!sharedSettings.authenticated;form.closest('.settings-panel').hidden=!sharedSettings.authenticated;}}
function mountUI(){
 const badge=document.createElement('div');badge.id='settings-sync-actions';badge.hidden=true;badge.innerHTML='<button data-settings-retry type="button" hidden>다시 저장</button><button data-settings-remote type="button" hidden>최신 설정 적용</button>';document.getElementById('settings').append(badge);
 badge.querySelector('[data-settings-retry]').onclick=()=>{if(blocked){status('동시 수정 충돌입니다. 최신 설정을 적용하세요.',true);return;}flushSettings();};
 badge.querySelector('[data-settings-remote]').onclick=()=>{if(!remote)return;if(pending.size){const blob=new Blob([JSON.stringify(Object.fromEntries(pending),null,2)],{type:'application/json'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='미저장_설정_백업.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}pending.clear();blocked=false;accept(remote);};
 const panel=document.createElement('article');panel.id='database-settings';panel.className='panel settings-panel';panel.innerHTML='<h2>공유 데이터베이스</h2><p>코드매칭표·ERP 매핑은 DB에 저장하며 변경 알림을 받은 다른 접속자에게 자동 반영됩니다. API 설정만 비밀번호로 보호합니다.</p><p data-db-auth-state></p><form data-db-login><label>API 설정 공용 비밀번호<input name="password" type="password" autocomplete="current-password" required maxlength="200"></label><button class="primary">API 설정 잠금 해제</button></form><div class="actions"><button class="secondary" type="button" data-db-logout hidden>API 설정 다시 잠그기</button><button class="secondary" type="button" data-db-import>기존 브라우저 설정을 DB로 이관</button></div><p class="hint">최초 이관은 DB가 비어 있을 때 한 번만 가능합니다. 이 브라우저의 API 설정·코드표·ERP 매핑을 함께 옮깁니다. 주문·재고·조회 기간은 브라우저에 유지됩니다.</p><p data-db-message role="status"></p>';
 document.getElementById('settings').prepend(panel);const message=panel.querySelector('[data-db-message]');
 panel.querySelector('[data-db-login]').onsubmit=async event=>{event.preventDefault();const input=event.target.elements.password,button=event.target.querySelector('button');button.disabled=true;try{await request('/login',{method:'POST',body:JSON.stringify({password:input.value})});input.value='';sharedSettings.authenticated=true;await refresh(true);updateAccess();message.textContent='API 설정 잠금을 해제했습니다.';}catch(error){message.textContent=error.message;}finally{button.disabled=false;}};
 panel.querySelector('[data-db-logout]').onclick=async()=>{try{await flushSettings();if(pending.size)throw Error('미저장 변경을 먼저 저장하세요.');await request('/logout',{method:'POST',body:'{}'});sharedSettings.authenticated=false;values={};await refresh(true);updateAccess();message.textContent='API 설정을 잠갔습니다.';}catch(error){message.textContent=error.message;}};
 panel.querySelector('[data-db-import]').onclick=async()=>{const button=panel.querySelector('[data-db-import]');button.disabled=true;try{if(pending.size||sending)throw Error('DB 저장이 끝난 후 이관하세요.');if(!Object.keys(legacy).length)throw Error('이 브라우저에 이관할 설정이 없습니다.');const next=await request('',{method:'PUT',body:JSON.stringify({revision,changes:legacy,importOnly:true})});for(const key of keys)raw()?.removeItem(key);legacy={};accept(next);message.textContent='기존 브라우저 설정을 DB로 이관했습니다.';}catch(error){message.textContent=error.message;}finally{updateAccess();}};
 updateAccess();status(revision?'DB에 설정 저장됨':'공유 설정 · DB 연결됨',false,revision?'saved':'connected');
}
export async function initializeSharedSettings(){
 const runtime=await request('/status');sharedSettings.enabled=runtime.enabled;sharedSettings.authenticated=runtime.authenticated;
 if(!runtime.enabled){sharedSettings.ready=true;return;}
 for(const key of keys){try{const text=raw()?.getItem(key);if(text!=null)legacy[key]=JSON.parse(text);}catch{}}
 const state=await request();values=state.values;revision=state.revision;sharedSettings.migrationPending=revision===0&&Object.keys(legacy).length>0;sharedSettings.ready=true;saveState={...saveState,updatedAt:revision?state.updatedAt:null,updatedByIp:state.updatedByIp};mountUI();
 connectSettingsEvents();
 document.addEventListener('focusout',()=>setTimeout(resumeSettingsUpdates,0));document.addEventListener('click',()=>resumeSettingsUpdates());
 window.addEventListener('pagehide',()=>eventStream?.close());window.addEventListener('pageshow',event=>{if(event.persisted)connectSettingsEvents();});
 window.addEventListener('beforeunload',event=>{if(pending.size){event.preventDefault();event.returnValue='';}});
}
