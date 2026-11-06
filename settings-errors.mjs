import {isIP} from 'node:net';
// Never return driver messages: they can contain connection strings or user data.
export function settingsDatabaseFailure(error){
 const raw=typeof error?.code==='string'?error.code:'',message=String(error?.message||'');
 let code='DB_UNAVAILABLE',hint='DB 연결 또는 저장에 실패했습니다. 저장되지 않은 변경을 확인하세요.';
 if(raw==='SETTINGS_DECRYPTION_FAILED'){code=raw;hint='저장된 설정을 복호화하지 못했습니다. 기존 SETTINGS_ENCRYPTION_KEY가 유지됐는지 확인하세요.';}
 else if(['ENOTFOUND','EAI_AGAIN'].includes(raw)){code='DB_DNS_FAILED';hint='DB 서버 주소를 찾지 못했습니다. NAS DDNS와 서버 DNS를 확인하세요.';}
 else if(raw==='ETIMEDOUT'||/timeout|timed out/i.test(message)){code='DB_TIMEOUT';hint='DB 접속 응답 시간이 초과됐습니다. NAS 실행 상태·공인 IP·포트포워딩·방화벽을 확인하세요.';}
 else if(raw==='ECONNREFUSED'){code='DB_CONNECTION_REFUSED';hint='DB 접속이 거부됐습니다. NAS PostgreSQL 실행 상태와 5433 포트를 확인하세요.';}
 else if(['ENETUNREACH','EHOSTUNREACH'].includes(raw)){code='DB_NETWORK_UNREACHABLE';hint='DB 서버 네트워크에 도달하지 못했습니다. NAS와 공유기의 연결 상태를 확인하세요.';}
 else if(raw==='28P01'){code='DB_AUTH_FAILED';hint='DB 인증에 실패했습니다. NAS 계정·DB 비밀번호와 DATABASE_URL을 확인하세요.';}
 else if(raw==='28000'){code='DB_ACCESS_DENIED';hint='DB 접근 권한이 거부됐습니다. Render 송신 IP와 NAS 접속 허용 규칙을 확인하세요.';}
 else if(raw==='53300'){code='DB_CONNECTION_LIMIT';hint='DB 동시 접속 한도에 도달했습니다. 연결 상태를 확인하고 다시 시도하세요.';}
 else if(['ECONNRESET','57P01','57P02','57P03'].includes(raw)||/connection terminated/i.test(message)){code='DB_CONNECTION_INTERRUPTED';hint='DB 연결이 끊겼거나 재시작 중입니다. NAS DB 상태를 확인한 뒤 다시 연결하세요.';}
 else if(/CERT|TLS|SSL/.test(raw)||/certificate|sslrootcert|TLS|SSL/i.test(message)){code='DB_TLS_FAILED';hint='DB 인증서 검증 또는 TLS 설정에 실패했습니다. 도메인·인증서·갱신 반영 상태를 확인하세요.';}
 const address=message.match(/host ["']([^"']+)["']/)?.[1];
 return {code,message:hint,upstreamCode:/^[A-Z0-9_]{1,80}$/.test(raw)?raw:undefined,...(address&&isIP(address)?{deniedAddress:address}:{})};
}
// Record destination class and numeric port, never the URL, username or password.
export function settingsDatabaseTarget(value){
 if(!value)return {databaseTarget:'missing'};
 try{const url=new URL(value);if(!['postgres:','postgresql:'].includes(url.protocol)||!url.hostname)return {databaseTarget:'invalid'};const host=url.hostname.toLowerCase();return {databaseTarget:host==='sbbio1.myds.me'?'nas':host.startsWith('dpg-')||host.endsWith('.postgres.render.com')||host.endsWith('-postgres.render.com')?'render':'other',databasePort:Number(url.port||5432)};}catch{return {databaseTarget:'invalid'};}
}
