#!/bin/sh
# DSM 일회성 작업(root)에서 실행. DB 데이터·DNS 설정을 변경하지 않습니다.
DOCKER='/usr/local/bin/docker'
if [ ! -x "$DOCKER" ]; then DOCKER='/var/packages/ContainerManager/target/usr/bin/docker'; fi
if [ ! -x "$DOCKER" ]; then printf '%s\n' 'Docker 실행 파일을 찾을 수 없습니다.'; exit 1; fi
CONTAINER='sb-settings-postgres'
RENDER_HOST='dpg-dbhntjmi0phs73eseqtg-a.oregon-postgres.render.com'
printf '%s\n' '=== NAS DNS 설정 ==='
cat /etc/resolv.conf
printf '%s\n' '=== PostgreSQL 컨테이너 DNS 설정 ==='
"$DOCKER" exec "$CONTAINER" cat /etc/resolv.conf
printf '%s\n' '=== 일반 도메인 DNS 조회 ==='
if ! "$DOCKER" exec -e 'RES_OPTIONS=attempts:1 timeout:3' "$CONTAINER" timeout 15 getent ahostsv4 example.com; then printf '%s\n' '일반 도메인 조회 실패'; fi
printf '%s\n' '=== Render DB 도메인 DNS 조회 ==='
if ! "$DOCKER" exec -e 'RES_OPTIONS=attempts:1 timeout:3' "$CONTAINER" timeout 15 getent ahostsv4 "$RENDER_HOST"; then printf '%s\n' 'Render DB 도메인 조회 실패'; fi
printf '%s\n' 'DNS 점검 완료 — 설정·데이터 변경 없음'
