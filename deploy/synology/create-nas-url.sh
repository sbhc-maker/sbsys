#!/bin/sh
# DSM root 일회성 작업. 접속 주소는 파일에만 저장하고 로그에는 출력하지 않습니다.
set -eu
umask 077
TASK_DIR=${TASK_DIR:-/volume1/docker/sb-settings}
PASSWORD_FILE="$TASK_DIR/postgres_password.txt"
TARGET="$TASK_DIR/nas-database-url.txt"
if [ ! -f "$PASSWORD_FILE" ]; then printf '%s\n' '중단: postgres_password.txt 파일을 찾지 못했습니다.'; exit 1; fi
if [ -e "$TARGET" ] || [ -L "$TARGET" ]; then printf '%s\n' 'nas-database-url.txt가 이미 있습니다. 기존 파일은 변경하지 않았습니다.'; exit 0; fi
PASSWORD=$(cat "$PASSWORD_FILE")
if [ -z "$PASSWORD" ]; then printf '%s\n' '중단: DB 비밀번호 파일이 비어 있습니다.'; exit 1; fi
# Docker의 password-file 처리와 같이 후행 줄바꿈은 제외합니다.
# UTF-8 바이트를 모두 percent-encode하므로 URI 특수문자도 그대로 사용 가능합니다.
ENCODED=$(printf '%s' "$PASSWORD" | od -An -v -tx1 | awk '{for(i=1;i<=NF;i++)printf "%%%s",$i}')
OWNER=$(stat -c '%u:%g' "$PASSWORD_FILE")
TEMP=$(mktemp "$TASK_DIR/.nas-url.XXXXXX")
trap 'rm -f "$TEMP"' EXIT
printf 'postgresql://sb_settings:%s@sbbio1.myds.me:5433/sb_settings?sslmode=verify-full\n' "$ENCODED" > "$TEMP"
chmod 600 "$TEMP"
# 원래 비밀번호 파일 소유자가 File Station에서 직접 읽을 수 있도록 동일 소유자로 설정합니다.
chown "$OWNER" "$TEMP"
mv "$TEMP" "$TARGET"
unset PASSWORD ENCODED
printf '%s\n' 'NAS DB 연결 주소 파일 준비 완료: docker/sb-settings/nas-database-url.txt' '파일 내용을 Render NAS_DATABASE_URL에만 복사하세요. 채팅이나 스크린샷에 공유하지 마세요.'
