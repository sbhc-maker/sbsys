// Read-only runtime preflight. Never changes DATABASE_URL or initializes a database.
import pg from 'pg';
import {isDeepStrictEqual} from 'node:util';
import {fileURLToPath} from 'node:url';
import {settingsCipher} from '../settings-db.mjs';
const failure=code=>Object.assign(new Error(code),{code});
export function nasConnectionConfig(value){
 let url;try{url=new URL(value);}catch{throw failure('INVALID_NAS_URL');}
 if(!['postgres:','postgresql:'].includes(url.protocol)||url.hostname!=='sbbio1.myds.me'||url.port!=='5433'||url.pathname!=='/sb_settings'||url.username!=='sb_settings'||!url.password)throw failure('INVALID_NAS_URL');
 if(url.searchParams.getAll('sslmode').length!==1||url.searchParams.get('sslmode')!=='verify-full'||url.searchParams.has('sslrootcert')||url.searchParams.has('sslcert')||url.searchParams.has('sslkey')||url.searchParams.has('ssl'))throw failure('INVALID_NAS_TLS_OPTIONS');
 return {connectionString:url.toString(),ssl:{rejectUnauthorized:true},max:1,connectionTimeoutMillis:10000,query_timeout:15000,statement_timeout:10000};
}
const workspaceSql="SELECT revision, encrypted_payload, updated_at, md5(encrypted_payload::text) AS fingerprint FROM public.sb_settings WHERE id='workspace'";
export async function checkNasDatabase({sourceUrl,nasUrl,encryptionKey,poolFactory=config=>new pg.Pool(config)}){
 if(!sourceUrl)throw failure('SOURCE_DATABASE_URL_MISSING');
 let sourceAddress;try{sourceAddress=new URL(sourceUrl);}catch{throw failure('INVALID_SOURCE_URL');}
 if(sourceAddress.hostname==='sbbio1.myds.me'&&sourceAddress.port==='5433')throw failure('SOURCE_ALREADY_POINTS_TO_NAS');
 const targetConfig=nasConnectionConfig(nasUrl),cipher=settingsCipher(encryptionKey);
 const source=poolFactory({connectionString:sourceUrl,max:1,connectionTimeoutMillis:10000,query_timeout:15000,statement_timeout:10000});let target,client;
 try{
  target=poolFactory(targetConfig);client=await target.connect();
  const stream=client.connection?.stream;
  if(stream?.encrypted!==true||stream?.authorized!==true)throw failure('NAS_TLS_NOT_VERIFIED');
  const {rows:[tls]}=await client.query('SELECT ssl, version FROM pg_stat_ssl WHERE pid=pg_backend_pid()');
  if(tls?.ssl!==true)throw failure('NAS_TLS_NOT_VERIFIED');
  const [original,restored]=await Promise.all([source.query(workspaceSql),client.query(workspaceSql)]);
  const from=original.rows[0],to=restored.rows[0];if(!from||!to)throw failure('WORKSPACE_ROW_MISSING');
  let same;try{same=isDeepStrictEqual(cipher.decrypt(from.encrypted_payload),cipher.decrypt(to.encrypted_payload));}catch{throw failure('SETTINGS_DECRYPTION_FAILED');}
  const match=String(from.revision)===String(to.revision)&&same&&from.fingerprint===to.fingerprint;
  return {event:'NAS_DB_CHECK',ok:match,code:match?'READY':'SOURCE_NAS_MISMATCH',tlsVerified:true,tlsVersion:tls.version,sourceRevision:from.revision,nasRevision:to.revision,sourceFingerprint:from.fingerprint,nasFingerprint:to.fingerprint,settingsMatch:same};
 }finally{client?.release();await Promise.allSettled([source.end(),target?.end()]);}
}
export const safeCheckError=error=>({event:'NAS_DB_CHECK',ok:false,code:/^[A-Z0-9_]{1,80}$/.test(error?.code||'')?error.code:'CHECK_FAILED'});
if(process.argv[1]===fileURLToPath(import.meta.url)){
 try{const result=await checkNasDatabase({sourceUrl:process.env.DATABASE_URL,nasUrl:process.env.NAS_DATABASE_URL,encryptionKey:process.env.SETTINGS_ENCRYPTION_KEY});console.log(JSON.stringify(result));if(!result.ok)process.exitCode=1;}
 catch(error){console.error(JSON.stringify(safeCheckError(error)));process.exitCode=1;}
}
