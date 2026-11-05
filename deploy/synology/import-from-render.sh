#!/bin/sh
# DSM 작업 스케줄러의 사용자 정의 스크립트에 전체 내용을 붙여 넣으세요.
# 다음 한 줄의 따옴표 안에 Render External Database URL을 입력합니다.
SOURCE_DATABASE_URL='REPLACE_WITH_RENDER_EXTERNAL_DATABASE_URL'

set -eu
umask 077
TASK_DIR='/volume1/docker/sb-settings'
CONTAINER='sb-settings-postgres'
DOCKER='/usr/local/bin/docker'
if [ ! -x "$DOCKER" ]; then DOCKER='/var/packages/ContainerManager/target/usr/bin/docker'; fi
if [ ! -x "$DOCKER" ]; then printf '%s\n' '오류: Docker 실행 파일을 찾을 수 없습니다.'; exit 1; fi
case "$SOURCE_DATABASE_URL" in
  postgresql://*|postgres://*) ;;
  *) printf '%s\n' '오류: Render External Database URL을 먼저 입력하세요.'; exit 1 ;;
esac
# DB 연결 정보나 실행 명령을 로그에 출력하지 않습니다. set -x를 사용하지 마세요.
case "$SOURCE_DATABASE_URL" in *\?*) SEP='&';; *) SEP='?';; esac
SOURCE_DATABASE_URL="${SOURCE_DATABASE_URL}${SEP}sslmode=verify-full&sslrootcert=system&connect_timeout=15"
export SB_SOURCE_DATABASE_URL="$SOURCE_DATABASE_URL"

# 동일 NAS에서 이 스크립트가 중복 실행되지 않도록 원자적으로 잠급니다.
LOCK_DIR="$TASK_DIR/.migration-running"
if ! mkdir "$LOCK_DIR" 2>/dev/null; then
  printf '%s\n' '중단: 다른 이전 작업이 실행 중이거나 잠금이 남아 있습니다. 추가 실행하지 말고 기존 작업 상태부터 확인하세요.'; exit 1
fi
trap 'rmdir "$LOCK_DIR" 2>/dev/null || :' EXIT
trap 'exit 130' INT
trap 'exit 143' HUP TERM

# NAS DB가 실제 접속되는지와 대상 테이블이 비어 있는지부터 확인합니다.
if ! EXISTS=$("$DOCKER" exec "$CONTAINER" sh -c 'exec psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "SELECT CASE WHEN to_regclass('\''public.sb_settings'\'') IS NULL THEN 0 ELSE 1 END"' 2>/dev/null); then
  printf '%s\n' '오류: NAS PostgreSQL 접속 실패. 컨테이너 초기화·계정·비밀번호 파일을 확인하세요.'; exit 1
fi
if [ "$EXISTS" != '0' ]; then printf '%s\n' '중단: NAS에 sb_settings 테이블이 이미 있습니다. 기존 데이터는 덮어쓰지 않았습니다.'; exit 1; fi
mkdir -p "$TASK_DIR/backups"
STAMP=$(date '+%Y%m%d-%H%M%S')
BACKUP="$TASK_DIR/backups/render-settings-$STAMP.dump"
ERROR_LOG="$TASK_DIR/backups/.transfer-error-$STAMP.log"
# NAS 자체 DNS는 정상이나 Docker bridge DNS가 실패해 백업 도구만 host 네트워크에서 실행합니다.
# postgres 서버를 시작하지 않으며 기존 DB 볼륨·포트 설정은 바꾸지 않습니다.
printf '%s\n' '1/3 Render 설정 백업 시작 (NAS 네트워크 사용)'
if ! "$DOCKER" run --rm --network host --dns 192.168.0.1 -e SB_SOURCE_DATABASE_URL -e PGCONNECT_TIMEOUT=15 postgres:18 sh -ec '
  # Minimal postgres images may not contain the public CA bundle.
  # Package output must go to stderr so it cannot corrupt the binary dump on stdout.
  apt-get -o Acquire::Retries=1 -o Acquire::http::Timeout=20 -o Acquire::https::Timeout=20 update >&2
  DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=1 -o Acquire::http::Timeout=20 -o Acquire::https::Timeout=20 install -y --no-install-recommends ca-certificates >&2
  test -s /etc/ssl/certs/ca-certificates.crt
  export SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
  exec timeout 180 pg_dump --dbname="$SB_SOURCE_DATABASE_URL" --format=custom --table=public.sb_settings --no-owner --no-acl
' > "$BACKUP.partial" 2> "$ERROR_LOG"; then
  printf '%s\n' '오류: Render 백업 실패. DB 외부 접근 허용·접속 정보·인증서를 확인하세요. NAS DB는 변경하지 않았습니다.' '상세 오류는 backups 폴더의 관리자 전용 .transfer-error 파일에 있습니다. 공유 전 접속 정보를 가려주세요.'; exit 1
fi
mv "$BACKUP.partial" "$BACKUP"
printf '%s\n' '2/3 백업 복원 시작'
if ! "$DOCKER" exec -i "$CONTAINER" sh -c 'exec pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --exit-on-error --single-transaction --no-owner --no-acl' < "$BACKUP" 2>> "$ERROR_LOG"; then
  printf '%s\n' '오류: 복원 실패. 트랜잭션을 롤백했습니다. 원본 Render DB와 NAS 백업은 유지됩니다.'; exit 1
fi
unset SB_SOURCE_DATABASE_URL SOURCE_DATABASE_URL
printf '%s\n' '3/3 복원 결과 확인 (암호화 본문·API 키는 출력하지 않음)'
"$DOCKER" exec "$CONTAINER" sh -c 'exec psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT id, revision, updated_at, md5(encrypted_payload::text) AS payload_fingerprint FROM public.sb_settings ORDER BY id"'
printf '%s\n' 'NAS 복원 완료. Render DATABASE_URL과 암호화 키는 아직 변경하지 마세요.'
