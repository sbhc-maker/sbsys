import test from 'node:test';import assert from 'node:assert/strict';
import {checkNasDatabase,nasConnectionConfig,safeCheckError} from '../scripts/check-nas-db.mjs';import {settingsCipher} from '../settings-db.mjs';
const key='ab'.repeat(32),nasUrl='postgresql://sb_settings:private-password@sbbio1.myds.me:5433/sb_settings?sslmode=verify-full';
function fixture({stale=false,authorized=true,badKey=false}={}){
 const cipher=settingsCipher(key),value=cipher.encrypt({'order-desk-credentials':{vendor:'A',access:'PRIVATE_ACCESS',secret:'PRIVATE_SECRET'}}),queries=[],closed=[];
 const source={revision:stale?10:9,encrypted_payload:value,fingerprint:stale?'new':'same'};
 const target={revision:9,encrypted_payload:badKey?settingsCipher('cd'.repeat(32)).encrypt({}):value,fingerprint:'same'};
 let index=0;const poolFactory=config=>{const which=index++;if(which===1)assert.equal(config.ssl.rejectUnauthorized,true);
 return {query:async sql=>{queries.push(sql);return {rows:[source]};},connect:async()=>({connection:{stream:{encrypted:true,authorized}},query:async sql=>{queries.push(sql);return {rows:[sql.includes('pg_stat_ssl')?{ssl:true,version:'TLSv1.3'}:target]};},release:()=>closed.push('release')}),end:async()=>closed.push(which)};};
 return {poolFactory,queries,closed};
}
test('NAS preflight verifies TLS, decrypts both snapshots and performs SELECT only',async()=>{const f=fixture();const result=await checkNasDatabase({sourceUrl:'postgresql://source',nasUrl,encryptionKey:key,poolFactory:f.poolFactory});assert.equal(result.ok,true);assert.equal(result.nasRevision,9);assert.equal(result.tlsVerified,true);assert(f.queries.every(q=>q.startsWith('SELECT ')));assert.equal(f.closed.length,3);assert(!JSON.stringify(result).includes('PRIVATE'));assert(!JSON.stringify(result).includes('private-password'));});
test('NAS preflight rejects stale snapshots, unverifiable TLS and wrong encryption key',async()=>{for(const [options,code]of [[{stale:true},'SOURCE_NAS_MISMATCH'],[{authorized:false},'NAS_TLS_NOT_VERIFIED'],[{badKey:true},'SETTINGS_DECRYPTION_FAILED']]){const f=fixture(options);const task=checkNasDatabase({sourceUrl:'postgresql://source',nasUrl,encryptionKey:key,poolFactory:f.poolFactory});if(options.stale){const result=await task;assert.equal(result.ok,false);assert.equal(result.code,code);}else await assert.rejects(task,e=>e.code===code);assert.equal(f.closed.length,3);}});
test('NAS preflight requires exact NAS destination and full TLS validation',()=>{assert.equal(nasConnectionConfig(nasUrl).ssl.rejectUnauthorized,true);for(const url of [nasUrl.replace('verify-full','disable'),nasUrl.replace('sbbio1.myds.me','other.example'),nasUrl.replace(':5433',':5432'),nasUrl+'&sslrootcert=system',nasUrl+'&sslmode=disable'])assert.throws(()=>nasConnectionConfig(url));assert.deepEqual(safeCheckError({code:'INVALID_URL',message:nasUrl}),{event:'NAS_DB_CHECK',ok:false,code:'INVALID_URL'});});

test('NAS preflight does not compare the NAS database to itself after premature cutover',async()=>{await assert.rejects(checkNasDatabase({sourceUrl:nasUrl,nasUrl,encryptionKey:key}),e=>e.code==='SOURCE_ALREADY_POINTS_TO_NAS');});
