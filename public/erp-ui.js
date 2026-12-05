import {attachAmaranthUpload} from './amaranth-upload-ui.js';
import {settingsStorage as localStorage,sharedSettings} from './shared-settings.js';
import {startElapsedTime} from './elapsed-time.js';
import {threeWayErpChecks} from './erp-checks.js';
import {joinNaverErpSettlement} from './naver-erp-settlement.js';
import {readMappings} from './erp-mapping.js';
import {SEED_CATALOG,SEED_INVENTORY} from './erp-seed.js';
import {parseCatalog,parseInventory,parseRocketSales,parseDelimited,erpSources,buildErp,ERP_SCHEMA,identifier,reconcileErp} from './erp-core.js';
import {clipboardEventData,readBrowserClipboard,matrixFromClipboard} from './erp-clipboard.js';
import {createErpWorkbook,worksheetMatrix} from './erp-workbook.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const $=id=>document.getElementById(id),fmt=n=>new Intl.NumberFormat('ko-KR',{maximumFractionDigits:4}).format(n);
let excelPromise;
function excel(){if(globalThis.ExcelJS)return Promise.resolve(globalThis.ExcelJS);if(!excelPromise)excelPromise=new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='/vendor/exceljs.min.js';script.onload=()=>resolve(globalThis.ExcelJS);script.onerror=()=>{excelPromise=null;reject(Error('엑셀 모듈을 불러오지 못했습니다. 배포의 npm install 상태를 확인하세요.'))};document.head.append(script)});return excelPromise;}
function read(key,fallback){try{return JSON.parse(localStorage.getItem(key))??fallback}catch{return fallback}}
function save(key,value){localStorage.setItem(key,JSON.stringify(value))}
const table=(headers,rows)=>`<div class="table-wrap erp-table-scroll"><table><thead><tr>${headers.map(v=>`<th>${esc(v)}</th>`).join('')}</tr></thead><tbody>${rows.length?rows.map(row=>'<tr>'+row.map(value=>`<td>${esc(value)}</td>`).join('')+'</tr>').join(''):`<tr><td colspan="${headers.length}" class="empty">데이터가 없습니다.</td></tr>`}</tbody></table></div>`;
const messages=(errors=[],warnings=[])=>errors.map(message=>`<p class="erp-error">${esc(message)}</p>`).join('')+warnings.map(message=>`<p class="erp-warning">${esc(message)}</p>`).join('');
export function initializeErp({getRows,getVendor,getRange,today,notice,fetchApi,getCatalogData=null,checkMarketplace=null,getNaverSettlement=()=>null}){
 let catalog=read('sb-erp-catalog-v1',SEED_CATALOG),inventory=read('sb-erp-inventory-v1',{rows:SEED_INVENTORY,asOf:'',source:'초기 파일 또는 클립보드 가져오기 필요',updatedAt:''}),rocket=read('sb-erp-rocket-v1',null),stagedInventory=null,stagedCatalog=null,stagedSheets=[],result=null,resultKey='',inventoryRevision=0,rangeInitialized=false,lastInventory=null;
 if(!Array.isArray(catalog)||!catalog.length)catalog=SEED_CATALOG;if(!Array.isArray(inventory?.rows))inventory={rows:SEED_INVENTORY,asOf:'',source:'초기 파일 또는 클립보드 가져오기 필요'};
 function invalidate(){$('erp-market-revenue-status').textContent='';document.dispatchEvent(new Event('sb-erp-invalidated'));renderReconciliation();result=null;resultKey='';$('erp-download').disabled=true;$('erp-amaranth-upload').disabled=true;$('erp-status').textContent='';$('erp-errors').innerHTML='';}
 function renderReconciliation(checks){const value=n=>n==null?'—':fmt(n);$('erp-reconciliation').innerHTML=`<div class="table-wrap"><table class="reconciliation-table"><colgroup><col style="width:16%"><col style="width:17%"><col style="width:17%"><col style="width:17%"><col style="width:14%"><col style="width:19%"></colgroup><thead><tr><th>플랫폼</th><th class="numeric" title="주문 원본 매출">원본</th><th class="numeric" title="ERP 업로드 양식 합계액">ERP 양식</th><th class="numeric" title="구매확정 또는 정산 금액">기준 금액</th><th class="numeric" title="양식과 기준 금액의 차이">차이</th><th>상태</th></tr></thead><tbody>${(checks||['마켓플레이스','로켓그로스','네이버'].map(platform=>({platform,status:'미검수'}))).map(row=>`<tr><td title="${esc(row.platform)}">${esc(row.platform)}</td><td class="numeric">${value(row.original)}</td><td class="numeric">${value(row.total)}</td><td class="numeric" title="${esc(row.referenceLabel||'')}">${value(row.reference)}</td><td class="numeric" title="원본 대비 ${value(row.formOriginalDifference??row.difference)} · 기준 대비 ${value(row.formReferenceDifference)}">${value(row.formReferenceDifference??row.difference)}</td><td title="${esc(row.status+(row.reason?' · '+row.reason:''))}"><span class="erp-match ${row.blocking?'mismatch':row.status.includes('원본 차이')?'reference-difference':row.status.includes('일치')?'match':''}">${esc(row.status)}</span></td></tr>`).join('')}</tbody></table></div>`;}


 const report=(id,data)=>{$(id).innerHTML=messages(data.errors,data.warnings||[])};
 function renderCatalog(){const q=$('catalog-search').value.toLowerCase(),entries=catalog.filter(row=>[row.optionId,row.itemCode,row.itemName,row.brand].some(v=>String(v).toLowerCase().includes(q)));$('catalog-count').textContent=`${catalog.length}개 옵션 · 이어케어 95774573584 가중치 ${catalog.find(r=>r.optionId==='95774573584')?.weight??'미등록'}`;$('catalog-table').innerHTML=table(['옵션ID','품번','품명','브랜드','프로젝트코드','프로젝트','본품여부','가중치'],entries.map(r=>[r.optionId,r.itemCode,r.itemName,r.brand,r.projectCode,r.project,r.mainProduct,r.weight]));}
 function renderInventory(){const rows=inventory.rows.filter(r=>r.closing>0),q=$('inventory-search').value.toLowerCase();$('inventory-count').textContent=`${rows.length}개 유효 LOT · 기말재고 ${fmt(rows.reduce((sum,r)=>sum+r.closing,0))}${inventory.updatedAt?' · 최근 저장 '+new Date(inventory.updatedAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}):''}`;$('inventory-table').innerHTML=table(['창고코드','장소코드','장소','품번','품명','LOT No','기말재고'],rows.filter(r=>[r.itemCode,r.itemName,r.lot,r.location].some(v=>String(v).toLowerCase().includes(q))).map(r=>[r.warehouse,r.location,r.locationName,r.itemCode,r.itemName,r.lot,r.closing]));}
 function persistInventory(rows,source){const positive=rows.filter(r=>r.closing>0),next={rows:positive,returnLots:rows.filter(r=>r.closing<=0),source,updatedAt:new Date().toISOString()};save('sb-erp-inventory-v1',next);inventory=next;stagedInventory=null;inventoryRevision++;invalidate();renderInventory();return rows.length-positive.length;}
 function inventoryInput(data){const parsed=parseInventory(data.matrix);report('inventory-errors',parsed);if(!parsed.rows.length&&!parsed.errors.length)parsed.errors.push('기말재고 데이터 행이 없습니다. 기존 재고를 유지합니다.');report('inventory-errors',parsed);if(parsed.errors.length){notice('재고 입력 오류로 기존 재고를 유지했습니다.',true);return}const excluded=persistInventory(parsed.rows,'클립보드 자동저장');lastInventory=null;$('inventory-undo').hidden=true;$('inventory-paste').value=data.matrix.map(row=>row.join('\t')).join('\n');$('inventory-format').textContent=`${data.format} · ${inventory.rows.length}개 LOT 자동 저장 · 합계/빈 행 ${parsed.skipped||0}행 제외 · 0 이하 ${excluded}행 제외 · 클립보드 형식 ${(data.types||[]).join(', ')||'직접 입력'}`;notice('기말재고를 이 브라우저에 자동 저장했습니다.');}
 $('inventory-paste').addEventListener('paste',event=>{try{const data=clipboardEventData(event);event.preventDefault();inventoryInput(data)}catch(error){report('inventory-errors',{errors:[error.message]});notice(error.message,true)}});
 $('inventory-read').onclick=async()=>{try{inventoryInput(await readBrowserClipboard())}catch(error){$('inventory-paste').focus();report('inventory-errors',{errors:[error.message]});notice(error.message,true)}};
 $('inventory-parse').onclick=()=>{try{inventoryInput({...matrixFromClipboard({text:$('inventory-paste').value})})}catch(error){notice(error.message,true)}};
 $('inventory-delete').onclick=()=>{lastInventory=structuredClone(inventory);persistInventory([],'사용자 삭제');$('inventory-paste').value='';$('inventory-format').textContent='저장 재고를 삭제했습니다.';$('inventory-undo').hidden=false;};
 $('inventory-undo').onclick=()=>{if(lastInventory){persistInventory([...lastInventory.rows,...(lastInventory.returnLots||[])],'재고 변경 되돌리기');$('inventory-format').textContent='삭제 이전 재고를 복원하고 자동 저장했습니다.';lastInventory=null;$('inventory-undo').hidden=true;}};
 $('inventory-search').oninput=renderInventory;
 $('catalog-search').oninput=renderCatalog;
 $('catalog-paste').addEventListener('paste',event=>{event.preventDefault();try{const data=clipboardEventData(event);stagedCatalog=parseCatalog(data.matrix);report('catalog-errors',stagedCatalog);$('catalog-save').disabled=!!stagedCatalog.errors.length||!stagedCatalog.rows.length;$('catalog-paste').value=`${data.format}: ${stagedCatalog.rows.length}행 인식`}catch(error){report('catalog-errors',{errors:[error.message]});$('catalog-save').disabled=true}});
 $('catalog-save').onclick=()=>{try{if(!stagedCatalog||stagedCatalog.errors.length)throw Error('유효한 코드표를 먼저 붙여넣으세요.');save('sb-erp-catalog-v1',stagedCatalog.rows);catalog=stagedCatalog.rows;document.dispatchEvent(new Event('sb-catalog-changed'));stagedCatalog=null;invalidate();renderCatalog();notice('코드표 전체를 이 브라우저에 저장했습니다.')}catch(error){notice(error.message,true)}};
 $('catalog-edit').onsubmit=event=>{event.preventDefault();try{const optionId=identifier($('catalog-option').value),weight=Number($('catalog-weight').value),index=catalog.findIndex(row=>row.optionId===optionId);if(index<0)throw Error('코드표에서 해당 옵션ID를 찾지 못했습니다.');if(!Number.isInteger(weight)||weight<1||weight>999)throw Error('가중치는 1~999 정수입니다.');const next=catalog.map((row,i)=>i===index?{...row,weight}:row);save('sb-erp-catalog-v1',next);catalog=next;document.dispatchEvent(new Event('sb-catalog-changed'));invalidate();renderCatalog();notice('옵션 가중치를 저장했습니다.')}catch(error){notice(error.message,true)}};
 function renderRocket(){syncRocketSource();const source=rocket;$('rocket-status').textContent=source?`${source.filename} · ${source.rows.length}행 · ${source.skipped||0}행 자동 제외 · 출고/배부일: ERP 선택 기간의 종료일 · 취소 ${source.rows.filter(r=>r.quantity<0).length}행 · 순매출 ${fmt(source.rows.reduce((sum,r)=>sum+r.revenue,0))}원`:'업로드한 로켓그로스 엑셀 데이터가 없습니다.';$('rocket-current').innerHTML=source?table(['옵션ID','옵션명','순 판매 수량','순 판매 금액','수량 근거'],source.rows.map(r=>[r.vendorItemId,r.productName,r.quantity,r.revenue,r.quantitySource])):'';}
 let stagedName='',stagedRocket=null;
 function chooseSheet(){try{stagedRocket=parseRocketSales(stagedSheets[Number($('rocket-sheet').value)].matrix);report('rocket-errors',stagedRocket);$('rocket-apply').disabled=!!stagedRocket.errors.length||!stagedRocket.rows.length;$('rocket-preview').innerHTML=table(['옵션ID','옵션명','순 판매 수량','순 판매 금액','수량 근거'],stagedRocket.rows.map(r=>[r.vendorItemId,r.productName,r.quantity,r.revenue,r.quantitySource,r.kind==='return'?'취소 입고':r.kind==='shipping'?'배송비':'출고']));}catch(error){stagedRocket=null;$('rocket-apply').disabled=true;$('rocket-preview').innerHTML='';report('rocket-errors',{errors:[error.message]})}}
 async function openFile(file){if(!file)return;try{if(file.size>25*1024*1024)throw Error('파일 크기는 25MB 이하여야 합니다.');stagedName=file.name;if(/\.xlsx$/i.test(file.name)){const ExcelJS=await excel(),book=new ExcelJS.Workbook();await book.xlsx.load(await file.arrayBuffer());stagedSheets=book.worksheets.map(sheet=>({name:sheet.name,matrix:worksheetMatrix(sheet)}));}else if(/\.(csv|tsv|txt)$/i.test(file.name))stagedSheets=[{name:file.name,matrix:parseDelimited(await file.text())}];else throw Error('XLSX·CSV·TSV 파일을 지원합니다. 구형 XLS는 Excel에서 XLSX로 저장하세요.');if(!stagedSheets.length)throw Error('데이터 시트가 없습니다.');$('rocket-sheet').innerHTML=stagedSheets.map((sheet,index)=>`<option value="${index}">${esc(sheet.name)}</option>`).join('');const best=stagedSheets.findIndex(sheet=>{try{return parseRocketSales(sheet.matrix).rows.length>0}catch{return false}});$('rocket-sheet').value=String(best>=0?best:0);chooseSheet();notice('파일을 읽었습니다. 엑셀 데이터 적용을 누르세요. 출고일자는 ERP 선택 기간의 종료일을 사용합니다.')}catch(error){stagedRocket=null;$('rocket-apply').disabled=true;report('rocket-errors',{errors:[error.message]})}}
 $('rocket-file').onchange=event=>openFile(event.target.files[0]);$('rocket-browse').onclick=()=>$('rocket-file').click();$('rocket-drop').ondragover=event=>{event.preventDefault();$('rocket-drop').classList.add('dragover')};$('rocket-drop').ondragleave=()=>$('rocket-drop').classList.remove('dragover');$('rocket-drop').ondrop=event=>{event.preventDefault();$('rocket-drop').classList.remove('dragover');openFile(event.dataTransfer.files[0])};$('rocket-sheet').onchange=chooseSheet;
 $('rocket-apply').onclick=()=>{try{if(workRunning)throw Error('ERP 조회·생성 완료 후 엑셀을 적용하세요.');if(!stagedRocket?.rows.length||stagedRocket.errors.length)throw Error('엑셀 오류를 먼저 해결하세요.');const next={rows:stagedRocket.rows,skipped:stagedRocket.skipped,excluded:stagedRocket.excluded,filename:stagedName,importedAt:new Date().toISOString()};save('sb-erp-rocket-v1',next);rocket=next;document.dispatchEvent(new Event('sb-rocket-applied'));invalidate();renderRocket();notice('로켓그로스 순판매 데이터를 이 브라우저에 저장했습니다. 로켓그로스 적용 방식이 엑셀로 고정되었습니다. 변경하려면 엑셀 데이터를 지우세요.')}catch(error){notice(error.message,true)}};
 function settings(){return {from:$('erp-from').value,to:$('erp-to').value,mode:rocket?.rows?.length?'excel':$('erp-source').value,market:$('erp-market').checked,rocket:$('erp-rocket').checked,naver:$('erp-naver').checked,rocketReturnLotPolicy:'latest-expiry',warehouse:$('erp-warehouse').value.trim(),manager:'900'}}
 let workRunning=false,workControls=[],stopErpElapsed;const erpElapsed=document.createElement('span');erpElapsed.id='erp-elapsed';erpElapsed.className='query-elapsed';$('erp-load-progress').firstElementChild.append(erpElapsed);
 function syncRocketSource(){const locked=Boolean(rocket?.rows?.length),select=$('erp-source');if(locked)select.value='excel';select.disabled=workRunning||locked;$('erp-source-status').textContent=locked?'엑셀 적용 중 · 엑셀 데이터 지우기 후 변경 가능':'';$('rocket-clear').disabled=workRunning||!rocket;$('erp-rocket-clear').disabled=workRunning||!rocket;$('rocket-apply').disabled=workRunning||!stagedRocket?.rows?.length||Boolean(stagedRocket?.errors?.length);}
 $('rocket-clear').onclick=$('erp-rocket-clear').onclick=()=>{if(workRunning)return;try{localStorage.removeItem('sb-erp-rocket-v1');rocket=null;stagedRocket=null;stagedSheets=[];stagedName='';$('rocket-file').value='';$('rocket-sheet').innerHTML='';$('rocket-preview').innerHTML='';$('rocket-errors').innerHTML='';invalidate();renderRocket();notice('엑셀 데이터를 지웠습니다. 로켓그로스 데이터 적용 방식을 다시 선택할 수 있습니다.');}catch(error){notice(error.message,true)}};

 function updateWork(value,label){const bar=$('erp-progress-bar');bar.value=Math.max(bar.value,Math.min(99,value));$('erp-progress-percent').textContent=Math.round(bar.value)+'%';$('erp-progress-label').textContent=label;$('erp-load').disabled=true;$('erp-generate').disabled=true;}
 function beginWork(label){stopErpElapsed?.();stopErpElapsed=startElapsedTime(erpElapsed);workRunning=true;workControls=[...document.querySelectorAll('#erp-settings input,#erp-settings select')].map(input=>[input,input.disabled]);for(const [input]of workControls)input.disabled=true;syncRocketSource();$('erp-load-progress').hidden=false;$('erp-load-progress').classList.remove('error');$('erp-progress-bar').value=0;$('erp-download').disabled=true;updateWork(1,label);}
 function finishWork(success,label){stopErpElapsed?.();stopErpElapsed=null;workRunning=false;for(const [input,disabled]of workControls)input.disabled=disabled;workControls=[];syncRocketSource();$('erp-load-progress').classList.toggle('error',!success);if(success){$('erp-progress-bar').value=100;$('erp-progress-percent').textContent='100%';}$('erp-progress-label').textContent=label;$('erp-load').disabled=false;$('erp-generate').disabled=false;}
 function signature(){return JSON.stringify({mappings:readMappings(),settings:settings(),vendor:getVendor(),naverSettlement:getNaverSettlement(),api:getRows().map(r=>[r.id,r.quantity,r.revenue,r.raw]),catalog,naverCatalog:getCatalogData?.().naver,inventoryRevision,inventory,rocket})}
 $('erp-source').onchange=invalidate;
 $('erp-settings').oninput=invalidate;
 $('erp-generate').onclick=async()=>{
  if(workRunning)return;beginWork('ERP 데이터 준비 중…');let completed=false;
  $('erp-generate').disabled=true;$('erp-download').disabled=true;$('erp-amaranth-upload').disabled=true;result=null;resultKey='';
  try{
   if(getCatalogData)catalog=getCatalogData().coupang;
   const options=settings();
   if(!options.market&&!options.rocket&&!options.naver)throw Error('출력할 채널을 하나 이상 선택하세요.');

   if(options.naver){$('erp-status').textContent='네이버 구매확정 주문 + 건별 정산 내역 조회 중…';await fetchApi({...options,onProgress:updateWork});updateWork(90,'코드 매칭 · 재고 LOT 처리 중…');}
   if(options.mode==='excel'&&options.rocket&&!rocket?.rows?.length)throw Error('로켓그로스 엑셀 데이터를 먼저 업로드하고 적용하세요.');
   for(const [platform,required]of [['마켓플레이스',options.market],['로켓그로스',options.rocket&&options.mode==='api'],['네이버',options.naver]])if(required&&!getRows().some(r=>r.platform===platform))throw Error(platform+' API 데이터를 먼저 조회하거나 해당 채널 선택을 해제하세요.');
   updateWork(90,'코드 매칭 · 재고 LOT 처리 중…');
   const build=()=>{
    const source=erpSources(getRows(),rocket?.rows||[],{...options,naverSettlementBased:options.naver});let joined=null;if(options.naver){const snapshot=getNaverSettlement();if(!snapshot||snapshot.from!==options.from||snapshot.to!==options.to)throw Error('선택 기간의 네이버 정산 조회가 완료되지 않았습니다.');joined=joinNaverErpSettlement(source.selected,snapshot.records,options);if(joined.errors.length)throw Error(joined.errors.join('\n'));source.selected=joined.selected;}const built=buildErp({sources:source.selected,catalog,naverCatalog:getCatalogData?.().naver||[],erpMaster:getCatalogData?.().master||[],inventory:[...inventory.rows,...(inventory.returnLots||[])],settings:{...options,mappings:readMappings()}});
    if(joined){built.warnings.push(...joined.warnings);built.naverSettlement=joined;}
    built.reconciliation=reconcileErp(source.selected,built.rows,built.audit);
    if(options.naver&&!built.reconciliation.some(r=>r.platform==='네이버'))built.reconciliation.push({platform:'네이버',original:0,total:0,difference:0,status:'대상 없음'});
    for(const check of built.reconciliation)if(check.status==='불일치')built.errors.push(check.platform+' 원본 매출과 ERP 양식 합계액이 불일치합니다.');
    built.valid=built.valid&&!built.errors.length;return {source,built};
   };
   let marketSnapshot=null,marketError='';
   let {source,built}=build();renderReconciliation(threeWayErpChecks(built.reconciliation,{naverSettlement:built.naverSettlement,from:options.from,to:options.to,vendor:getVendor(),marketEnabled:options.market,naverEnabled:options.naver}));
   if(options.market&&checkMarketplace){updateWork(95,'마켓 구매확정 매출 검수 중…');
    $('erp-market-revenue-status').textContent='LOT 배부 완료 · 마켓 매출내역과 구매확정 매출 추가 검수 중…';
    try{const checked=await checkMarketplace(options);marketSnapshot=checked;if(checked){const r=checked.result;$('erp-market-revenue-status').textContent=`마켓 매출내역 ${fmt(r.saleTotal)}원 / 구매확정 ${fmt(r.orderTotal)}원 / 차이 ${fmt(r.difference)}원 · ${r.mismatches?'불일치':'일치'} · 상세 내역은 마켓 매출 검수 탭`;}({source,built}=build());}
    catch(error){marketError=error.message;$('erp-market-revenue-status').textContent='마켓 매출 추가 검수 실패 · '+error.message;built.warnings.push('마켓 구매확정 매출 검수가 완료되지 않아 3개 금액을 비교할 수 없습니다.');}
   }
   built.reconciliation=threeWayErpChecks(built.reconciliation,{naverSettlement:built.naverSettlement,marketSnapshot,marketError,from:options.from,to:options.to,vendor:getVendor(),marketEnabled:options.market,naverEnabled:options.naver});
   for(const check of built.reconciliation)if(check.blocking)built.errors.push(check.platform+' 3개 금액 검수: '+check.status+(check.reason?' · '+check.reason:''));
   built.valid=built.valid&&!built.errors.length;
   renderReconciliation(built.reconciliation);result=built;resultKey=signature();document.dispatchEvent(new CustomEvent('sb-erp-generated',{detail:{rows:built.rows,audit:built.audit,settings:options,naverSettlement:built.naverSettlement}}));
   $('erp-errors').innerHTML=messages(built.errors,built.warnings);
   $('erp-status').textContent=`입력 ${source.selected.length}행 → LOT 배부 ${built.rows.length}행 · 오류 ${built.errors.length}건 · 수량 ${fmt(built.rows.reduce((s,r)=>s+r.SO_QT,0))} · 합계액 ${fmt(built.rows.reduce((s,r)=>s+r.ISUH_AM,0))}원`;
   $('erp-download').disabled=!built.valid;
   $('erp-amaranth-upload').disabled=!built.valid;
   $('erp-preview').innerHTML=table(ERP_SCHEMA.map(c=>c.label),built.rows.map(r=>ERP_SCHEMA.map(c=>r[c.key])));
   $('erp-audit').innerHTML=table(['채널','세트 원품번','배부 순번','출고일자','배부 기준일','옵션ID','주문번호','품번','품명','브랜드','프로젝트코드','프로젝트','본품여부','가중치','주문수량','배부수량','LOT','금액','수량 근거','출고 구분'],built.audit.map(r=>[r.platform,r.bundleParentCode||'',r.allocationSequence,r.issueDate,r.allocationDate,r.optionId,r.orderId,r.itemCode,r.itemName,r.brand,r.projectCode,r.project,r.mainProduct,r.weight,r.orderQuantity,r.quantity,r.lot,r.revenue,r.quantitySource,r.kind==='return'?'취소 입고':r.kind==='shipping'?'배송비':'출고']));
   completed=built.valid;
   if(!built.valid)notice('ERP 생성 오류를 확인하세요. 오류가 있으면 엑셀로 내보내지 않습니다.',true);
  }catch(error){invalidate();$('erp-errors').innerHTML=messages([error.message]);notice(error.message,true)}finally{finishWork(completed,completed?'ERP 생성 · 매출 검수 완료':'ERP 처리 중단 · 오류/검수 내역을 확인하세요.');}
 };
 attachAmaranthUpload($('erp-amaranth-upload'),()=>{
  if(!result?.valid||resultKey!==signature()||workRunning)throw Error('검수된 ERP 업로드 데이터를 다시 생성하세요.');
  return result.rows;
 },notice,$('inventory-erp'),()=>{
  const warehouse=settings().warehouse;
  if(!/^[A-Za-z0-9]{1,4}$/.test(warehouse)||workRunning)throw Error('ERP 생성 조건의 창고코드를 확인하세요.');
  return warehouse;
 },(rows,warehouse)=>{
  if(workRunning)throw Error('ERP 생성이 완료된 뒤 다시 조회하세요.');
  const parsed=parseInventory([['창고코드','창고','장소코드','장소','품번','품명','LOT No','기말재고'],
    ...rows.map(row=>[row.whCd,row.whNm,row.lcCd,row.lcNm,row.itemCd,row.itemNm,row.lotNb,row.jegoQt])]);
  if(parsed.errors.length||!parsed.rows.length)throw Error(parsed.errors[0]||'ERP LOT 재고 결과가 비어 있습니다. 기존 재고는 유지됩니다.');
  const before=structuredClone(inventory);
  const others=[...before.rows,...(before.returnLots||[])].filter(row=>row.warehouse!==warehouse);
  persistInventory([...others,...parsed.rows],'ERP 현재고현황(LOT)');
  lastInventory=before;$('inventory-undo').hidden=false;
  $('inventory-format').textContent='ERP 창고 '+warehouse+' · '+parsed.rows.length+'개 LOT 저장 완료';
  notice('ERP 현재고현황(LOT)을 가져왔습니다.');
 });
 $('erp-download').onclick=async()=>{try{if(!result?.valid||resultKey!==signature())throw Error('조회 데이터나 설정이 변경되었습니다. 업로드 데이터를 다시 생성하세요.');$('erp-download').disabled=true;const ExcelJS=await excel(),book=await createErpWorkbook(ExcelJS,result.rows),bytes=await book.xlsx.writeBuffer(),blob=new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`ERP_쿠팡출고_${settings().from.replaceAll('-','')}_${settings().to.replaceAll('-','')}.xlsx`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);notice('ERP 엑셀을 생성했습니다. 1행 한글명·2행 영문코드·3행 타입 설명, 4행부터 데이터입니다. 원본 재고는 유지됩니다.');}catch(error){notice(error.message,true)}finally{$('erp-download').disabled=!result?.valid}};
 $('erp-load').onclick=async()=>{if(workRunning)return;const status=$('erp-load-status'),options=settings();let completed=false;beginWork('선택 기간 API 조회 준비 중…');try{status.className='hint';status.textContent=`${options.from} ~ ${options.to} · API 주문 불러오는 중…`;await fetchApi({...options,refreshSettlement:true,onProgress:updateWork});invalidate();completed=true;status.className='success';status.textContent=`불러오기 완료 · ${options.from} ~ ${options.to} · ${[options.naver?'네이버 주문+정산':'',options.market?'마켓플레이스':'',options.rocket&&options.mode==='api'?'로켓그로스':''].filter(Boolean).join(' / ')||'선택한 API 채널 없음'} · ${new Date().toLocaleTimeString('ko-KR')} · 업로드 데이터를 생성하세요.`;notice('선택 기간의 API 주문을 불러왔습니다. 업로드 데이터를 생성하세요.')}catch(error){status.className='error';status.textContent='불러오기 실패 · '+error.message;$('erp-errors').innerHTML=messages([error.message]);notice(error.message,true)}finally{finishWork(completed,completed?'선택 기간 데이터 불러오기 완료':'조회 중단 · 오류 내역을 확인하세요.');$('erp-download').disabled=!result?.valid||resultKey!==signature();}};

 renderReconciliation();const range=getRange();$('erp-from').value=range.from||today;$('erp-to').value=range.to||today;
 renderCatalog();renderInventory();renderRocket();
 return {getCatalog:()=>getCatalogData?getCatalogData().coupang:catalog,getRocketRows:()=>rocket?.rows||[],getSettings:settings,onShow(name){if(name==='erp'){const range=getRange();if(!rangeInitialized&&$('erp-source').value==='api'){$('erp-from').value=range.from||today;$('erp-to').value=range.to||today;rangeInitialized=true;}}if(name==='inventory')renderInventory();if(name==='rocket-upload')renderRocket();},dataChanged(){invalidate()}};
}
