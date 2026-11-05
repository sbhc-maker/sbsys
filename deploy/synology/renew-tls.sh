#!/bin/sh
# DSM root 일일 작업. DSM이 갱신한 인증서의 DB 사본을 반영합니다.
# NAS 웹 인증서·접근 규칙·DB 데이터는 변경하지 않습니다.
set -eu
umask 077
export LC_ALL=C
DOMAIN='sbbio1.myds.me'
TASK_DIR=${TASK_DIR:-/volume1/docker/sb-settings}
ARCHIVE=${NAS_CERT_ARCHIVE:-/usr/syno/etc/certificate/_archive}
DOCKER=${DOCKER:-/usr/local/bin/docker}
if [ ! -x "$DOCKER" ]; then DOCKER='/var/packages/ContainerManager/target/usr/bin/docker'; fi
if [ ! -x "$DOCKER" ]; then printf '%s\n' 'Docker 실행 파일을 찾을 수 없습니다.'; exit 1; fi
TLS="$TASK_DIR/tls"
if [ ! -d "$TLS" ] || [ -L "$TLS" ]; then printf '%s\n' '중단: 올바른 DB용 tls 디렉터리가 없습니다.'; exit 1; fi
LOCK="$TASK_DIR/.tls-renew-running"
if ! mkdir "$LOCK" 2>/dev/null; then printf '%s\n' '중단: 다른 인증서 반영 작업이 실행 중이거나 잠금이 남아 있습니다.'; exit 1; fi
TEMP=''
cleanup(){ [ -z "$TEMP" ] || rm -rf "$TEMP"; rmdir "$LOCK" 2>/dev/null || :; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' HUP TERM
matches(){
 RESULT=$(openssl x509 -in "$1" -noout -checkhost "$DOMAIN" 2>/dev/null) || return 1
 printf '%s\n' "$RESULT" | grep -Fx "Hostname $DOMAIN does match certificate" >/dev/null
}
expiry(){
 openssl x509 -in "$1" -noout -enddate | awk '{m=substr($1,10);p=index("JanFebMarAprMayJunJulAugSepOctNovDec",m);if(p==0)exit 1;t=$3;gsub(/:/,"",t);printf "%04d%02d%02d%s",$4,(p+2)/3,$2,t}'
}
# 같은 도메인 인증서가 여러 개면 만료일이 가장 늦은 것을 선택합니다.
CERT_DIR=''; BEST=''
for CERT in "$ARCHIVE"/*/cert.pem; do
 [ -f "$CERT" ] || continue
 if matches "$CERT" && openssl x509 -in "$CERT" -noout -checkend 0 >/dev/null 2>&1; then
  DIR=${CERT%/cert.pem}
  [ -f "$DIR/fullchain.pem" ] && [ -f "$DIR/privkey.pem" ] || continue
  END=$(expiry "$CERT")
  if [ -z "$BEST" ] || [ "$END" \> "$BEST" ]; then BEST=$END; CERT_DIR=$DIR; fi
 fi
done
if [ -z "$CERT_DIR" ]; then printf '%s\n' '중단: 도메인에 맞는 유효한 DSM 인증서가 없습니다.'; exit 1; fi
if matches "$TLS/server.crt" && openssl x509 -in "$TLS/server.crt" -noout -checkend 0 >/dev/null 2>&1; then
 CURRENT=$(expiry "$TLS/server.crt")
 if [ "$CURRENT" \> "$BEST" ]; then printf '%s\n' '현재 DB 인증서의 만료일이 더 늦어 변경하지 않았습니다.'; exit 0; fi
fi
TEMP=$(mktemp -d "$TASK_DIR/.tls-renew.XXXXXX")
cp "$CERT_DIR/fullchain.pem" "$TEMP/server.crt"
cp "$CERT_DIR/privkey.pem" "$TEMP/server.key"
if ! matches "$TEMP/server.crt"; then printf '%s\n' '중단: 복사한 인증서의 호스트 이름이 다릅니다.'; exit 1; fi
openssl x509 -in "$TEMP/server.crt" -noout -checkend 0 >/dev/null
openssl x509 -in "$TEMP/server.crt" -pubkey -noout > "$TEMP/cert-public.pem"
openssl pkey -passin pass: -in "$TEMP/server.key" -pubout > "$TEMP/key-public.pem"
if ! cmp -s "$TEMP/cert-public.pem" "$TEMP/key-public.pem"; then printf '%s\n' '중단: 갱신 인증서와 개인키가 다릅니다.'; exit 1; fi
if cmp -s "$TEMP/server.crt" "$TLS/server.crt" && cmp -s "$TEMP/server.key" "$TLS/server.key"; then
 printf '%s\n' '인증서 변경 없음. 현재 DB 인증서를 유지했습니다.'
 openssl x509 -in "$TLS/server.crt" -noout -enddate
 exit 0
fi
STATE=$("$DOCKER" exec sb-settings-postgres psql -X -v ON_ERROR_STOP=1 -U sb_settings -d sb_settings -p 5433 -Atc "SELECT current_setting('ssl')||'|'||current_setting('port')||'|'||current_setting('ssl_cert_file')")
if [ "$STATE" != 'on|5433|/run/sb-postgres-tls/server.crt' ]; then printf '%s\n' '중단: 예상한 NAS TLS 서버 설정이 아닙니다.'; exit 1; fi
PG_UID=$("$DOCKER" exec sb-settings-postgres id -u postgres)
PG_GID=$("$DOCKER" exec sb-settings-postgres id -g postgres)
case "$PG_UID" in ''|*[!0-9]*) exit 1;; esac
case "$PG_GID" in ''|*[!0-9]*) exit 1;; esac
chmod 600 "$TEMP/server.key"
chmod 644 "$TEMP/server.crt"
chown "$PG_UID:$PG_GID" "$TEMP/server.key" "$TEMP/server.crt"
BACKUP="$TASK_DIR/tls-backup-renew-$(date '+%Y%m%d-%H%M%S')-$$"
mkdir "$BACKUP"
cp "$TLS/server.crt" "$BACKUP/server.crt"
cp "$TLS/server.key" "$BACKUP/server.key"
# 마운트한 tls 디렉터리 자체를 바꾸지 않고 내부 파일만 교체합니다.
restore(){
 cp "$BACKUP/server.crt" "$TLS/server.crt"
 cp "$BACKUP/server.key" "$TLS/server.key"
 chmod 600 "$TLS/server.key"
 chmod 644 "$TLS/server.crt"
 chown "$PG_UID:$PG_GID" "$TLS/server.key" "$TLS/server.crt"
}
if ! mv "$TEMP/server.crt" "$TLS/server.crt"; then restore; exit 1; fi
if ! mv "$TEMP/server.key" "$TLS/server.key"; then restore; exit 1; fi
if ! RELOADED=$("$DOCKER" exec sb-settings-postgres psql -X -v ON_ERROR_STOP=1 -U sb_settings -d sb_settings -p 5433 -Atc 'SELECT pg_reload_conf()'); then
 restore
 printf '%s\n' '오류: 설정 다시 읽기 요청 실패. 이전 인증서 파일로 원복했습니다.'; exit 1
fi
if [ "$RELOADED" != 't' ]; then restore; printf '%s\n' '오류: 설정 다시 읽기를 접수하지 못해 이전 파일로 원복했습니다.'; exit 1; fi
printf '%s\n' '갱신 인증서를 DB용 파일에 반영하고 설정 다시 읽기를 요청했습니다. DB 재시작은 하지 않았습니다.'
openssl x509 -in "$TLS/server.crt" -noout -subject -enddate -ext subjectAltName
