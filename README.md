# YES / NO

YES / NO는 최대 15명이 같은 방에 접속해 각자의 상태를 `YES` 또는 `NO`로 공유하는 실시간 웹 앱입니다. 4자리 숫자 방 코드만으로 참여할 수 있으며, 채팅·음성 대화·이름 변경·연결 상태 표시·관리자 제어 기능을 제공합니다.

- 웹 앱: <https://whgktjs2.github.io/yes-no/>
- API: <https://yes-no-together-api.yp21h-yesno-2026.workers.dev>
- 관리자 화면: <https://whgktjs2.github.io/yes-no/#admin>

![YES / NO 방 화면](docs/room-desktop.png)

## 현재 구현된 기능

### 방과 상태 공유

- 방 생성 시 4자리 숫자 코드가 발급됩니다.
- 방 코드 또는 초대 링크로 참여할 수 있습니다.
- 한 방에 최대 15명까지 접속할 수 있습니다.
- 상대방은 왼쪽, 나는 오른쪽에 표시됩니다.
- `YES`는 초록색, `NO`는 빨간색으로 표시됩니다.
- 사용자가 상태를 바꾸면 해당 사용자가 상대방 목록의 위로 이동합니다.
- 연결이 10초 이상 끊긴 사용자는 목록 아래로 한 번 이동합니다.
- 연결이 끊긴 상태가 10분 이상 지속되면 방에서 자동 제거됩니다.
- 방에 아무도 없는 상태가 20분 동안 지속되면 방이 자동 삭제됩니다.
- 방 생성자가 나가도 다른 참여자가 남아 있으면 방은 유지됩니다.

### 이름과 참여자 표시

- 기본 이름은 `나`, `상대방`입니다.
- 사용자가 자신의 이름을 최대 16자까지 변경할 수 있습니다.
- 이름은 방 안에서 중복될 수 없습니다.
- 내부 참여 순번은 사용자 화면에 표시하지 않습니다.
- 이름 영역이나 연필 버튼을 눌러 이름을 변경할 수 있습니다.

### 채팅

- 방 안의 모든 참여자가 실시간으로 채팅할 수 있습니다.
- 메시지는 최대 200자이며 최근 50개만 유지됩니다.
- 같은 사람이 연속으로 보낸 메시지는 이름을 한 번만 표시합니다.
- 새 메시지가 오면 최신 메시지 위치로 자동 이동합니다.
- 사용자는 자신이 보낸 메시지만 삭제할 수 있습니다.
- 채팅창 밖을 누르면 채팅창이 닫힙니다.
- 관리자는 전체 채팅을 잠그거나 다시 열 수 있습니다.

### 음성 대화

- Cloudflare RealtimeKit을 이용한 음성 전용 대화를 지원합니다.
- 최대 15명이 동시에 음성에 참여할 수 있습니다.
- 음성 참여 직후 마이크는 꺼진 상태로 시작합니다.
- 마이크 켜기·끄기, 음성 나가기, 자동 재연결을 지원합니다.
- 자동 재연결을 3회 실패하면 `음성 다시 연결` 버튼을 표시합니다.
- 여러 사람이 동시에 말하면 각 사용자 이름 옆에 마이크 아이콘이 표시됩니다.
- `마이크 꺼짐`, `마이크 켜짐`, `말하는 중`, `재연결 중` 상태를 구분합니다.
- 각 상대방의 음량을 내 기기에서만 0~100으로 조절할 수 있습니다.
- 특정 상대방의 소리를 내 기기에서만 음소거할 수 있습니다.
- 개인 음량과 음소거 설정은 다른 사용자에게 영향을 주지 않습니다.
- 유선·Bluetooth 이어폰의 마이크와 스피커를 브라우저가 지원하는 범위에서 사용할 수 있습니다.
- 관리자가 음성을 끄면 진행 중인 음성 연결도 즉시 종료됩니다.

음성 사용량은 `참여자 수 × 참여 시간`으로 계산됩니다. 예를 들어 3명이 10분간 참여하면 30 참여자-분입니다.

- 기본 중지 기준: 월 7,500 참여자-분
- 관리자가 초과 사용을 승인한 달의 최대 기준: 월 15,000 참여자-분
- 월 사용량은 한국 시간 기준으로 새 달에 초기화됩니다.

Cloudflare의 무료 제공량과 초과 요금은 변경될 수 있으므로 실제 운영 전 [Cloudflare Realtime 가격 안내](https://developers.cloudflare.com/realtime/)를 확인하세요.

### 알림과 설치형 웹 앱

- PWA로 설치할 수 있습니다.
- Web Push 설정이 완료된 경우 상대방의 상태 변경 알림을 받을 수 있습니다.
- iPhone과 iPad에서는 홈 화면에 웹 앱을 추가한 뒤 알림 권한을 허용해야 푸시 알림을 사용할 수 있습니다.
- 브라우저 정책이나 기기 설정에 따라 알림과 진동 동작이 달라질 수 있습니다.

## 관리자 기능

배포된 사이트 주소 뒤에 `#admin`을 붙여 관리자 화면을 엽니다.

```text
https://whgktjs2.github.io/yes-no/#admin
```

관리자 화면에서는 다음 작업을 할 수 있습니다.

- 전체 음성 기능 켜기·끄기
- 진행 중인 음성 연결 즉시 종료
- 월 음성 사용량 확인
- 7,500분 초과 후 해당 월에 한해 15,000분까지 사용 승인 또는 취소
- 전체 채팅 잠금·해제

관리자 암호는 `VOICE_ADMIN_PASSWORD` Worker Secret으로 저장하며 최소 16자를 사용해야 합니다. 저장소, 프런트엔드 코드, `wrangler.jsonc`에 암호를 넣으면 안 됩니다.

## 동작 구조

```text
브라우저(React + Vite)
  ├─ WebSocket ─ Cloudflare Worker + Durable Objects
  │                 ├─ 방, 참여자, YES/NO, 채팅 상태
  │                 └─ 음성 사용 허용 여부와 사용량
  ├─ RealtimeKit ─ 음성 송수신
  └─ Web Push ─ 상태 변경 알림
```

- 프런트엔드: React 19, TypeScript, Vite
- 실시간 API: Cloudflare Workers, Durable Objects, WebSocket
- 음성: Cloudflare RealtimeKit
- 웹 호스팅: GitHub Pages
- 테스트: Vitest, Playwright

## 로컬 실행

### 1. 요구 사항

- Node.js 22.12 이상
- npm
- Cloudflare 계정과 Wrangler 로그인

### 2. 설치

```powershell
cd C:\Users\yp21h\Desktop\asd\yesno
npm ci
```

### 3. 로컬 환경 변수

프런트엔드 환경 파일을 만듭니다.

```powershell
Copy-Item .env.example .env.local
```

기본값은 다음과 같습니다.

```dotenv
VITE_API_URL=http://127.0.0.1:8787
VITE_BASE_PATH=/
```

Worker 비밀 설정이 필요한 경우 예제 파일을 복사합니다.

```powershell
Copy-Item worker/.dev.vars.example worker/.dev.vars
```

`worker/.dev.vars`에는 필요한 항목만 입력합니다. 이 파일은 Git에 올리지 않습니다.

```dotenv
TURNSTILE_SECRET_KEY=
RTK_ACCOUNT_ID=
RTK_APP_ID=
RTK_API_TOKEN=
RTK_VOICE_PRESET=yes_no_voice
VOICE_ADMIN_PASSWORD=
VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=mailto:you@example.com
```

음성, Turnstile, 푸시 알림을 설정하지 않아도 기본 방·상태·채팅 기능은 로컬에서 확인할 수 있습니다.

### 4. 실행

```powershell
npm run dev
```

- 프런트엔드: <http://127.0.0.1:5173>
- Worker API: <http://127.0.0.1:8787>

## 환경 변수와 Secret

### 공개해도 되는 값

다음 값은 공개 설정이므로 `worker/wrangler.jsonc` 또는 GitHub Actions Variables에 둘 수 있습니다.

- `ALLOWED_ORIGINS`: API 접속을 허용할 웹 출처. 운영 환경은 `https://whgktjs2.github.io`만 허용합니다.
- `TURNSTILE_SITE_KEY`: 브라우저에서 사용하는 공개 Turnstile 사이트 키입니다.
- `VOICE_MONTHLY_LIMIT_MINUTES`: 기본 음성 중지 기준. 현재 `7500`입니다.
- `VOICE_MONTHLY_EXTENDED_LIMIT_MINUTES`: 관리자 승인 후 최대 기준. 현재 `15000`입니다.
- `VITE_API_URL`: 배포된 Worker 주소입니다.
- `VITE_BASE_PATH`: GitHub Pages 저장소 경로이며 현재 `/yes-no/`입니다.

### 절대 공개하면 안 되는 값

다음 값은 Cloudflare Worker Secret으로만 저장합니다.

- `TURNSTILE_SECRET_KEY`
- `RTK_ACCOUNT_ID`
- `RTK_APP_ID`
- `RTK_API_TOKEN`
- `RTK_VOICE_PRESET`
- `VOICE_ADMIN_PASSWORD`
- `VAPID_PRIVATE_KEY`
- `VAPID_SUBJECT`
- `VAPID_PUBLIC_KEY`

예시:

```powershell
npx wrangler secret put TURNSTILE_SECRET_KEY --config worker/wrangler.jsonc
npx wrangler secret put RTK_ACCOUNT_ID --config worker/wrangler.jsonc
npx wrangler secret put RTK_APP_ID --config worker/wrangler.jsonc
npx wrangler secret put RTK_API_TOKEN --config worker/wrangler.jsonc
npx wrangler secret put RTK_VOICE_PRESET --config worker/wrangler.jsonc
npx wrangler secret put VOICE_ADMIN_PASSWORD --config worker/wrangler.jsonc
```

명령을 실행하면 값을 화면에 붙여 넣는 입력 단계가 나타납니다. Secret 값을 명령문 뒤에 직접 적지 마세요.

GitHub Actions에서 Worker를 배포할 때 사용하는 아래 값은 GitHub 저장소의 `Settings → Secrets and variables → Actions → Secrets`에 저장합니다.

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`

## Turnstile 설정

Turnstile은 방 생성과 참여 요청에서 자동화된 남용을 줄이기 위해 사용합니다.

1. Cloudflare Turnstile 위젯의 허용 호스트에 `whgktjs2.github.io`를 등록합니다.
2. 공개 Site key를 `TURNSTILE_SITE_KEY`에 설정합니다.
3. 비밀 Secret key를 `TURNSTILE_SECRET_KEY` Worker Secret으로 저장합니다.
4. Worker와 웹을 다시 배포합니다.

Site key와 Secret key가 모두 설정된 경우에만 서버 검증이 활성화됩니다. Secret key를 GitHub 코드, 프런트엔드 변수 또는 `wrangler.jsonc`에 넣으면 안 됩니다.

## RealtimeKit 음성 설정

1. Cloudflare RealtimeKit 앱을 만듭니다.
2. `Voice (WebRTC)` 유형의 프리셋을 만들고 이름을 `yes_no_voice`로 설정합니다.
3. RealtimeKit API 권한을 가진 토큰을 발급합니다.
4. `RTK_ACCOUNT_ID`, `RTK_APP_ID`, `RTK_API_TOKEN`, `RTK_VOICE_PRESET`을 Worker Secret으로 저장합니다.
5. `VOICE_ADMIN_PASSWORD`도 Worker Secret으로 저장합니다.
6. Worker를 배포한 뒤 관리자 화면에서 음성을 켭니다.

음성 기능은 기본적으로 관리자가 켜야 사용할 수 있습니다. RealtimeKit 설정이 하나라도 빠지면 기본 YES/NO 방은 작동하지만 음성 연결은 준비되지 않은 상태로 표시됩니다.

## 배포

### Worker API 배포

```powershell
npm run check
npm test
npm run deploy:api
```

배포 후 `/health`가 아래처럼 응답하는지 확인합니다.

```json
{"ok":true}
```

### GitHub Pages 배포

`main` 브랜치에 Push하면 `.github/workflows/pages.yml`이 자동으로 테스트와 빌드를 실행한 뒤 GitHub Pages에 배포합니다.

GitHub 저장소의 Actions Variables에는 다음 값을 설정합니다.

- `VITE_API_URL`: `https://yes-no-together-api.yp21h-yesno-2026.workers.dev`
- `VITE_BASE_PATH`: `/yes-no/`
- `ALLOWED_ORIGINS`: `https://whgktjs2.github.io`
- `TURNSTILE_SITE_KEY`: Cloudflare에서 발급한 공개 Site key

GitHub Pages의 Source는 `GitHub Actions`로 설정합니다.

### Worker 자동 배포

`.github/workflows/worker.yml`은 GitHub Actions 화면에서 수동으로 실행할 수 있습니다. 실행 전 GitHub Actions Secrets에 Cloudflare 배포 토큰과 Account ID가 있어야 합니다.

## 테스트와 점검

```powershell
npm run check
npm test
npm run test:e2e
npm run security:check
npm run build
```

- `check`: TypeScript 타입 검사
- `test`: 방, 참여자, 채팅, 정렬, 음성 사용량 등의 단위 테스트
- `test:e2e`: 실제 브라우저 흐름 테스트
- `security:check`: 저장소의 비밀 값 노출 검사
- `build`: 운영용 프런트엔드 빌드

## 보안과 데이터 처리

- 운영 API는 허용된 GitHub Pages 출처만 CORS로 허용합니다.
- `/health`를 제외한 API 요청은 허용된 `Origin`이 필요합니다.
- 방 생성과 참여에는 Turnstile 검증을 적용할 수 있습니다.
- 관리자 암호는 서버에서만 비교하며 프런트엔드에 전달하지 않습니다.
- API 설정 응답에는 공개 키와 Site key처럼 브라우저에 필요한 공개 정보만 포함합니다.
- 방, 참여자, 채팅은 Durable Object에 저장되며 빈 방은 20분 후 삭제됩니다.
- 메시지는 최근 50개만 유지됩니다.
- 비밀 키는 Worker Secret 또는 GitHub Actions Secret으로만 관리합니다.

## 주요 폴더

```text
src/
  main.tsx          방, 상태, 채팅 UI
  connection.ts     WebSocket 연결과 재연결
  voice.tsx         RealtimeKit 음성과 개인별 음량
  admin.tsx         관리자 화면
  peer-order.ts     상대방 표시 순서
worker/
  index.ts          Worker 라우팅과 Durable Objects
  state.ts          방 상태 로직
  voice-usage.ts    월 음성 사용량 로직
shared/
  protocol.ts       프런트엔드와 Worker 공용 메시지 형식
public/             PWA manifest와 Service Worker
tests/              단위 테스트
e2e/                브라우저 테스트
docs/               화면 이미지와 문서
```

## 현재 제한 사항

- 4자리 방 코드는 경우의 수가 제한되어 있어 공개 서비스 규모가 커지면 추가 보호가 필요합니다.
- 방 기록과 채팅 기록을 장기간 보관하지 않습니다.
- 음성 품질과 이어폰 전환은 브라우저, 운영체제, 네트워크 상태의 영향을 받습니다.
- 푸시 알림은 브라우저 권한과 운영체제 정책에 따라 동작하지 않을 수 있습니다.
- 음성 사용량이 무료 제공량을 넘으면 Cloudflare에서 사용량 기반 요금이 발생할 수 있습니다.
