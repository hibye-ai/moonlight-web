# 로그인 보안

## 인증 앱 등록과 복구

2단계 인증은 HTTPS에서 비밀번호로 로그인한 개인 계정에 직접 설정합니다. 기존 계정은 사용자가 등록을 마칠 때까지 현재 로그인 방식을 유지합니다.

1. 사이드바의 **설정 → 2단계 인증**을 열고 현재 비밀번호를 입력합니다.
2. 인증 앱으로 QR 코드를 스캔하거나 직접 입력할 키를 등록합니다. 서버가 QR을 생성하며 외부 QR 서비스로 키를 보내지 않습니다.
3. 한 번만 표시되는 복구 코드 8개를 안전한 장소에 따로 보관합니다. 등록을 시작한 창에서 저장 확인란을 선택하고 5분 안에 인증 앱의 6자리 코드를 입력합니다.
4. 등록이 완료되면 계정의 모든 세션이 취소됩니다. 방금 사용한 코드는 재사용할 수 없습니다. 앱에 다음 코드가 표시되면 다시 로그인하세요. 정상 시계 기준으로 코드는 30초마다 바뀝니다.

기기를 잃어버렸다면 비밀번호와 미사용 복구 코드 한 개로 로그인합니다. 2단계 인증을 해제하려면 설정에서 현재 비밀번호와 다른 미사용 코드 한 개가 더 필요합니다. 이미 로그인한 기기가 있다면 해제에만 한 개를 사용합니다. 새 기기를 등록하면 새 코드 목록을 보관하세요. 등록과 해제는 다른 기기의 스트림도 종료시킬 수 있습니다.

## 운영 설정

- [HTTPS 설정 예시](https-login-policy.staged.example.json)는 초기 관리자 생성이 끝난 서버용입니다. 기존 설정에 필요한 항목만 반영하세요. 예시에는 실제 인증서나 프록시 주소가 없습니다. 인증서를 지정하거나 TLS를 종료하는 프록시를 먼저 구성합니다.
- 프록시는 외부에서 들어온 `Forwarded`와 `X-Forwarded-Proto`를 제거한 뒤 실제 연결 방식으로 다시 설정해야 합니다. 서버에 직접 접속하는 프록시 IP만 `trusted_forwarded_proto_ips`에 추가합니다. 루프백은 기본적으로 신뢰합니다. 프록시 뒤의 내부 포트에 외부 사용자가 직접 접속할 수 없도록 제한합니다.
- `session_cookie_secure`를 `true`로, `allow_insecure_http_login`을 `false`로 유지합니다. 세션 쿠키에는 HTTPS에서 `Secure`, `HttpOnly`, `SameSite=Strict`가 적용됩니다. 위 설정과 신뢰할 수 있는 HTTPS 연결이 모두 확인되면 해당 호스트에 180일간 HSTS가 적용됩니다. HTTPS를 계속 제공할 수 있는지 먼저 확인하세요.
- 서버가 보내는 콘텐츠 보안 정책은 같은 출처의 스크립트와 연결, 영상 처리용 워커와 WebAssembly를 허용하며 외부 프레임 삽입을 차단합니다. 서버와 정적 파일을 함께 갱신하고 `theme-init.js`도 배포 목록에 포함하세요.
- 첫 관리자 생성은 신뢰할 수 있는 환경에서 완료하고 `first_login_create_admin`과 `first_login_assign_global_hosts`를 끕니다. 이미 계정을 생성한 저장소는 마지막 계정을 삭제해도 초기 등록을 다시 열지 않습니다. 기본 계정과 헤더 로그인은 2단계 인증 계정에 사용할 수 없습니다.
- `session_idle_timeout_seconds`는 기본 `1800`초입니다. 인증된 요청이 있을 때마다 갱신되며 스트리밍 중에는 5초마다 권한을 확인합니다. 정적 파일 조회는 갱신에 포함되지 않습니다. `0`으로 설정하면 유휴 제한만 꺼집니다. `session_cookie_expiration`에 지정한 최대 유효시간은 계속 적용됩니다.

## 백업과 이전

실제 전환 전에 최신 계정 데이터와 설정을 일관된 시점에 백업하고 암호화해 보관하세요. 서버의 `data.json`과 `.bak`에는 비밀번호 해시와 페어링 키, 등록한 경우 인증 앱의 비밀키와 남은 복구 코드의 해시가 들어 있습니다. 서버에서 읽을 수 있는 인증 앱 비밀키는 별도로 암호화되지 않습니다. 서비스 계정만 데이터 디렉터리에 접근하도록 제한하고 Unix에서는 파일 권한을 `0600`으로 유지하세요. 기본 파일이 사라지고 백업만 남았다면 서버가 초기 등록을 열지 않고 중단됩니다.

관리자 화면에서 내려받는 백업에는 인증 앱 정보 자리에 `LocalOnly`가 기록됩니다. 다른 민감한 정보는 포함되므로 다운로드 파일도 보호하세요. 복원 시 같은 사용자 ID와 이름의 현재 인증 상태와 사용 이력을 유지합니다. 인증이 설정된 계정이 빠졌거나 이름이 달라졌거나 필요한 로컬 인증 정보가 없으면 복원을 거부합니다. 다른 서버로 이전할 때는 최신 비공개 계정 파일이 필요합니다. 과거 서버 파일을 그대로 되돌리면 사용한 복구 코드가 다시 활성화될 수 있습니다.

인증 앱이 등록된 계정이 하나라도 있으면 계정 파일 형식은 `4`입니다. 나머지는 기존 형식 `3`을 사용합니다. 형식 `4`를 지원하지 않는 서버로 되돌리거나 파일의 형식 번호를 손으로 바꾸지 마세요. 계정 파일 형식과 웹 버전은 별개입니다.

## Sign-in security

Create the first administrator privately and disable first-login provisioning. Configure direct TLS or a trusted TLS proxy before using the [strict sample settings](https-login-policy.staged.example.json). Restrict backend access to that proxy and replace both forwarding headers at the edge. Trust only the exact peer addresses. Strict HTTPS responses set host-only HSTS for 180 days.

In **Settings → Two-step verification**, enter your password, scan the QR code and save all eight single-use recovery codes. Confirm within five minutes. Enabling or disabling verification signs you out on every device. Wait for the next six-digit code before signing in. If your phone is lost, save one recovery code for sign-in and a second for turning verification off.

Authenticated requests, including active stream checks, refresh the 30-minute idle timer. Set `session_idle_timeout_seconds` to `0` to disable idle expiry. The absolute session lifetime still applies.

Upgrade the server and its static client together. Keep encrypted copies of the current private account files. Authenticator secrets are readable by the server. Admin downloads contain sensitive account and pairing data but replace authenticators with `LocalOnly`. A restore preserves matching local factors and their usage history. Use current private data for a server move. Restoring an old private file can revive used recovery codes. Older servers cannot read format `4` used by enrolled accounts.

## 검증

프로젝트의 Rust 도구 모음과 Node.js 의존성을 준비한 뒤 격리된 작업 폴더에서 실행합니다. 마지막 검사는 `playwright-core`와 Chromium을 사용합니다. 별도 브라우저 경로는 `CHROMIUM`으로 지정할 수 있습니다.

```sh
cargo test --locked -p common -p web-server -- --test-threads=2
npm run build-light
node tests/login-security.cjs
```
