#!/bin/sh
# DSM root 일회성 작업. NAS 웹 인증서는 변경하지 않고 DB용 사본만 준비합니다.
set -eu
umask 077
DOMAIN='sbbio1.myds.me'
TASK_DIR=${TASK_DIR:-/volume1/docker/sb-settings}
ARCHIVE=${NAS_CERT_ARCHIVE:-/usr/syno/etc/certificate/_archive}
CONTAINER='sb-settings-postgres'
DOCKER=${DOCKER:-/usr/local/bin/docker}
if [ ! -x "$DOCKER" ]; then DOCKER='/var/packages/ContainerManager/target/usr/bin/docker'; fi
if [ ! -x "$DOCKER" ]; then printf '%s\n' 'Docker 실행 파일을 찾을 수 없습니다.'; exit 1; fi
# 일부 NAS OpenSSL은 이름 불일치여도 종료코드 0을 반환하므로 결과 문구도 검사합니다.
cert_matches_host() {
  MATCH_RESULT=$(openssl x509 -in "$1" -noout -checkhost "$DOMAIN" 2>/dev/null) || return 1
  printf '%s\n' "$MATCH_RESULT" | grep -Fx "Hostname $DOMAIN does match certificate" >/dev/null
}
CERT_DIR=''
for CERT in "$ARCHIVE"/*/cert.pem; do
  [ -f "$CERT" ] || continue
  if cert_matches_host "$CERT" && openssl x509 -in "$CERT" -noout -checkend 0 >/dev/null 2>&1; then
    CANDIDATE=${CERT%/cert.pem}
    if [ -f "$CANDIDATE/fullchain.pem" ] && [ -f "$CANDIDATE/privkey.pem" ]; then CERT_DIR=$CANDIDATE; break; fi
  fi
done
if [ -z "$CERT_DIR" ]; then printf '%s\n' '중단: 해당 도메인의 유효한 인증서·전체 체인·개인키를 찾지 못했습니다.'; exit 1; fi
TEMP_DIR=$(mktemp -d "$TASK_DIR/.tls-prepare.XXXXXX")
trap 'rm -rf "$TEMP_DIR"' EXIT
# 파일 내용을 출력하지 않고 인증서와 키가 일치하는지 확인합니다.
if ! cert_matches_host "$CERT_DIR/fullchain.pem"; then printf '%s\n' '중단: 전체 인증서 체인의 호스트 이름이 일치하지 않습니다.'; exit 1; fi
openssl x509 -in "$CERT_DIR/fullchain.pem" -noout -checkend 0 >/dev/null
openssl x509 -in "$CERT_DIR/fullchain.pem" -pubkey -noout > "$TEMP_DIR/cert-public.pem"
openssl pkey -passin pass: -in "$CERT_DIR/privkey.pem" -pubout > "$TEMP_DIR/key-public.pem"
if ! cmp -s "$TEMP_DIR/cert-public.pem" "$TEMP_DIR/key-public.pem"; then printf '%s\n' '중단: 인증서와 개인키가 일치하지 않습니다.'; exit 1; fi
PG_UID=$("$DOCKER" exec "$CONTAINER" id -u postgres)
PG_GID=$("$DOCKER" exec "$CONTAINER" id -g postgres)
case "$PG_UID" in ''|*[!0-9]*) printf '%s\n' '오류: PostgreSQL 실행 계정 확인 실패'; exit 1;; esac
case "$PG_GID" in ''|*[!0-9]*) printf '%s\n' '오류: PostgreSQL 실행 그룹 확인 실패'; exit 1;; esac
mkdir "$TEMP_DIR/tls"
cp "$CERT_DIR/fullchain.pem" "$TEMP_DIR/tls/server.crt"
cp "$CERT_DIR/privkey.pem" "$TEMP_DIR/tls/server.key"
chmod 700 "$TEMP_DIR/tls"
chmod 600 "$TEMP_DIR/tls/server.key"
chmod 644 "$TEMP_DIR/tls/server.crt"
chown "$PG_UID:$PG_GID" "$TEMP_DIR/tls" "$TEMP_DIR/tls/server.key" "$TEMP_DIR/tls/server.crt"
cat > "$TEMP_DIR/pg_hba.conf" <<'HBA'
local   all           all                             trust
hostssl sb_settings   sb_settings  127.0.0.1/32         scram-sha-256
hostssl sb_settings   sb_settings  ::1/128              scram-sha-256
hostssl sb_settings   sb_settings  74.220.48.0/24       scram-sha-256
hostssl sb_settings   sb_settings  74.220.56.0/24       scram-sha-256
host    all           all          0.0.0.0/0            reject
host    all           all          ::/0                 reject
HBA
chmod 644 "$TEMP_DIR/pg_hba.conf"
if [ -e "$TASK_DIR/pg_hba.conf" ] && ! cmp -s "$TEMP_DIR/pg_hba.conf" "$TASK_DIR/pg_hba.conf"; then
  printf '%s\n' '중단: 기존 pg_hba.conf가 준비한 Render 접근 규칙과 다릅니다. 기존 규칙은 변경하지 않았습니다.'; exit 1
fi
if [ -e "$TASK_DIR/tls" ] && [ ! -d "$TASK_DIR/tls" ]; then printf '%s\n' '중단: tls 경로가 디렉터리가 아닙니다.'; exit 1; fi
if [ -L "$TASK_DIR/tls" ]; then printf '%s\n' '중단: tls 경로가 심볼릭 링크입니다.'; exit 1; fi
if cmp -s "$TEMP_DIR/tls/server.crt" "$TASK_DIR/tls/server.crt" && cmp -s "$TEMP_DIR/tls/server.key" "$TASK_DIR/tls/server.key" && cmp -s "$TEMP_DIR/pg_hba.conf" "$TASK_DIR/pg_hba.conf"; then
  printf '%s\n' '동일한 올바른 인증서와 접근 규칙이 이미 준비돼 있습니다. 변경하지 않았습니다.'
  openssl x509 -in "$TASK_DIR/tls/server.crt" -noout -subject -issuer -dates -ext subjectAltName
  exit 0
fi
# 아직 TLS 설정을 적용하지 않은 준비 단계에서만 기존 사본을 교체합니다.
PG_SSL=$("$DOCKER" exec "$CONTAINER" sh -c 'exec psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "SHOW ssl"')
if [ "$PG_SSL" != 'off' ]; then printf '%s\n' '중단: DB TLS가 이미 켜져 있습니다. 실행 중인 인증서는 별도 갱신 절차로 교체해야 합니다.'; exit 1; fi
if [ ! -e "$TASK_DIR/pg_hba.conf" ]; then mv "$TEMP_DIR/pg_hba.conf" "$TASK_DIR/pg_hba.conf"; fi
if [ -d "$TASK_DIR/tls" ]; then
  BACKUP="$TASK_DIR/tls-backup-$(date '+%Y%m%d-%H%M%S')-$$"
  mv "$TASK_DIR/tls" "$BACKUP"
  if ! mv "$TEMP_DIR/tls" "$TASK_DIR/tls"; then mv "$BACKUP" "$TASK_DIR/tls"; printf '%s\n' '인증서 교체 실패: 기존 사본을 원복했습니다.'; exit 1; fi
  printf '%s\n' '이전 DB용 인증서 사본은 tls-backup 폴더에 별도 보관했습니다.'
else
  mv "$TEMP_DIR/tls" "$TASK_DIR/tls"
fi
printf '%s\n' 'DB용 TLS 인증서 사본·Render IP 접근 규칙 준비 완료. DB 재시작·공유기 포트 개방·Render 주소 변경은 하지 않았습니다.'
openssl x509 -in "$TASK_DIR/tls/server.crt" -noout -subject -issuer -dates
openssl x509 -in "$TASK_DIR/tls/server.crt" -noout -ext subjectAltName
