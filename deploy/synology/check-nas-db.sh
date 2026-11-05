#!/bin/sh
# DSM root 일회성 작업. NAS DB의 설정과 복원 메타데이터만 읽습니다.
set -eu
DOCKER='/usr/local/bin/docker'
if [ ! -x "$DOCKER" ]; then DOCKER='/var/packages/ContainerManager/target/usr/bin/docker'; fi
if [ ! -x "$DOCKER" ]; then printf '%s\n' 'Docker 실행 파일을 찾을 수 없습니다.'; exit 1; fi
"$DOCKER" exec -e PGCONNECT_TIMEOUT=10 sb-settings-postgres psql -X -v ON_ERROR_STOP=1 -U sb_settings -d sb_settings -p 5433 -c 'SHOW ssl; SHOW port; SELECT id, revision, updated_at FROM public.sb_settings; SELECT count(*) AS hba_errors FROM pg_hba_file_rules WHERE error IS NOT NULL;'
