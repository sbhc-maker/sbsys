import test from 'node:test';
import assert from 'node:assert/strict';
import {erpLogin,buildAmaranthBatches,readAmaranthLots,checkAmaranthStock,writeAmaranthBatch} from '../public/amaranth-upload.js';
import {parseInventory} from '../public/erp-core.js';

test('ERP login gate, warehouse LOT lookup, and generated shipment mapping',async t=>{
 const session={token:'test',signKey:'test',empCd:'007',deptCd:'A2100',divCd:'1000'};
 const row={ISU_DT:'20261205',TR_CD:'867',EXCH_CD:'KRW',EXCH_RT:1,WH_CD:'7000',LC_CD:'7110',
   ITEM_CD:'TEST',LOT_NB:'LOT1',SO_QT:2,ISU_QT:4,ISUG_AM:100,ISUV_AM:10,ISUH_AM:110,VAT_UM:55,REMARK_DC_D:'mock'};
 const stock={itemCd:'TEST',whCd:'7000',lcCd:'7110',lotNb:'LOT1',jegoQt:4,acctFg:2,unitDc:'EA'};
 let calls=0,quantity=4;
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  calls++;
  const body=JSON.parse(init.body);
  if(url.endsWith('/purchase/pom0010/0pu00000')){
   assert.equal(init.headers['menu-code'],'POM2010');
   assert.deepEqual(body.lotFgs,['1']);
   if(body.whCds.length)assert.deepEqual(body.whCds,['7000']);
   return Response.json({resultCode:0,resultData:[{...stock,jegoQt:quantity}],totalCount:1});
  }
  assert(url.endsWith('/logis/blf0010/0lo01002'));
  assert.equal(body.header[0].empCd,'007');
  assert.equal(body.header[0].lcCd,'####');
  assert.equal(body.header[0].mapFg,'0');
  assert.equal(body.header[0].insertId,'007');
  assert.equal(body.detail[0].insertId,'007');
  assert.equal(body.detail[0].lcCd,'7110');
  assert.equal(body.detail[0].unitchngNb,2);
  assert.equal(body.detail[0].isuhAm,110);
  assert.equal(body.detail[0].remarkDc,'mock');
  assert.equal(body.detail[0].exchCd,'KRW');
  assert.equal(body.detail[0].exchRt,1);
  assert.equal(body.detail[0].dspUm,50);
  return Response.json({resultCode:0,resultData:{keyNb:'MOCK01'}});
 });
 await assert.rejects(erpLogin('mock','mock',' '),/사원번호/);
 assert.equal(calls,0);
 const lots=await readAmaranthLots(session,{warehouse:'7000'});
 assert.equal(parseInventory([['창고코드','장소코드','품번','LOT No','기말재고'],...lots.map(r=>[r.whCd,r.lcCd,r.itemCd,r.lotNb,r.jegoQt])]).rows[0].closing,4);
 const batches=buildAmaranthBatches([row,{...row,TR_CD:'760'},{...row,SO_QT:-2}],session);
 {const d=buildAmaranthBatches([{...row,UMVAT_FG:'1'}],session)[0].detail[0];assert.equal(d.dspUm,55);assert.equal(d.isuUm,55);assert.equal(d.vatUm,55);}
 {const d=buildAmaranthBatches([row],session)[0].detail[0];assert.equal(d.isuUm,50);assert.equal(d.vatUm,0);}
 assert.equal(buildAmaranthBatches([{...row,SO_NB:'SO1',SO_SQ:1}],session)[0].header[0].mapFg,'1');
 assert.equal(batches.length,2);
 await assert.rejects(checkAmaranthStock(session,batches),/재고가 부족/);
 await checkAmaranthStock(session,[batches[0]]);
 assert.equal(await writeAmaranthBatch(session,batches[0]),'MOCK01');
 quantity=0;
 assert.equal((await readAmaranthLots(session,{warehouse:'7000'}))[0].jegoQt,0);
});

test('ERP 출고등록 거절 메시지(msg)를 사용자에게 보여 준다',async()=>{
 const {shipmentErrorDetail}=await import('../public/amaranth-upload.js');
 assert.equal(shipmentErrorDetail('{"msg":"동일한 출고 구분만 추가할 수 있습니다.","msgId":"ER000009669","multiLang":true}'),'동일한 출고 구분만 추가할 수 있습니다.');
 assert.equal(shipmentErrorDetail('{"errorType":"backend","callStack":"x","errorMessage":"Column \'EMP_CD\' cannot be null","tId":"c19ec05f7285949caf83c01e3d34cd77"}'),'필수 ERP 필드 EMP_CD 누락 · 추적 ID c19ec05f7285949caf83c01e3d34cd77');
});
