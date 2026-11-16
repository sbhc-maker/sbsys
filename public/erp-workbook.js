import {ERP_SCHEMA,validateErpRow} from './erp-core.js';
import {erpTemplateBytes} from './erp-template.js';
export async function createErpWorkbook(ExcelJS,rows){
 const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(erpTemplateBytes());const sheet=workbook.worksheets[0];
 if(!sheet||sheet.rowCount!==3||ERP_SCHEMA.some((column,index)=>sheet.getCell(2,index+1).value!==column.key))throw Error('ERP 출고등록 양식의 헤더가 올바르지 않습니다.');
 for(const [index,row]of rows.entries()){const errors=validateErpRow(row);if(errors.length)throw Error(`${index+4}행: ${errors.join(', ')}`);sheet.addRow(ERP_SCHEMA.map(column=>row[column.key]??''));}
 ERP_SCHEMA.forEach((column,index)=>{for(let r=4;r<=sheet.rowCount;r++){const cell=sheet.getCell(r,index+1);if(column.type==='숫자'){const places=Number(column.length.split(',')[1]||0),fraction=typeof cell.value==='number'?cell.value.toFixed(places).split('.')[1]?.replace(/0+$/,'')||'':'';cell.numFmt=fraction?'0.'+'0'.repeat(fraction.length):'0';}else cell.numFmt='@';}});
 return workbook;
}
export function worksheetMatrix(sheet){
 const matrix=[];for(let r=1;r<=sheet.rowCount;r++){const values=[];for(let c=1;c<=sheet.columnCount;c++){const cell=sheet.getCell(r,c),value=cell.value;if(value&&typeof value==='object'){if(value.formula||value.sharedFormula){if(value.result==null)throw Error(`${sheet.name}!${cell.address}: 계산 결과가 없는 수식입니다. Excel에서 다시 계산해 저장하세요.`);values.push(value.result)}else if(value.richText)values.push(value.richText.map(v=>v.text).join(''));else if(value.error)throw Error(`${sheet.name}!${cell.address}: ${value.error}`);else values.push(cell.text)}else values.push(value??'');}matrix.push(values);}return matrix;
}
