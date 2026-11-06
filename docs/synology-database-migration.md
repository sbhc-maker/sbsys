# Render PostgreSQL → Synology NAS 이전 작업서

작성일: 2026-11-05 (한국시간)

현재 상태: Render의 운영 연결 전환 후 NAS 실제 쓰기를 revision 10으로 확인했다. 테스트 값 원복·다른 브라우저 공유 확인·임시 설정 정리·인증서 자동 반영·정기 백업 등록은 마무리 단계다.

## 확인된 NAS 정보와 다음 설치 단계

사용자가 제공한 정보:

- 모델: **DS124**
- DSM: **7.4.1-90080 Update 1**
- Container Manager: **설치 완료**
- 원본 Render PostgreSQL: **18 — 사용자 확인**

패키지 설치·실행과 실제 PostgreSQL 컨테이너 구동은 이 환경에서 직접 확인하지 않았다. NAS ARM 환경에 맞는 공식 PostgreSQL 이미지를 사용하며 `linux/amd64` 플랫폼을 강제 지정하지 않는다.

설치 준비:

1. File Station에서 `docker` 공유 폴더를 확인한다. 없으면 제어판 → 공유 폴더에서 전용 공유 폴더를 만든다.
2. 그 아래 `sb-settings` 폴더를 만든다. 예시 경로는 `/volume1/docker/sb-settings`이며 실제 볼륨 이름을 확인한다.
3. Container Manager에 **프로젝트** 메뉴와 **생성** 기능이 있는지 확인한다.
4. 원본과 같은 `postgres:18` 이미지를 사용한다. Compose 기본값이 18이므로 `.env` 파일은 필수가 아니다.
5. 비밀번호 파일·Compose 파일을 준비한 후 프로젝트를 생성한다. 비밀값은 채팅에 보내지 않는다.

DS124용 초기 설정은 `max_connections=20`, `shared_buffers=32MB`, `work_mem=2MB`, `maintenance_work_mem=32MB`다. 현재 앱의 DB 풀 최대 5개 연결과 소규모 공유 설정 저장을 기준으로 한 초기값이며, 실제 메모리 사용량은 NAS에서 확인한다. Container Manager 설정 파일의 문법만 검사했으며 ARM NAS에서의 실행 검증은 아직 하지 않았다.

## 이전 대상과 유지할 것

- 이전 대상: `sb_settings` 테이블의 API 설정·코드표·ERP 매핑·수정 시각·IP·revision. 페이로드는 암호화된 그대로 옮긴다.
- 유지: Render 웹서비스, GitHub 저장소, 도메인, 기존 `SETTINGS_ENCRYPTION_KEY`, `WORKSPACE_PASSWORD_HASH`.
- 별도 보관: 주문 조회 데이터·재고·엑셀·조회 기간은 현재 브라우저에 저장한다. DB 복원만으로 다른 브라우저로 옮겨지지 않는다.
- NAS로 DB를 옮겨도 현재 앱의 단일 서버 SSE 변경 알림은 그대로 사용한다.

## 먼저 확인할 정보

1. NAS 모델·CPU·메모리·DSM 버전·Container Manager 지원 및 설치 여부.
2. NAS 관리자 접근, 공유기/방화벽 변경 권한, 회사 네트워크 구성.
3. 현재 원본 DB가 살아 있는지와 백업 가능 여부. PostgreSQL 버전은 18로 확인했다.
4. 기존 암호화 키와 비밀번호 해시의 별도 보관 여부. 키를 채팅·GitHub에 올리지 않는다.
5. 웹은 Render에 유지할지. 기본 계획은 Render 유지다.

현재 앱에 등록된 비밀값이나 운영 DB 접근 권한을 개발 환경이 가지고 있다고 가정하지 않는다.

## 연결 경로를 먼저 결정

`deploy/synology/compose.yaml`은 NAS 로컬 `127.0.0.1:5433`에만 DB를 연다. 따라서 이 파일만 설치해서는 Render가 NAS DB에 연결할 수 없다. Render에서 `localhost`, `192.168.*`, `10.*` 또는 NAS QuickConnect 웹 주소를 DB 주소로 넣어도 연결되지 않는다.

실제 연결은 아래 중 확인된 경로로 구성한다.

- **사설 연결:** Render 실행 환경에서도 사용할 수 있는 VPN/터널 경로를 구성한다. NAS에 Tailscale만 설치했다고 Render가 자동으로 그 네트워크에 들어오는 것은 아니다. Render 측 클라이언트·프록시 및 재시작 시 연결 유지까지 확인한다.
- **외부 PostgreSQL 연결:** 도메인·PostgreSQL TLS·인증서 호스트명 검증을 구성하고 Render의 확인된 송신 주소만 NAS 방화벽과 `pg_hba.conf`에서 허용한다. 이 경우 전용 DB 설정·인증서 마운트·포트 바인딩 수정이 추가로 필요하며 현재 템플릿은 이 구성을 구현하지 않는다. TLS 검증을 끄지 않는다.
- **웹과 DB 모두 NAS:** 별도 선택지다. DB는 Docker 내부 네트워크에 두고 웹에만 HTTPS 리버스 프록시를 둔다. 이 방식은 DB만 이전하는 것보다 작업 범위가 크므로 현재 기본 계획에 포함하지 않는다.

연결 경로가 준비되기 전에는 Render `DATABASE_URL`을 바꾸지 않는다.

## 1. 원본 확인·백업 준비

- 기존 사이트가 정상인지 확인하고 코드표·매핑의 마지막 수정 시각을 기록한다.
- 원본 DB의 `SHOW server_version;` 결과를 확인한다. 최초 이전에서는 NAS PostgreSQL을 같은 메이저 버전으로 맞춰 이전과 업그레이드를 분리한다.
- 원본보다 오래된 `pg_dump`로 백업하지 않는다. 아래 명령은 확인된 원본 버전과 동일한 `postgres:18` 클라이언트를 사용한다.
- 무료 원본 DB가 이미 만료됐다면 새 DB 생성만으로 기존 설정이 복구되지 않는다. 남아 있는 백업·기존 서비스 접근 가능 여부를 먼저 확인한다.
- 설정 변경을 잠시 중단하고 최종 백업부터 복원·전환 검증까지 수정하지 않는다. 현재 앱에 쓰기 차단 유지보수 모드는 없으므로 사용자에게 작업 중단을 안내한다.

## 2. NAS DB 생성 — Container Manager 지원 모델에 한함

NAS 전용 공유 폴더의 예: `/volume1/docker/sb-settings`. 실제 볼륨 번호·공유 폴더 권한은 NAS에서 확인한다.

해당 폴더에 `deploy/synology/compose.yaml`을 배치한다. 기본 이미지가 `postgres:18`이므로 `.env`는 없어도 된다. 이미지 태그를 별도로 고정할 때만 `.env.example`을 `.env`로 복사한다. `postgres_password.txt`에는 새 NAS DB용 강한 비밀번호만 저장하고 관리자만 읽도록 제한한다. 이는 기존 API 설정 비밀번호와 별개다.

SSH 터미널 사용 시 예시:

```sh
mkdir -p backups
umask 077
openssl rand -base64 36 > postgres_password.txt
chmod 600 postgres_password.txt
```

Container Manager → 프로젝트 → 생성에서 프로젝트 경로와 Compose 파일을 지정해 시작한다. DB 비밀번호 파일도 같은 프로젝트 경로에 있어야 한다. Container Manager 메뉴와 권한 설정은 DSM 버전에 따라 다를 수 있다.

PostgreSQL 18의 볼륨은 `/var/lib/postgresql`에 연결하며 데이터는 그 안의 `18/docker`에 저장한다. 이전 버전의 `/var/lib/postgresql/data` 마운트와 섞지 않는다.

`postgres-data`는 영구 데이터 폴더다. 컨테이너를 지워도 이 폴더를 삭제하지 않는다. 데이터 폴더를 유지한 채 비밀번호 파일만 바꿔도 기존 DB 비밀번호는 바뀌지 않는다. 운영 비밀번호 변경은 PostgreSQL에서 별도로 수행해야 한다.

## 3. 원본 DB 백업

NAS에서 원본 DB로 연결할 수 있을 때의 예시다. Render 외부 연결 주소를 사용하며 내부 전용 주소는 NAS에서 접근할 수 없다.

비밀 파일 `source-db.env`에 원본 DB 접속값을 기록한다. 키 목록:

```text
PGHOST=원본 외부 호스트
PGPORT=5432
PGDATABASE=원본 DB명
PGUSER=원본 사용자
PGPASSWORD=원본 비밀번호
PGSSLMODE=verify-full
```

제공자 인증서에 맞는 `PGSSLROOTCERT`도 설정한다. 해당 libpq 버전이 지원하면 시스템 인증서 저장소를 사용할 수 있다. 자체 CA가 필요하면 파일을 읽기 전용으로 마운트하고 컨테이너 경로를 지정한다. 이 파일은 예시 접속값을 실제 값으로 바꾼 후 관리자 전용 읽기 권한으로 저장한다. Git에는 추가하지 않는다.

확인된 PostgreSQL 18 원본 기준:

```sh
chmod 600 source-db.env
docker run --rm --env-file ./source-db.env --volume "$PWD/backups:/backups" postgres:18 pg_dump --format=custom --no-owner --no-acl --file=/backups/sb-settings.dump
```

백업 도구 종료 코드가 0인지 확인한다. `pg_restore --list`로 백업 목록에 `sb_settings`와 데이터 항목이 있는지 확인한다. 같은 암호화 키를 별도로 보관해야 실제 API 설정을 복호화할 수 있다.

## 4. 비어 있는 NAS DB에 복원

NAS DB를 아직 앱에 연결하지 않은 상태에서 복원한다. 새 DB에 `sb_settings` 테이블이 이미 생겼다면 원인을 확인하고 별도 빈 DB를 사용한다. 운영 테이블을 `--clean`으로 덮어쓰지 않는다.

Compose 프로젝트 경로에서:

```sh
docker compose exec -T postgres sh -c 'export PGPASSWORD="$(cat "$POSTGRES_PASSWORD_FILE")"; exec pg_restore --host=127.0.0.1 --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" --exit-on-error --single-transaction --no-owner --no-acl' < backups/sb-settings.dump
```

원본과 복원본에 다음 읽기 전용 SQL을 실행해 비교한다. 암호화된 본문이나 복호화된 API 키는 출력하지 않는다.

```sql
SELECT id, revision, updated_at, updated_by_ip,
       md5(encrypted_payload::text) AS payload_fingerprint
FROM sb_settings
ORDER BY id;
```

행 수·revision·수정 정보·암호화 페이로드 지문이 같은지 확인한다. 복원 직후까지 앱이 쓰지 않았다면 같아야 한다. 이후 정상 수정 시 지문과 revision은 바뀐다.

## 5. Render에서 연결 시험 후 전환

NAS가 아니라 **Render 실행 환경에서** 새 DB 호스트·포트에 접속 가능한지 확인한다. DNS·TCP·TLS·DB 인증을 통과하고 위 읽기 전용 SQL 결과를 확인한 다음 전환한다.

- 기존 `DATABASE_URL`은 원복용으로 보관한다.
- `DATABASE_URL`을 확인한 NAS 연결 주소로 변경한다. 비밀번호에 URI 특수문자가 있으면 적절히 인코딩한다.
- `SETTINGS_ENCRYPTION_KEY`와 `WORKSPACE_PASSWORD_HASH`는 기존 값 그대로 둔다.
- Render를 재배포하고 `/api/settings/status`의 DB 모드와 실제 설정 조회·복호화를 확인한다. 단순 HTTP 200만으로 DB 조회 성공이라고 판단하지 않는다.
- 코드표·ERP 매핑의 실제 값, API 설정 잠금 해제, 쿠팡·네이버 연결을 확인한다.
- 테스트용 코드표 값을 한 번 수정한 뒤 다른 브라우저에서 자동 반영되는지 확인하고 원래 값으로 되돌린다.
- 웹·DB를 재시작해도 데이터가 남는지 확인한다. 초기 점검이 끝나기 전에는 기존 DB를 삭제하지 않는다.

## 6. 문제 발생 시 원복

새 DB에서 아무도 수정하지 않았다면 Render `DATABASE_URL`을 기존 값으로 되돌려 재배포한다. 새 DB에서 수정이 발생했다면 두 DB가 달라지므로 단순히 되돌리기 전에 NAS DB도 백업하고 변경분을 확인한다. 검증되지 않은 상태에서 양쪽 DB를 번갈아 운영하지 않는다.

NAS 장애·전원 차단·회사 인터넷 장애 시 Render 사이트가 DB 설정을 불러오지 못할 수 있다. 앱은 DB 오류 시 브라우저 저장 모드로 자동 전환하지 않는다.

## 7. 이전 후 백업

- NAS 데이터 폴더와 별개로 PostgreSQL 논리 백업을 주기적으로 만든다.
- 백업은 NAS 외부에도 한 부 보관한다. RAID나 같은 NAS의 파일 복사만으로 외부 백업을 대신하지 않는다.
- 실행 중인 PostgreSQL 데이터 폴더를 임의로 복사한 파일을 유일한 백업으로 사용하지 않는다.
- 암호화 키와 비밀번호 해시도 회사 비밀관리 수단에 보관한다.
- DSM 작업 스케줄러·Hyper Backup 대상, 보관 주기와 실제 복원 검사는 NAS 사양·운영 조건 확인 후 설정한다.

## 작업 상태 기록

| 항목 | 상태 |
|---|---|
| NAS 모델·DSM·Container Manager 확인 | DS124 / DSM 7.4.1-90080 Update 1 / 설치 완료 — 사용자 확인 |
| 원본 DB 상태·버전 확인 | 버전 18 사용자 확인 / 접속·백업 가능 여부 대기 |
| NAS DB 설치 템플릿 | 작성 |
| Render→NAS 연결 경로 | DDNS·TLS·Render 송신 범위·NAS 방화벽·TCP 5433 포트포워딩 구성 및 런타임 검증 완료 |
| 실제 백업·복원·지문 비교 | NAS 복원 성공: workspace 1행·revision 9·암호화 지문 출력 확인. 원본 현재값과 최종 전환 직전 재비교 필요 |
| Render 환경변수 변경·운영 전환 | 운영 사이트 수정 후 NAS revision 10으로 실제 저장 확인 |
| 양쪽 브라우저·API·재시작 검증 | Render 런타임 TLS·복호화·NAS 쓰기 확인 / 다른 브라우저 공유·실제 API 재조회는 사용자 최종 점검 필요 |

## Windows·SSH 없이 NAS에서 직접 가져오기

SSH 로그인이 확인되지 않아, NAS의 DSM 관리자 화면에서 일회성 작업으로 실행하는 경로도 준비했다. `deploy/synology/import-from-render.sh`는 NAS 안에서 기존 PostgreSQL 18 컨테이너의 도구를 사용한다. Windows에 PostgreSQL 도구를 설치하지 않는다.

1. DSM → 제어판 → 작업 스케줄러 → 생성 → 예약된 작업 → 사용자 정의 스크립트.
2. 이름 `SB-DB-이전`, 사용자 `root`. 자동 실행을 비활성화하고 수동으로 한 번만 실행한다.
3. 작업 설정의 사용자 정의 스크립트에 위 파일 전체 내용을 붙여 넣는다.
4. `SOURCE_DATABASE_URL` 한 줄의 값만 Render **External Database URL**로 바꾼다. 주소에 작은따옴표가 있다면 그대로 넣지 말고 접속값 처리 방법부터 확인한다. 비밀주소를 채팅·스크린샷에 공개하지 않는다. 스크립트와 작업 설정은 관리자만 접근하도록 한다.
5. `/volume1/docker/sb-settings`가 실제 프로젝트 경로인지 확인한다. 사용자 화면에서 확인한 경로를 기본값으로 사용한다.
6. 설정·코드표·매핑 수정 작업을 잠시 멈추고 생성한 작업을 선택해 수동 실행한다.
7. 작업 결과/출력에서 성공 또는 오류를 확인한다. 성공 시 `workspace` 행의 revision·수정시각·암호화 지문이 표시된다. 원본 백업 파일은 NAS `backups`에 보관된다.
8. 완료 후 작업을 비활성화하고 스크립트의 접속 주소를 지운다. 관리자 전용 오류 로그에도 접속 식별정보가 들어갈 수 있으므로 확인 후 정리하고 외부 공유 전 가린다.

이 스크립트는 원본의 `public.sb_settings` 테이블만 백업한다. 원본 DB는 읽기만 하며 변경하지 않는다. NAS DB 접속 또는 원본 백업이 실패하면 복원하지 않고 중단한다. NAS에 같은 테이블이 있으면 덮어쓰지 않는다. 복원은 한 트랜잭션으로 수행하고 오류 시 롤백한다. 자동 재실행하지 않는다.

백업은 NAS 로컬에 생성된다. 위 과정이 성공해도 **Render에서 NAS DB에 접속하는 경로는 아직 별도 작업**이며, Render 운영 연결이 자동 전환되는 것은 아니다. 기존 암호화 키는 그대로 보관한다. 이 절차의 셸 문법은 검사했지만 실제 NAS와 Render 원본 접속으로 실행한 것은 아니다.

## 첫 실행 결과: NAS 컨테이너 DNS 조회 실패

사용자 실행 결과: `pg_dump`가 Render 외부 호스트를 찾지 못하고 `Temporary failure in name resolution`로 실패했다. 이 실행은 백업 단계에서 중단됐으며 복원 단계는 실행하지 않았다. DB 비밀번호·TLS 인증서 검증까지 도달했다고 판단할 수 없다.

다음 진단은 `deploy/synology/check-dns.sh`를 DSM의 별도 일회성 root 작업으로 실행한다. NAS/컨테이너의 resolver 설정과 일반 도메인·Render 도메인 조회 결과만 확인하며 DB나 DNS 설정은 변경하지 않는다. 두 도메인 모두 실패하면 NAS·Docker의 DNS/외부 네트워크 경로를, 일반 도메인만 성공하면 Render 주소 정확성·DNS 응답을 추가 확인한다. 확인 없이 DB 비밀번호나 인증서를 바꾸지 않는다.

반복 실행 보고에 따라 이전 스크립트에 작업 디렉터리 원자적 잠금과 DB 접속 제한 시간 15초를 추가했다. 이 수정은 NAS에 이미 붙여 넣은 스크립트를 자동 갱신하지 않는다. 잠금이 남아 있으면 실제 실행 중인 작업이 없는지 확인하기 전 삭제하지 않는다. DNS 점검 중에는 기존 이전 작업을 비활성화하고 재실행하지 않는다.


## DNS 후속 점검과 백업 경로 우회

사용자 점검에서 NAS 자체는 공유기 `192.168.0.1` DNS로 일반 주소를 조회했다. 컨테이너는 공용 DNS와 공유기 DNS 모두 실패했고, 공유기 DNS 적용 후에도 `getent` 종료코드는 2였다. Docker 내부 resolver `127.0.0.11` 표기 자체는 정상이다. 정확한 원인이 NAS 방화벽·Docker forwarding·내부 resolver 중 어디인지는 아직 확인하지 못했다.

백업 단계만 `docker run --rm --network host --dns 192.168.0.1 ... postgres:18 sh -c 'exec timeout 180 pg_dump ...'`로 변경했다. NAS와 같은 네트워크 경로에서 이미 설치한 PostgreSQL 18 도구를 실행하며, PostgreSQL 서버나 외부 포트를 추가로 열지 않는다. 원본 접속 제한은 15초, 백업 전체 제한은 180초다. 복원은 기존 NAS 컨테이너의 로컬 PostgreSQL에 수행한다. NAS 자체 주소 조회 성공은 원본 DB의 TCP·TLS·인증 성공을 의미하지 않으므로 실제 백업 결과를 추가 확인한다.

이 우회는 NAS DB 컨테이너의 bridge 네트워크 문제 자체를 해결한 것은 아니다. 향후 Render→NAS 연결은 별도로 검증한다. 이미 DSM에 저장한 작업에는 수정된 백업 명령을 사용자가 적용해야 한다.


## Host 네트워크 적용 후 인증서 경로 오류

사용자 실제 실행에서 Render 호스트가 IP로 해석됐다. 다음 단계에서 `root certificate file /etc/ssl/certs/ca-certificates.crt does not exist` 오류가 발생했다. DNS 우회는 적용됐으나 TLS 검증은 아직 성공하지 않았다. PostgreSQL 18 클라이언트가 안내한 `sslrootcert=system`을 사용하도록 이전 스크립트를 수정하고 `sslmode=verify-full`은 유지했다. 시스템 신뢰 루트가 실제 이미지에 갖춰져 있는지는 다음 실행으로 확인한다. 없으면 신뢰할 수 있는 CA 묶음을 별도 제공해야 하며 검증을 끄지 않는다. 원본 백업·NAS 복원은 아직 완료되지 않았다.


## System trust 적용 후 certificate verify failed

사용자 실행에서 `sslrootcert=system`으로 바꾼 뒤에도 `SSL error: certificate verify failed`가 발생했다. 처음 CA 파일이 없었던 사실에 근거해, 백업용 최소 이미지에 CA 묶음이 빠졌을 가능성을 먼저 처리한다. 백업 임시 컨테이너에서 서명 검증되는 배포판 저장소로부터 `ca-certificates`를 설치하고, 인증서 파일 존재를 확인한 뒤 `SSL_CERT_FILE`을 지정한다. `sslmode=verify-full`은 유지한다. 패키지 설치 출력은 stderr로 보내 바이너리 백업 파일에 섞이지 않게 한다. 실제 Render 인증서 체인의 발급자·유효 기간까지 확인한 것은 아니므로 CA 설치 후에도 실패하면 인증서 체인과 NAS 시간을 별도로 확인한다. TLS 검증을 끄지 않는다.

이 조치는 기존 NAS PostgreSQL 컨테이너에는 패키지를 설치하지 않는다. 일회성 백업 컨테이너에서만 실행하고 종료 후 컨테이너를 삭제한다. 백업·복원 성공 여부는 다음 NAS 실행 결과로 확인한다.


## NAS 복원 성공 — 사용자 실행 결과 확인

사용자 작업 결과에서 `1/3 Render 설정 백업 시작`, `2/3 백업 복원 시작`, `3/3 복원 결과 확인`과 최종 `NAS 복원 완료`를 확인했다.

| 필드 | 복원 결과 |
|---|---|
| id | workspace |
| revision | 9 |
| updated_at | 2026-10-31 21:05:26.77898+09 |
| payload_fingerprint | 3625bd07115dc533243ed7ff3fc4f7a4 |
| 행 수 | 1 |

이것은 사용자 실행 출력으로 확인한 NAS 테이블 복원 성공이다. 현재 운영 Render의 연결 주소 변경·앱에서의 복호화·NAS 대상으로 저장·브라우저 간 반영은 아직 검증하지 않았다. 원본의 현재 revision이 이후에 바뀌면 최종 전환 전 수정 중단과 새 백업·차이 확인이 필요하다. 기존 NAS 테이블을 임의로 덮어쓰거나 지우지 않는다.

다음 단계는 Render→NAS 접속 경로 확정이다. 현재 Compose 포트는 NAS loopback에만 열려 있으므로 공인 주소만 DATABASE_URL에 넣어도 접속할 수 없다. DDNS/도메인·TLS 인증서·Render 송신 주소 제한을 구성하거나 검증한 사설 연결 경로가 준비된 후에 전환한다. 백업에 사용한 host 네트워크는 일회성 도구의 설정이며 NAS PostgreSQL의 외부 연결 구성까지 완료한 것은 아니다.

## NAS DDNS와 TLS 사본 준비

사용자는 DDNS가 `sbbio1.myds.me`라고 확인했고 인증서가 있다고 보고했다. 실제 SAN·발급자·유효기간·신뢰 체인은 아직 확인하지 않았다. `prepare-tls.sh`는 DSM 인증서 저장소에서 해당 호스트에 맞고 만료되지 않은 인증서를 찾고, 전체 체인과 개인키가 일치하는지 검사한 후 PostgreSQL 실행 계정 소유의 별도 `tls` 폴더로 복사한다. 개인키 내용은 출력하지 않으며 기존 `tls` 폴더가 있으면 중단한다. 원본 NAS 웹 인증서·실행 중인 DB 설정·공유기 포트·Render 환경변수를 변경하지 않는다. 이 스크립트가 성공해도 공개 CA 체인의 신뢰 검증까지 완료된 것은 아니다.

다음 필수 정보는 Render **웹서비스**의 Connect → Outbound에 표시된 송신 IP 범위다. PostgreSQL 접근 규칙에는 실제 확인된 CIDR만 허용하며 `0.0.0.0/0` 전체 허용을 추가하지 않는다. IP 범위 확보와 인증서 확인 전에는 외부 DB 포트를 열지 않는다. 현재 기존 Container Manager 프로젝트 이름은 사용자 화면 기준 `sbdata`, 컨테이너 이름은 `sb-settings-postgres`다.

## Render 송신 범위 확인과 TLS 구성 준비

사용자가 Web Service 송신 범위 `74.220.48.0/24`, `74.220.56.0/24`를 제공했다. `pg_hba.conf`는 이 두 범위의 `sb_settings` DB·사용자에 한해 `hostssl`/SCRAM 접속을 허용한다. 그 외 TCP는 거부하고, 컨테이너 내부 관리용 Unix socket은 기존 trust 동작을 유지한다. NAS 로컬 TCP도 TLS·비밀번호를 요구한다.

`compose.tls.yaml`은 기존 구성과 병합하는 override가 아니라 전체 대체 구성이다. 기존 `postgres-data`와 비밀번호 파일을 그대로 사용하고, 확인된 Docker bridge 문제를 피하기 위해 host 네트워크에서 PostgreSQL의 포트 자체를 5433으로 설정한다. `ports`는 지정하지 않는다. TLS를 활성화하고 최소 TLS 1.2, 별도 인증서·개인키와 명시적 HBA 파일을 읽기 전용으로 마운트한다. `PGPORT=5433`을 설정해 컨테이너 내부의 기존 psql 작업도 새 포트로 연결한다.

`prepare-tls.sh`는 인증서 사본과 위 접근 규칙을 준비할 뿐 DB를 재시작하거나 공유기 포트를 열지 않는다. Compose 문법·설정 구조를 검사했고 임시 테스트 인증서로 도메인 일치·불일치 거부·키 파일 0600·기존 파일 덮어쓰기 방지를 검사했다. 실제 NAS 인증서 사본 준비·TLS 기동·Render IP에서의 접속은 아직 실행 결과를 받아 확인해야 한다.

적용 순서: 인증서·HBA 준비 → 기존 프로젝트 YAML 교체·재배포 → NAS 로컬에서 TLS 활성화와 복원 revision 확인 → NAS 방화벽의 필요한 Render 송신 범위 허용 → 공유기 TCP 5433을 NAS `192.168.0.71:5433`으로 전달 → Render에서 TLS·복호화 검증 → 운영 연결 전환. NAS IP 고정과 DDNS 현재 공인 IP 일치, 인증서 갱신 시 사본 갱신 절차도 확인한다. 기존 80/443/5000/5001 규칙은 변경하지 않는다. 외부 DB 연결 URL은 NAS의 새 계정·비밀번호·DB명을 사용하며 기존 Render DB 비밀번호를 재사용하지 않는다.

## 인증서·접근 규칙 준비 실행 결과

사용자가 TLS 사본과 HBA 준비 완료를 보고했다. 출력 인증서는 CN `sbbioserver1.direct.quickconnect.to`, 발급자 Let's Encrypt YR2, 유효기간 2026-09-24 15:32:07 GMT부터 2026-12-23 15:32:06 GMT까지다. CN이 접속용 `sbbio1.myds.me`와 달라 SAN에 해당 도메인이 포함되는지 공개 인증서 정보만 추가 확인한다. CN 차이만으로 부적합하다고 단정하지 않는다. `check-staged-tls.sh`는 개인키를 읽거나 출력하지 않으며 DB·파일 설정을 변경하지 않는다. 아직 TLS Compose 적용·외부 포트 개방·Render 전환 전이다. 전환 후 인증서 갱신 시 별도 DB용 사본도 갱신해야 한다.

## NAS OpenSSL 종료코드 차이 발견 — 잘못 준비된 인증서는 적용 중단

실제 SAN 출력에는 `*.sbbioserver1.direct.quickconnect.to`와 `sbbioserver1.direct.quickconnect.to`만 있었고, `sbbio1.myds.me`는 없었다. 그런데 NAS의 `openssl x509 -checkhost`는 `does NOT match certificate`를 출력하면서도 종료코드 0을 반환했다. 준비 스크립트가 종료코드만 검사한 것이 잘못된 인증서 선택의 원인이었다. 로컬 OpenSSL은 동일한 불일치에서 종료코드 1을 반환해 기존 환경 테스트로 차이를 발견하지 못했다.

검사를 수정해 종료코드뿐 아니라 `Hostname sbbio1.myds.me does match certificate` 성공 문구까지 확인한다. NAS처럼 불일치에서도 0을 반환하는 OpenSSL 래퍼로 회귀 검증했고 잘못된 호스트 인증서가 거부됨을 확인했다. 기존 잘못 준비된 `tls` 파일은 서버에 적용하지 않는다. PostgreSQL TLS 기동과 포트 개방·Render 전환 전이므로 현재 운영 Render 연결은 변경되지 않았다.

다음은 DSM에서 `sbbio1.myds.me` 전용 인증서를 추가 발급하는 단계다. QuickConnect 인증서와 웹 서비스 기본 인증서는 유지한다. 올바른 인증서가 발급된 뒤 잘못 준비된 DB용 TLS 사본을 별도 보관하고 재준비하는 절차를 진행한다. 인증서·HBA·PostgreSQL 데이터 디렉터리를 한꺼번에 삭제하지 않는다.

## 올바른 DDNS 인증서 발급 후 재준비

사용자가 `sbbio1.myds.me` 인증서를 새로 만들었다고 보고했다. 아직 실제 SAN·발급 결과 출력은 받지 않았다. `prepare-tls.sh`를 재준비 가능하도록 보완했다. 올바른 도메인 확인은 NAS의 불일치 종료코드 0 특성까지 대응한다. 기존 HBA가 준비한 Render 규칙과 같을 때만 유지하며 다르면 중단한다. 같은 올바른 인증서가 준비돼 있으면 변경 없이 종료한다. 교체가 필요하면 NAS DB의 `SHOW ssl`이 `off`인 준비 단계에서만 기존 DB용 `tls` 폴더를 `tls-backup-날짜-PID`로 보관한 뒤 새 사본을 넣는다. 새 사본 이동 실패 시 기존 사본을 복구한다. 실행 중인 TLS 서버의 인증서를 이 절차로 교체하지 않는다.

검증: 올바른 인증서 최초 준비·반복 실행, 틀린 호스트 거부, NAS처럼 불일치 종료코드가 0인 경우 거부, 잘못 준비된 사본 별도 보관·교체, TLS 실행 중 교체 차단, 기존 HBA 충돌 차단, 개인키 미출력을 임시 테스트 인증서로 확인했다. 실제 NAS 재실행 결과를 받은 뒤에 TLS Compose 적용으로 진행한다.

## 새 DDNS 인증서 재준비 완료 확인

사용자 실제 출력에서 기존 잘못된 사본을 `tls-backup`으로 보관한 뒤 새 준비가 완료됐음을 확인했다. 새 인증서 CN과 SAN은 모두 `sbbio1.myds.me`, 발급자는 Let's Encrypt YR1, 유효기간은 2026-11-05 03:49:38 GMT ~ 2027-02-03 03:49:37 GMT다. 다음은 Container Manager의 기존 `sbdata` 프로젝트 YAML을 `compose.tls.yaml` 전체 구성으로 교체·재배포하는 단계다. 같은 `postgres-data`, `PGDATA`와 비밀번호 파일을 유지하며 새 DB를 초기화하거나 백업을 재복원하지 않는다.

기동 후 `check-nas-db.sh`를 root 일회성 작업으로 실행해 `ssl=on`, `port=5433`, `workspace` revision, `hba_errors=0`을 확인한다. 이 검사는 Unix socket을 통한 서버 설정 확인이므로 외부 TLS 연결·Render에서의 복호화 성공과 구분한다. NAS 방화벽과 공유기 DB 포트는 이 검사가 끝나기 전에 열지 않는다. 아직 실제 TLS Compose 재배포 결과는 받지 않았다.

## NAS TLS PostgreSQL 기동 확인

사용자가 TLS 구성 적용 후 실제 SQL 출력을 제공했다: `ssl=on`, `port=5433`, `workspace` revision 9, `pg_hba_file_rules` 오류 수 0. NAS DB는 TLS 설정으로 기동했고 복원 데이터가 유지됐다. 아직 Render의 외부 연결·인증서 신뢰·암호화 설정 복호화는 확인하지 않았다.

다음은 NAS 방화벽 상태 확인과 Render 송신 범위 허용, 공유기 TCP 5433 → NAS `192.168.0.71:5433` 전달이다. 기존 NAS 관리용 방화벽/포트 규칙은 유지한다. NAS 방화벽이 비활성화돼 있으면 관리자/LAN 허용 규칙 준비 없이 무작정 켜지 않는다. PostgreSQL HBA는 확인된 Render 범위만 TLS/SCRAM으로 허용한다.

`scripts/check-nas-db.mjs`는 실제 Render 실행 환경에서 NAS 접속을 시험하기 위한 읽기 전용 도구다. 현재 `DATABASE_URL`은 원본에 유지하고 별도 `NAS_DATABASE_URL`로 새 접속값을 제공한다. 현재 앱 암호화 키로 양쪽 설정의 복호화·revision·암호화 지문 일치를 확인한다. 대상 호스트/포트/계정/DB와 `sslmode=verify-full`을 검사하고 TLS 소켓의 인증 여부와 `pg_stat_ssl`을 확인한다. SQL은 SELECT만 실행하며 DB 생성·마이그레이션·쓰기·운영 연결 전환은 하지 않는다. 비밀번호·API 값·복호화 내용을 출력하지 않는다. 원본이 복원 시점보다 바뀌면 SOURCE_NAS_MISMATCH로 보고한다.

실제 사용 전 이 스크립트를 Render 배포 소스에 반영해야 한다. 아직 배포하거나 NAS 접속값을 등록하지 않았다. 사전검증 도구 결과가 READY여도 최종 전환까지 설정 수정을 멈춰야 하며, 준비된 cert 사본의 자동 갱신 절차도 운영 완료 전에 설정한다.

## NAS 방화벽·공유기 적용 보고와 Render 사전검증 준비

사용자는 NAS 방화벽의 두 Render CIDR 허용 규칙을 모두 거부 규칙 위에 추가하고, 공유기에 TCP 5433 → NAS `192.168.0.71:5433` 전달을 완료했다고 보고했다. 실제 Render에서의 접속은 아직 확인 전이다.

`create-nas-url.sh`는 기존 NAS 비밀번호 파일에서 비밀번호를 읽어 URI 인코딩한 뒤 `nas-database-url.txt`에 저장한다. 소유자만 읽도록 0600으로 생성하고 원래 비밀번호 파일 소유자에게 소유권을 맞춘다. URL·비밀번호는 작업 출력에 표시하지 않는다. 실제 NAS URL 파일·TLS 개인키 폴더·사본 백업은 Git에서 제외했다.

사전검증 절차: 검증 도구 소스 배포 → NAS에서 접속 주소 파일 생성 → 현재 Render Web Service에 `NAS_DATABASE_URL`만 추가 → Start Command를 임시로 `node scripts/check-nas-db.mjs; npm start`로 설정 → 런타임 로그의 `NAS_DB_CHECK` 결과 확인. 세미콜론을 사용해 검사가 실패하더라도 기존 DATABASE_URL로 웹서비스를 시작한다. 기존 DATABASE_URL·암호화 키·공용 비밀번호 해시는 유지한다. 이 절차는 배포 재시작을 수반하며 새 서비스 기동 여부를 확인해야 한다. 원격 DB 검증을 빌드 서버에서 실행하지 않는다. 빌드 서버 송신 주소는 런타임과 다를 수 있다.

READY이고 원본/대상 revision·지문·복호화 설정이 일치하는 경우에만 운영 전환한다. 최종 전환까지 공유 설정 수정을 멈춘다. 검증 후 Start Command는 npm start로 복구하고 NAS_DATABASE_URL은 정리한다. 노출됐던 기존 Render DB 비밀번호는 기존 DB를 유지하는 동안 교체하고 관련 연결값을 동기화해야 한다. 원본 DB를 삭제하는 작업은 별도 검증과 보관 정책 확인 후 진행한다.


## 실제 Render 런타임 사전검증 READY

사용자 로그에서 `NAS_DB_CHECK`가 `ok=true`, `code=READY`를 반환했다. TLS 인증서 검증이 성공했고 연결은 TLSv1.3이었다. 원본·NAS revision은 모두 9, 양쪽 암호화 지문은 `3625bd07115dc533243ed7ff3fc4f7a4`, `settingsMatch=true`로 현재 암호화 키를 통한 설정 복호화·일치까지 확인됐다. 이는 실제 Render 런타임에서의 외부 접속 검증 결과다.

이제 운영 전환을 진행할 수 있다. 전환 동안 조회·공유 설정 수정을 잠시 중단하고 기존 DATABASE_URL을 비밀 보관한 다음, Start Command를 먼저 `npm start`로 복원한다. 그 뒤 DATABASE_URL 값을 현재 검증된 NAS_DATABASE_URL의 실제 주소 값으로 바꾸고 기존 암호화 키·공용 비밀번호 해시는 유지해 재배포한다. Env 값에는 셸용 따옴표를 넣지 않는다. Start Command를 먼저 복구하는 이유는 전환 후 사전검증 도구가 원본까지 NAS로 바뀐 것을 SOURCE_ALREADY_POINTS_TO_NAS로 거부해 혼동을 줄 수 있기 때문이다.

전환 후 사이트에서 코드표의 테스트 수정·저장·원복과 다른 브라우저 자동 반영을 확인한다. 이어 NAS의 읽기 전용 확인 작업에서 revision이 기존 9보다 증가했는지 확인해 실제 NAS 쓰기를 검증한다. 아직 사용자로부터 운영 환경변수 변경·저장 검증 완료 보고는 받지 않았으므로 마이그레이션 완료로 기록하지 않는다. 성공 확인 후 NAS_DATABASE_URL 임시 변수 정리, 인증서 사본 자동 갱신, 별도 백업과 노출된 기존 Render DB 비밀번호 교체를 마무리한다. 기존 DB 삭제는 별도 보관·검증 결정 후 진행한다.


## 운영 NAS 실제 저장 확인 — revision 10

사용자가 사이트에서 수정한 뒤 NAS의 확인 SQL을 실행해 `workspace` revision 10, `ssl=on`, 포트 5433, HBA 오류 0을 보고했다. 초기 복원 revision 9에서 증가했으므로 운영 사이트의 실제 NAS 쓰기를 확인했다. 테스트로 수정한 값은 원복하도록 안내했다. 기존 Render DB는 현재 운영 쓰기 대상이 아니며 NAS에서 쓰기가 시작됐으므로 기존 DB로 단순 원복하면 이후 변경분이 빠질 수 있다.

운영 정리:

- Start Command는 `npm start`로 유지한다. 사전검증용 `NAS_DATABASE_URL`은 실제 DATABASE_URL과 혼동되지 않게 검증 후 삭제한다. 암호화 키와 공용 비밀번호 해시는 유지한다.
- 기존 `SB_DB_MIGRATION`, `DNS_TEST`, 일회성 TLS 준비 작업은 예약 실행하지 않는다. 특히 기존 DB에서 재복원하는 작업은 더 이상 실행하지 않는다.
- 노출된 기존 Render DB 비밀번호는 교체하고 보관한 원복용 연결값도 갱신한다. 기존 DB 삭제는 별도 보관 확인 후 진행한다.
- NAS IP `192.168.0.71`과 DDNS 주소가 유지되도록 현재 고정 IP/DHCP 예약 상태를 확인한다.

### 인증서 자동 반영 — 준비 완료, NAS 예약 등록 대기

`renew-tls.sh`를 DSM root 작업 `SB_DB_CERT_SYNC`로 등록하고 매일 03:00 실행한다. 최초 한 번 수동 실행해 결과를 확인한다. DSM 자체의 Let’s Encrypt 자동 갱신이 선행돼야 하며, 이 스크립트는 갱신된 인증서를 DB용 사본에 반영하는 역할이다.

도메인·만료일·키 일치를 검사하고 만료일이 가장 늦은 인증서를 선택한다. 변경이 없으면 파일과 DB를 바꾸지 않는다. 변경 시 이전 사본을 보관하고, 실행 중 컨테이너가 마운트한 tls 디렉터리 자체는 유지하면서 내부 파일을 교체한 뒤 `pg_reload_conf()`를 요청한다. DB 재시작이나 데이터 수정은 하지 않는다. 다시 읽기 요청이 실패하면 파일을 원복하고 오류 종료한다. 성공 출력은 요청 접수까지를 의미하며 실제 이후 연결 상태도 감시한다.

임시 인증서와 NAS의 종료코드 0 동작을 흉내 낸 OpenSSL 래퍼로 변경 없음·새 인증서 선택·개인키 불일치 거부·다른 호스트 거부·다시 읽기 요청 실패 시 파일 원복·잠금 정리를 확인했다. 실제 NAS 예약 실행과 향후 갱신 결과는 아직 검증 전이다. 실패 알림을 받으려면 DSM 알림 설정과 작업 실패 시 이메일 알림을 구성한다.

### 정기 DB 백업 — 준비 완료, NAS 예약 등록 대기

`backup-settings.sh`를 DSM root 작업 `SB_DB_BACKUP`으로 등록하고 매일 03:30 실행한다. NAS 로컬의 PostgreSQL 18 도구로 `public.sb_settings`만 custom 형식으로 백업하고, 아카이브 목록을 읽을 수 있을 때만 완성 파일로 저장한다. 파일 경로는 `backups/daily`, 권한은 생성 시 소유자만 읽게 제한한다. 실패 시 부분 파일만 정리하고 기존 백업·원본 DB는 유지한다. 기본 자동 삭제는 없다.

모의 Docker 실행기로 백업 성공·덤프 실패·목록 검사 실패 시 정리를 검증했다. 실제 NAS 백업 생성과 별도 빈 DB로의 복원 검사는 아직 필요하다. 논리 백업에는 암호화 키가 포함되지 않으므로 현재 Render의 암호화 키도 회사 비밀관리 수단에 별도 보관한다. NAS 안의 백업만으로 NAS 전체 장애를 복구할 수 없으므로 백업 폴더는 외부 저장소에도 복제한다.

## ERP 매핑 저장 알림 개선

사용자가 기존 전송 완료 안내를 임시 팝업으로 바꾸도록 요청했다. 브라우저의 전송 완료 시점이 아니라 실제 DB PUT 응답에서 해당 매핑 키가 저장됐고 추가 대기값이 없을 때만 중앙에 `저장되었습니다.`를 약 1.1초 표시한다. 저장 실패·충돌에는 성공 팝업을 표시하지 않는다. 저장 상태 배지는 계속 유지한다. 브라우저의 지연 응답·실패 후 재시도·충돌·변경 없는 저장·브라우저 저장 모드를 확인했다. NAS DB의 연결/수집 로직은 변경하지 않는다.

## 2026-11-06 공유 설정 시작 실패 신고 — 원인 조사 중

운영 전환·NAS revision 10 쓰기 성공 이후 사용자가 ‘공유 설정을 불러오지 못했습니다’ 시작 화면을 보고했다. 이 화면만으로 DB 접속·TLS·인증정보·암호화 키·클라이언트 초기화 중 어느 단계가 실패했는지는 확정할 수 없다. 개발 환경의 현재 허용 목록에는 운영 onrender 주소와 NAS 접속이 없어 실제 운영 HTTP/DB 상태를 직접 확인하지 못했다. NAS의 기존 읽기 전용 확인 작업 최신 결과와 재부팅·IP·환경변수 변경 여부를 요청했다.

진단 개선: 설정 API 실패를 DNS·시간초과·접속거부·네트워크·인증·IP 접근 거부·연결수·TLS·복호화로 분류한다. Render 로그에는 SETTINGS_DB_ERROR 이벤트와 안전한 오류코드, 대상 분류(nas/render/other/missing/invalid), 숫자 포트만 기록하며 접속 URL·비밀번호·API 설정은 출력하지 않는다. HBA 거부 시 실제 IP로 검증된 거부 주소만 추가로 기록한다. 초기 화면에도 오류 코드와 설명을 표시하고 브라우저 요청 시간초과·네트워크·잘못된 JSON 응답을 별도로 구분한다. 잘못된 암호화 키는 원본을 덮어쓰지 않고 SETTINGS_DECRYPTION_FAILED로 거부한다.

실제 장애 원인은 아직 미확정이다. 진단 정보 개선을 연결 장애 복구로 간주하지 않는다. 이미 NAS에 쓰기가 발생했으므로 기존 Render DB로 단순 전환하거나 초기 백업을 재복원하지 않는다. NAS·공유기·PostgreSQL 상태와 Render의 새 오류코드를 대조해 다음 조치를 정한다. 브라우저 모의 DB 장애에서 비밀정보 비노출과 다시 연결 복구·쓰기 없음은 확인했다.
