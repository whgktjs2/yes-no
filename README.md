# YES / NO

## 모든 방의 음성 대화 켜기·끄기

관리자 암호로 모든 방의 음성을 한꺼번에 켜거나 끌 수 있습니다. 새로 배포하면 처음에는 **꺼짐** 상태입니다. 관리자가 끄면 새 음성 참여를 막고, 진행 중인 RealtimeKit 회의를 종료합니다. YES/NO 상태 기능에는 영향을 주지 않습니다.

1. 이 변경을 배포할 때 먼저 프로젝트 폴더에서 `npm run deploy:api`를 실행합니다.
2. 같은 폴더의 PowerShell에서 아래 명령을 실행하고, 물어보는 입력창에 **16자 이상의 강한 관리자 암호**를 붙여 넣습니다. 암호를 명령줄, GitHub 저장소, 이 대화에 적지 마세요.

   ```powershell
   npx wrangler secret put VOICE_ADMIN_PASSWORD --config worker/wrangler.jsonc
   ```

3. GitHub Desktop에서 변경 파일을 모두 선택해 커밋하고 **Push origin**을 누릅니다. GitHub Pages 배포가 완료되면 `https://whgktjs2.github.io/yes-no/#admin`으로 이동합니다.
4. 관리자 암호로 들어가 **모든 방의 음성 켜기** 또는 **모든 방의 음성 끄기**를 누릅니다. 끄기에서 일부 회의 종료가 실패하면 화면에 오류가 표시되고 서버가 자동으로 재시도합니다. 이때 음성 참여는 계속 차단됩니다.

관리자 암호는 Worker의 비밀 변수에만 저장합니다. 관리 화면은 암호를 브라우저에 저장하지 않습니다. 암호를 바꾸려면 위 `secret put` 명령을 다시 실행하면 됩니다.

처음 배포한다면 [한 단계씩 따라 하는 한국어 설명서](처음부터_배포하기_설명서.md)부터 읽으세요.

아이패드와 노트북에서 한 방에 최대 15명이 YES 또는 NO를 서로 전달하는 웹 앱입니다. 오른쪽은 **나**, 왼쪽은 **상대방**입니다. 3명이 참여하면 왼쪽을 위아래로 나누고, 4명 이상이면 왼쪽 목록을 스크롤해 모든 상대의 상태를 볼 수 있습니다. 각자 오른쪽 위 연필 버튼으로 자신의 이름을 바꿀 수 있습니다. 이름을 바꾸면 화면과 채팅에 번호 없이 변경한 이름만 표시됩니다.

프런트엔드는 **React + TypeScript + Vite**, 실시간 서버는 **Cloudflare Workers + Durable Objects**로 구현했습니다. 웹 화면은 GitHub Pages에 게시할 수 있습니다. 배포 후에는 각 기기에서 인터넷 주소만 열면 되며, 노트북에서 서버를 실행할 필요가 없습니다.

![3명이 참여한 상태 화면](docs/room-desktop.png)

[시작 화면](docs/lobby-desktop.png) · [아이패드 세로 화면](docs/room-ipad-portrait.png)

## 구현한 기능

- 초대 링크·숫자 4자리 방 코드로 참여, 모바일 코드 입력창은 숫자 키패드를 요청, 서버에서 최대 15명으로 제한
- 선택해서 참여하는 음성 대화. 같은 방의 15명이 동시에 듣고 말할 수 있으며 처음에는 마이크가 꺼져 있음. 마이크 켜짐 상태와 실제 발언 중 표시를 구분하고 여러 명이 동시에 말하면 각 이름 옆에 마이크 아이콘을 표시
- 음성 사용량을 앱 전체 기준 월 7,500 참가자·분(기본 제공량의 75%)까지 허용하고 한도에 도달하면 모든 방의 음성을 자동 종료. 관리자 화면에서 현재 사용량 확인 가능
- 음성 연결이 예기치 않게 끊기면 최대 3회 자동 재연결하고, 모두 실패한 경우에만 `음성 다시 연결` 버튼 표시
- 선택 사항인 이름 변경: 오른쪽 위 연필 또는 내 이름을 눌러 수정. 기본 표시는 `#번호 나` / `#번호 상대방`, 변경 후에는 `#번호 이름`만 표시. 번호는 현재 방에 남은 사람의 입장 순서로 다시 매겨짐. 이름은 16자 이내이며 같은 방에서 중복할 수 없음
- 초록색 YES / 빨간색 NO, 상태 영역 중앙에는 참가자 이름과 작은 YES/NO 표시, 모든 기기에서 오른쪽 내 상태 / 왼쪽 상대방 상태 유지
- 참여자별 독립 상태, WebSocket 실시간 전달, 변경 시 화면 알림
- 방 구성원 실시간 텍스트 채팅. 메시지는 200자 이내이며 최근 50개를 방에 보관하고, 방이 자동 삭제되면 채팅도 함께 삭제
- 새로고침·네트워크 복구 후 10분 안에는 같은 자리로 재접속, 마지막 선택 복원
- 다른 탭에서 같은 방을 열면 기존 탭에 안내하고 새 탭으로 연결 이동
- 참여자별 연결 끊김 표시, 연결이 끊긴 상태에서는 선택 전송 차단
- 왼쪽 상대방 목록에서 YES/NO가 바뀐 사람은 맨 위로, 연결 끊김이 10초 이어진 사람은 맨 아래로 한 번 이동. 재연결만으로는 맨 위로 이동하지 않음
- 방 생성자가 나가도 다른 참가자가 있으면 방 유지. 나가기 시 즉시 자리 비우기, 연결 끊김이 10분 지속되면 자동 퇴장, 접속자가 한 명도 없는 상태가 20분 지속되면 방 자동 삭제
- PWA 홈 화면 아이콘, 서비스 워커, 권한 기반 Web Push 발송
- GitHub Pages·Cloudflare 배포 워크플로, 자동 검사 및 브라우저 테스트

## 먼저 알아둘 점

코드와 로컬 검증까지 준비된 프로젝트입니다. 실제 인터넷 송수신에는 **Cloudflare 서버 배포와 GitHub Pages 설정**이 필요합니다. GitHub에 파일만 올리는 것으로 실시간 서버가 실행되지는 않습니다.

시스템 알림은 VAPID 키를 설정한 배포 환경에서 사용할 수 있습니다. 화면 안 알림은 키 없이 작동합니다. iPadOS 16.4 이상에서는 Safari의 **공유 → 홈 화면에 추가** 후 홈 화면의 앱에서 알림을 허용해야 백그라운드 푸시를 사용할 수 있습니다. 알림 권한·집중 모드·기기 네트워크에 따라 도착 여부와 시점이 달라집니다. 실제 아이패드의 시스템 알림 수신은 배포 후 확인해야 합니다.

## 개발 환경 실행

Node.js 22.12 이상을 사용합니다. 자동 검증은 Node.js 24 기준입니다.

```sh
npm ci
npm run dev
```

브라우저에서 `http://127.0.0.1:5173`을 엽니다. 개발 명령은 화면과 Cloudflare 서버 에뮬레이터를 함께 실행합니다. 외부 계정 없이 개발·테스트할 수 있습니다. 이 로컬 서버는 개발 도구이며, 실제 사용은 아래의 인터넷 배포 방식입니다.

다른 참여자를 시험하려면 시크릿 창이나 다른 브라우저 프로필을 사용하세요. 같은 브라우저 프로필의 다른 탭은 동일한 참여자로 인식합니다.

## GitHub와 Cloudflare에 배포

### 1. 코드를 GitHub 저장소에 올리기

이 폴더의 소스 코드와 `package-lock.json`을 저장소에 올립니다. `.gitignore`가 제외하는 `node_modules`, `.wrangler`, `.env`, `.dev.vars`는 올리지 않습니다. 기본 브랜치는 `main`을 기준으로 설정했습니다.

### 2. 실시간 서버 배포

Cloudflare 계정을 준비한 다음 로그인합니다.

```sh
npx wrangler login
```

`worker/wrangler.jsonc`의 `ALLOWED_ORIGINS`를 웹 화면이 게시될 **출처(origin)**로 바꿉니다. 경로와 마지막 `/`를 포함하지 않습니다. 예를 들어 Pages 주소가 `https://myname.github.io/yes-no/`이면 아래처럼 설정합니다.

```json
"vars": {
  "ALLOWED_ORIGINS": "https://myname.github.io"
}
```

운영 값에는 GitHub Pages 출처 하나만 넣습니다. `localhost`, `127.0.0.1`, 쉼표로 구분한 추가 주소는 넣지 않습니다. 로컬 개발 주소는 `npm run dev:api` 명령이 실행될 때만 별도로 주입됩니다.

### Turnstile 보안 확인 설정

Cloudflare 대시보드에서 **Turnstile → Add widget**으로 위젯을 만들고, 허용 호스트 이름에 `myname.github.io`를 등록합니다. 공개 가능한 **Site key**는 `worker/wrangler.jsonc`의 `TURNSTILE_SITE_KEY`에 넣고, 절대 공개하면 안 되는 **Secret key**는 프로젝트 폴더의 PowerShell에서 다음 명령으로 Worker 암호 저장소에 넣습니다.

```powershell
npx wrangler secret put TURNSTILE_SECRET_KEY --config worker/wrangler.jsonc
```

두 키가 모두 설정된 경우에만 Turnstile이 켜집니다. 방 생성과 새 참여자 입장은 Worker의 Siteverify 검증을 통과해야 합니다. Secret key는 `.env`, `wrangler.jsonc`, GitHub 코드, 채팅에 붙여 넣지 않습니다.

개발 주소도 계속 허용하려면 쉼표로 추가합니다. 배포한 뒤 표시되는 `https://yes-no-together-api.<계정>.workers.dev` 주소를 기록합니다.

```sh
npm run deploy:api
```

이 설정은 SQLite 기반 Durable Object를 생성합니다. 사용 가능 한도와 비용은 계정의 Cloudflare 요금제를 따릅니다. 배포 스크립트가 별도로 유료 플랜을 신청하지는 않습니다.

### 음성 대화 설정

음성은 Cloudflare RealtimeKit을 사용합니다. **기존 Worker 배포만으로는 음성이 켜지지 않습니다.** Cloudflare 대시보드의 RealtimeKit에서 앱을 만들고, 참여자 프리셋의 Meeting Type을 **Voice**로 설정하세요. 방장 승인이나 대기실은 사용하지 않습니다. 기존 4자리 코드로 YES/NO 방에 들어온 사람만 음성 참여 버튼을 누를 수 있습니다.

Cloudflare 프로필에서 Realtime 권한이 있는 API 토큰을 별도로 만듭니다. 값은 GitHub 저장소나 `worker/wrangler.jsonc`에 넣지 마세요. 프로젝트 폴더의 PowerShell에서 다음 명령을 **각각** 실행하고, 표시되는 입력창에 해당 값을 붙여 넣습니다.

```powershell
npx wrangler secret put RTK_ACCOUNT_ID --config worker/wrangler.jsonc
npx wrangler secret put RTK_APP_ID --config worker/wrangler.jsonc
npx wrangler secret put RTK_VOICE_PRESET --config worker/wrangler.jsonc
npx wrangler secret put RTK_API_TOKEN --config worker/wrangler.jsonc
```

`RTK_ACCOUNT_ID`는 Cloudflare 계정 ID, `RTK_APP_ID`는 새 RealtimeKit 앱 ID, `RTK_VOICE_PRESET`은 Voice 프리셋 이름, `RTK_API_TOKEN`은 비밀 API 토큰입니다. Worker와 웹 화면을 배포한 뒤 두 기기로 같은 방에 들어가 각각 **음성 참여 → 마이크 켜기**를 눌러 송신과 수신을 확인하세요. 유선·블루투스 이어폰을 연결한 상태와 통화 중 연결을 바꾸는 경우도 iPad Safari와 노트북에서 시험해야 합니다. 음성 설정이 빠져도 YES/NO는 사용할 수 있습니다.

음성 전용 참여 시간에는 [RealtimeKit 요금](https://developers.cloudflare.com/realtime/realtimekit/platform/pricing/)이 적용됩니다. 방 코드가 4자리이고 방장 승인이 없으므로, 코드를 아는 사람은 빈자리가 있으면 방과 음성에 참여할 수 있습니다.

### 3. GitHub Pages 설정

저장소의 **Settings → Secrets and variables → Actions → Variables**에 다음 값을 추가합니다.

- `VITE_API_URL`: 위에서 배포한 Worker의 HTTPS 주소. 마지막 `/`는 생략합니다.
- `VITE_BASE_PATH`: 기본값은 `/저장소이름/`입니다. `username.github.io` 저장소나 루트 사용자 지정 도메인이라면 `/`로 설정합니다.

**Settings → Pages → Build and deployment → Source**에서 **GitHub Actions**를 선택합니다. **Actions → Deploy web to GitHub Pages → Run workflow**로 게시합니다. 이후 `main`에 소스를 올리면 웹 화면이 갱신됩니다. 서버 주소를 설정하기 전 Pages 배포는 누락된 설정을 안내하며 중단됩니다.

### 4. 선택: GitHub Actions에서 서버도 배포

저장소의 Actions **Secrets**에 배포 전용 `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`를 설정하고, **Variables**에 `ALLOWED_ORIGINS`, `TURNSTILE_SITE_KEY`를 설정합니다. `ALLOWED_ORIGINS`에는 `https://myname.github.io`처럼 운영 출처 하나만 입력합니다. 배포 토큰은 Cloudflare의 **Edit Cloudflare Workers** 템플릿을 바탕으로 이 계정에만 범위를 제한하고, RealtimeKit용 `RTK_API_TOKEN`과 절대 재사용하지 않습니다.

**Actions → Deploy realtime API → Run workflow**로 실행할 수 있습니다. 이 워크플로는 수동 실행 방식입니다. 웹 화면의 서버 주소가 달라지면 `VITE_API_URL`도 변경하고 화면을 다시 배포합니다.

### 비밀키와 토큰 관리

- Worker 런타임 비밀값(`RTK_API_TOKEN`, `TURNSTILE_SECRET_KEY`, `VOICE_ADMIN_PASSWORD`, VAPID 개인키)은 `wrangler secret put`으로만 저장합니다.
- GitHub Actions에는 배포 전용 토큰만 저장합니다. 토큰 값은 로그, README, 소스 코드에 기록하지 않습니다.
- 실수로 노출한 토큰은 값을 지우는 것만으로 충분하지 않습니다. Cloudflare에서 즉시 폐기한 뒤 새 토큰을 발급하고 Worker/GitHub Secret을 교체합니다.
- 커밋 전 `npm run security:check`를 실행하면 추적 중인 파일에 Cloudflare 토큰이나 개인키가 들어갔는지 검사합니다. 배포 워크플로도 이 검사를 자동 실행합니다.

## 시스템 알림 설정

1. `npm run push:keys`로 공개 키와 비밀 키를 생성합니다. 생성된 값은 GitHub 코드에 넣지 않습니다.
2. 아래 명령으로 각 값을 Worker secret에 저장합니다. 각 명령이 입력을 요청하면 해당 값을 붙여 넣습니다.

```sh
npx wrangler secret put VAPID_PUBLIC_KEY --config worker/wrangler.jsonc
npx wrangler secret put VAPID_PRIVATE_KEY --config worker/wrangler.jsonc
npx wrangler secret put VAPID_SUBJECT --config worker/wrangler.jsonc
```

`VAPID_SUBJECT`에는 운영자가 확인할 수 있는 연락처를 `mailto:실제주소@example.com` 형식으로 입력합니다. 키를 교체하면 기존 브라우저 푸시 구독을 해제하고 새 키로 다시 등록해야 합니다.

3. HTTPS 웹 앱에서 방에 입장한 뒤 우측 상단 종 아이콘을 눌러 알림을 허용합니다.
4. 아이패드는 홈 화면에 추가한 앱에서 실행합니다. 상대방이 상태를 바꾸면, 앱이 보이는 동안은 화면 알림을 띄우고 앱이 숨겨졌거나 연결이 끊긴 동안은 시스템 푸시를 발송합니다.

종 아이콘으로 시스템 알림을 끌 수 있습니다. 같은 선택을 다시 누르거나 재연결 시 동기화된 상태에는 새 알림을 발송하지 않습니다. 처음 `선택 전`에서 YES/NO를 선택한 경우에도 변경 사실을 알립니다.

## 연결 상태와 데이터 처리

- 정상적인 창 닫기는 연결 끊김을 빠르게 전달합니다. 갑작스러운 네트워크 단절은 5초 간격 점검과 25초 응답 제한으로 **최대 약 30초 후** 다른 참여자에게 표시됩니다.
- 아이패드가 잠들거나 브라우저가 백그라운드에서 일시 중지되면 실시간 연결이 끊긴 것으로 표시될 수 있습니다. 10분 안에 화면을 다시 열면 같은 자리로 복구합니다.
- 서버가 연결 끊김을 확인한 뒤 10분 동안 재접속하지 않으면 그 사람을 자동으로 퇴장시키고 자리를 비웁니다. 그 뒤 다시 들어오면 새 참여자로 등록되므로 이전 이름·YES/NO·입장 번호는 복원되지 않습니다. 퇴장할 때 푸시 등록도 제거됩니다. **방 나가기**를 누르면 즉시 자리가 비워집니다.
- 참여자 식별용 무작위 비밀값은 해당 브라우저 저장소에 보관하고 WebSocket 연결 후 전송합니다. 초대 링크에는 개인 식별 비밀값이 포함되지 않습니다.
- 서버에는 현재 선택·참여자 자리·선택한 이름·접속용 비밀값·선택한 경우 푸시 구독만 저장합니다. 선택 변경 기록과 사용자 계정은 저장하지 않습니다.
- 방 코드를 가진 사람은 빈 자리에 참여할 수 있습니다. **숫자 4자리는 쉽게 추측할 수 있으므로 비공개 대화나 민감한 정보를 다루는 방으로 사용하지 마세요.** 브라우저 데이터를 삭제하면 기존 자리의 재접속 정보도 사라집니다.
- 서버는 동시 입장 요청에도 정원을 검사하고, 인증된 연결의 본인 상태만 변경합니다. 푸시 주소는 알려진 브라우저 푸시 서비스만 허용합니다.

## 검증 명령

```sh
npm run build
npm test
npx playwright install chromium
npm run test:e2e
```

단위 검사는 15명 제한·이름 변경·상대방 정렬·재접속·독립 상태·중복 변경·푸시 주소 검증을 다룹니다. 브라우저 검사는 실제 로컬 Worker와 연결해 동시 입장·16번째 접속 차단·양방향 변경·이름 변경·10초 후 연결 끊김 정렬·재접속·자리 비우기·응답 없는 연결의 시간 초과를 확인합니다. 아이패드 화면 크기는 브라우저에서 재현하며, 실물 iPad Safari의 음성 송수신 및 운영 환경의 푸시 수신 검증을 대체하지 않습니다.

## 주요 파일

- `src/main.tsx`: 시작 화면, 2분할 상태 화면, 초대·알림·나가기
- `src/connection.ts`: 연결·재연결, 참여자 식별, 이벤트 수신
- `src/styles.css`: 반응형 디자인
- `worker/index.ts`: 방 생성, WebSocket, 접속 감지, 푸시 발송
- `worker/state.ts`: 정원과 참여자별 상태 관리
- `public/sw.js`, `public/manifest.webmanifest`: PWA와 푸시 알림
- `.github/workflows/`: 검사와 배포 자동화

## 참고 문서

- [Cloudflare Durable Object WebSocket](https://developers.cloudflare.com/durable-objects/examples/websocket-hibernation-server/)
- [Cloudflare Durable Object SQLite 설정](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/)
- [GitHub Pages 생성](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site)
- [iPadOS 홈 화면 앱의 Web Push](https://webkit.org/blog/13878/)
- [Web Crypto 기반 푸시 라이브러리](https://github.com/block65/webcrypto-web-push/tree/master/packages/web-push)
