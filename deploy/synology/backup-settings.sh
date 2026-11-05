#!/bin/sh
# DSM root 예약 작업. NAS 설정 테이블을 백업하며 원본 DB를 변경하지 않습니다.
set -eu
umask 077
TASK_DIR=${TASK_DIR:-/volume1/docker/sb-settings}
DOCKER=${DOCKER:-/usr/local/bin/docker}
if [ ! -x "$DOCKER" ]; then DOCKER='/var/packages/ContainerManager/target/usr/bin/docker'; fi
if [ ! -x "$DOCKER" ]; then printf '%s\n' 'Docker 실행 파일을 찾을 수 없습니다.'; exit 1; fi
DIR="$TASK_DIR/backups/daily"
mkdir -p "$DIR"
STAMP=$(date '+%Y%m%d-%H%M%S')
FILE="$DIR/settings-$STAMP-$$.dump"
PARTIAL="$FILE.partial"
trap 'rm -f "$PARTIAL"' EXIT
"$DOCKER" exec sb-settings-postgres timeout 120 pg_dump -U sb_settings -d sb_settings -p 5433 --format=custom --table=public.sb_settings --lock-wait-timeout=30s --no-owner --no-acl > "$PARTIAL"
# 파일이 PostgreSQL custom 백업으로 읽히는지 검사합니다. 실제 복원 검사는 별도입니다.
"$DOCKER" exec -i sb-settings-postgres pg_restore --list < "$PARTIAL" > /dev/null
mv "$PARTIAL" "$FILE"
printf '%s\n' 'NAS 설정 DB 백업 완료. 원본 DB와 기존 백업은 변경하지 않았습니다.'
printf '백업 파일: %s\n' "$FILE"
printf '파일 크기: %s bytes\n' "$(wc -c < "$FILE" | tr -d ' ')"
