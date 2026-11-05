#!/bin/sh
# DSM root 일회성 작업. 공개 인증서 정보만 표시하며 파일·DB 설정을 변경하지 않습니다.
CERT='/volume1/docker/sb-settings/tls/server.crt'
openssl version
openssl x509 -in "$CERT" -noout -ext subjectAltName
RESULT=1
MATCH_RESULT=$(openssl x509 -in "$CERT" -noout -checkhost sbbio1.myds.me 2>&1) || :
printf '%s\n' "$MATCH_RESULT"
if printf '%s\n' "$MATCH_RESULT" | grep -Fx 'Hostname sbbio1.myds.me does match certificate' >/dev/null; then RESULT=0; fi
printf '호스트 확인 종료코드: %s\n' "$RESULT"
exit "$RESULT"
