export class AmaranthSessionExpired extends Error {}

const erpOrigin="https://gw.sungbopet.com";
function hex(bytes) {
  return [...bytes].map(value=>value.toString(16).padStart(2,"0")).join("");
}

async function signedErpPost(session,path,menu,body) {
  const tid=hex(crypto.getRandomValues(new Uint8Array(16)));
  const timestamp=String(Math.floor(Date.now()/1000));
  const encoder=new TextEncoder();
  const key=await crypto.subtle.importKey("raw",encoder.encode(session.signKey),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const signature=new Uint8Array(await crypto.subtle.sign("HMAC",key,encoder.encode(session.token+tid+timestamp+path)));
  return fetch(erpOrigin+path,{
    method:"POST",
    mode:"cors",
    credentials:"omit",
    signal:AbortSignal.timeout(40000),
    headers:{
      "content-type":"application/json",
      authorization:"Bearer "+session.token,
      "transaction-id":tid,
      timestamp,
      "wehago-sign":btoa(String.fromCharCode(...signature)),
      "menu-code":menu,
    },
    body:JSON.stringify(body),
  });
}

export class ErpLoginFailedError extends Error {}

async function preLoginHeaders(path) {
  const tid=hex(crypto.getRandomValues(new Uint8Array(16)));
  const response=await fetch(erpOrigin+"/get_token/?url="+path,{headers:{"transaction-id":tid},credentials:"omit",signal:AbortSignal.timeout(20000)});
  if (!response.ok) throw new ErpLoginFailedError("아마란스 로그인 준비에 실패했습니다 · HTTP "+response.status);
  const {token,cur_date:date}=await response.json();
  if (!token || !date) throw new ErpLoginFailedError("아마란스 로그인 준비 응답을 확인해 주세요.");
  const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token+date+tid+path)));
  return {
    signature:btoa(String.fromCharCode(...digest)),
    "transaction-id":tid,
    timestamp:String(Math.floor(Date.now()/1000)),
    "access-domain":erpOrigin,
  };
}

function plainMessage(value) {
  return String(value ?? "").replace(/<br\s*\/?>/gi," ").replace(/<[^>]+>/g,"").replace(/\s+/g," ").trim();
}

export async function erpLogin(loginId,password,employeeCode) {
  // 회사 로그인 설정(그룹 코드, 아이디·비밀번호 암호화 사용 여부)
  if (!employeeCode.trim() || /\s/.test(employeeCode.trim())) throw Error("사원번호를 입력하세요.");
  const settingsPath="/gw/gw050B01";
  const settings=await fetch(erpOrigin+settingsPath,{
    method:"POST",credentials:"omit",signal:AbortSignal.timeout(20000),
    headers:{...await preLoginHeaders(settingsPath),"content-type":"application/json"},
    body:JSON.stringify({host:new URL(erpOrigin).host}),
  }).then(response=>response.json()).catch(()=>undefined)
  const groupSeq=settings?.resultData?.groupMap?.groupSeq;
  if (!groupSeq) throw new ErpLoginFailedError("아마란스 로그인 설정을 읽지 못했습니다.");
  if (settings?.resultData?.credentialEncryptUseYn==="Y") {
    throw new ErpLoginFailedError("아마란스가 암호화 로그인을 사용하도록 바뀌었습니다. 관리자에게 알려 주세요.");
  }
  const loginPath="/gw/gw050A02";
  const response=await fetch(erpOrigin+loginPath,{
    method:"POST",credentials:"omit",signal:AbortSignal.timeout(30000),
    headers:{...await preLoginHeaders(loginPath),"content-type":"application/x-www-form-urlencoded"},
    body:new URLSearchParams({
      loginId,password,groupSeq,scLoginYn:"N",langCode:"kr",isChangeLangCodeYn:"N",
      a10Domain:erpOrigin,isPlainText:"true",isMobileVerificationIgnore:"N",
    }),
  });
  let payload
  try { payload=await response.json(); } catch {}
  const code=Number(payload?.resultCode);
  const session=payload?.resultData?.sessionInfo;
  if (code>=200 && code<300 && session?.auth_a_token && session.hash_key) {
    const user=session.erpUserInfo;
    return {token:session.auth_a_token,signKey:session.hash_key,deptCd:user?.deptCode || "A2100",divCd:user?.bizareaCode || "1000",empCd:employeeCode.trim(),userCode:String(user?.userCode||"")};
  }
  if (code>=1070 && code<=1076) throw new ErpLoginFailedError("이 계정은 2차 인증이 필요합니다. 아마란스 화면에서 로그인해 주세요.");
  throw new ErpLoginFailedError(plainMessage(payload?.resultMsg) ||
    (code>=200 && code<300 ? "아마란스 화면에서 먼저 로그인해 안내(비밀번호 변경 등)를 처리해 주세요." : "아마란스 로그인에 실패했습니다 · HTTP "+response.status));
}

const headers='SO_FG ISU_DT TR_CD EXCH_CD EXCH_RT VAT_FG UMVAT_FG SHIP_CD WH_CD AREA_CD SHIP_FG PLN_CD REMARK_DC SO_NB'.split(' ');
const details='ITEM_CD SO_QT ISU_QT UM_FG ISU_UM ISUG_AM ISUV_AM ISUH_AM EXCH_UM EXCH_AM LC_CD LOT_NB MGMT_CD PJT_CD SO_NB SO_SQ REQ_NB REQ_SQ QC_NB QC_SQ'.split(' ');
const numbers=new Set('EXCH_RT SO_QT ISU_QT ISU_UM ISUG_AM ISUV_AM ISUH_AM EXCH_UM EXCH_AM SO_SQ REQ_SQ QC_SQ'.split(' '));
const camel=key=>key.toLowerCase().replace(/_([a-z])/g,(_,letter)=>letter.toUpperCase());
function fields(row,keys){
 return Object.fromEntries(keys.filter(key=>row[key]!=null&&row[key]!=='').map(key=>{
  const value=numbers.has(key)?Number(row[key]):String(row[key]);
  if(typeof value==='number'&&!Number.isFinite(value))throw Error('ERP 숫자 컬럼 오류 · '+key);
  return [key==='REQ_NB'?'isureqNb':key==='REQ_SQ'?'isureqSq':camel(key),value];
 }));
}
export function buildAmaranthBatches(rows,session){
 const identity={empCd:session.empCd,deptCd:session.deptCd,divCd:session.divCd};
 // 입력자: ERP 화면의 '입력자 정보'에 보이도록 로그인한 ERP 사용자 코드(없으면 사원번호)를 함께 보낸다.
 const insertId=String(session.userCode||session.empCd);
 if(Object.values(identity).some(value=>typeof value!=='string'||!value.trim()))throw Error('ERP 사원·부서·사업장 코드 확인이 필요합니다.');
 const groups=new Map();
 for(const row of rows){
  if(Number(row.SO_QT)<0)continue;
  if(!/^\d{8}$/.test(String(row.ISU_DT))||!row.TR_CD||!row.WH_CD||!row.LC_CD||!row.ITEM_CD||
      row.EXCH_CD!=='KRW'||!(Number(row.SO_QT)>0)||!(Number(row.ISU_QT)>0)||
      (!row.LOT_NB&&String(row.ITEM_CD)!=='10019'))throw Error('출고일자, 수량과 LOT를 확인하세요.');
  // mapFg: 주문적용 여부. 주문번호 없이 등록하는 온라인 출고는 기존 ERP 전표와 같이 '0'이어야 한다(주문적용 '1'이면 주문을 찾다가 실패).
  const head=fields(row,headers),key=JSON.stringify(head);
  if(!groups.has(key))groups.set(key,{header:[{...head,...identity,insertId,isuNb:'',lcCd:'####',lcYn:'0',discntYn:'0',prtNb:0,mapFg:head.soNb?'1':'0',procFg:'1',processFg:'0',apiFg:'0',gridFg:'header',dmlFg:'I'}],detail:[],
    userColListSq1:[],userColListSq2:[],userColModuleCd:'',userColMenuCd:'',userColPageCd:''});
  // ERP 화면과 같이 단가구분이 부가세포함(1)이면 부가세포함단가, 아니면 부가세미포함단가를 표시단가로 쓴다.
  const price=Number(String(row.UMVAT_FG)==='1'?row.VAT_UM||0:row.ISU_UM||Number(row.ISUG_AM||0)/Number(row.SO_QT));
  if(!Number.isFinite(price))throw Error('출고 단가를 확인하세요.');
  groups.get(key).detail.push({...fields(row,details),...identity,insertId,exchCd:'KRW',exchRt:Number(row.EXCH_RT)||1,remarkDc:row.REMARK_DC_D||'',dspUm:price,isuNb:'',isuSq:'',
   // ERP 엑셀 업로드로 들어간 기존 전표와 같게: 단가구분이 부가세포함(1)이면 isuUm·vatUm 모두 부가세포함단가, 아니면 isuUm은 부가세미포함단가·vatUm 0.
   isuUm:String(row.UMVAT_FG)==='1'?price:Number(row.ISU_UM || Number(row.ISUG_AM||0)/Number(row.SO_QT)),vatUm:String(row.UMVAT_FG)==='1'?price:0,unitchngNb:Number(row.ISU_QT)/Number(row.SO_QT),lotFg:row.LOT_NB?'1':'0',useYn:'1',expireYn:'1',appFg:'0',gridFg:'detail',dmlFg:'I'});
 }
 return [...groups.values()];
}
const stockKey=(i,w,l,n)=>JSON.stringify([String(i),String(w),String(l),String(n)]);
export async function checkAmaranthStock(session,batches){
 const required=new Map(),locations=new Set();
 for(const b of batches)for(const d of b.detail){
  if(!d.lotNb)continue;
  locations.add(d.lcCd);
  const k=stockKey(d.itemCd,b.header[0].whCd,d.lcCd,d.lotNb);
  required.set(k,(required.get(k)||0)+d.isuQt);
 }
 if(!required.size)return;
 const rows=await readAmaranthLots(session,{locations:[...locations],positiveOnly:true});
 const balances=new Map();
 for(const r of rows){
  const k=stockKey(r.itemCd,r.whCd,r.lcCd,r.lotNb);
  balances.set(k,(balances.get(k)||0)+Number(r.jegoQt));
 }
 for(const [k,q] of required)if((balances.get(k)||0)<q){
  const [item,,location,lot]=JSON.parse(k);
  throw Error(item+' · '+location+' · '+lot+'의 ERP 재고가 부족합니다.');
 }
}

export async function readAmaranthLots(session,{locations=[],warehouse='',positiveOnly=false}={}){
 const yyyy=new Intl.DateTimeFormat('en',{year:'numeric',timeZone:'Asia/Seoul'}).format(new Date());
 const res=await signedErpPost(session,'/purchase/pom0010/0pu00000','POM2010',{
  yyyy,lcCds:locations,whCds:warehouse?[warehouse]:[],divCds:[],lotNb:'',notGrpFgs:[],itemCds:[],itemCdExcludes:[],itemgrpCds:[],gayongQt:'',
  lCds:[],mCds:[],sCds:[],qtFgs:positiveOnly?['1']:[],acctFgs:['2'],odrFgs:[],badYns:[],avabstockYns:[],useYns:[],lotFgs:['1'],setitemFgs:[],
  menuCd:'POM2010',searchType:'lcCd',
 });
 if(res.status===401)throw new AmaranthSessionExpired("ERP 세션이 만료되었습니다. 다시 로그인하세요.");
 const data=await res.json();
 if(!res.ok||![0,'0'].includes(data.resultCode)||!Array.isArray(data.resultData)||
     data.totalCount!=null&&Number(data.totalCount)!==data.resultData.length)throw Error('ERP LOT 재고 조회를 확인하세요.');
 return data.resultData.filter(row=>String(row?.acctFg)==='2' && (!warehouse||String(row.whCd)===warehouse) &&
  (!locations.length||locations.includes(String(row.lcCd))) && /^(ea|개)$/i.test(String(row.unitDc))).map(row=>{
  if(!row.itemCd||!row.whCd||!row.lcCd||!row.lotNb||row.jegoQt==null||row.jegoQt===''||!Number.isFinite(Number(row.jegoQt))){
   throw Error('ERP LOT 재고 행의 품번·창고·장소·LOT·기말재고를 확인하세요.');
  }
  return row;
 });
}
export async function writeAmaranthBatch(session,batch){
 const res=await signedErpPost(session,'/logis/blf0010/0lo01002','BLF0010',batch);
 if(res.status===401)throw new AmaranthSessionExpired("ERP 세션이 만료되었습니다. 다시 로그인하세요.");
 const data=await res.json();
 if(res.ok&&[0,'0'].includes(data.resultCode)&&typeof data.resultData?.keyNb==='string'&&data.resultData.keyNb)return data.resultData.keyNb;
 const reason=shipmentErrorDetail(data.resultMsg ?? data.resultData);
 throw Error('ERP 전표 등록 결과 확인 필요 · 코드 '+(Number(data.resultCode)||res.status)+(reason?' · '+reason:''));

}

export function shipmentErrorDetail(value){
 let detail=value;
 for(let i=0;i<2&&typeof detail==='string';i++){
  try{detail=JSON.parse(detail);}catch{break;}
 }
 const diagnostic=detail&&typeof detail==='object'?detail:null;
 const message=String(diagnostic?.errorMessage??diagnostic?.message??diagnostic?.msg??(typeof detail==='string'?detail:'')).trim();
 const column=/column\s+['"]([A-Z][A-Z0-9_]{0,39})['"]\s+(?:cannot be null|does not have a default value|doesn't have a default value)/i.exec(message);
 const trace=typeof diagnostic?.tId==='string'&&/^[a-f0-9]{16,64}$/i.test(diagnostic.tId)?'추적 ID '+diagnostic.tId:'';
 const reason=column?'필수 ERP 필드 '+column[1].toUpperCase()+' 누락':
  (!diagnostic||typeof diagnostic.msg==='string'&&!diagnostic.callStack)&&message.length<=200&&!/[<>\r\n{}]/.test(message)&&!/(callStack|mapperId|authorization|bearer|password)/i.test(message)?message:'';
 return [reason,trace].filter(Boolean).join(' · ');
}
