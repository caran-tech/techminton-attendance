# 테크민턴 출석부 차량 운행 (웹앱)

태전 테크민턴의 **출석부 + 차량 운행** 앱을 미니앱에서 웹앱으로 옮긴 것입니다.
같은 화면·같은 규칙 그대로이고, 저장소만 **Firebase Realtime Database**로 바뀌었습니다.

- 주소: `https://caran-tech.github.io/techminton-attendance/`
  (아이폰은 사파리로 열고 → 공유 → **홈 화면에 추가** 하면 앱처럼 열립니다)
- 로그인: **구글 로그인**(허용 계정만). 로그인 전에는 원생 이름·노선이 화면에 나오지 않습니다.
- 저장: Firebase RTDB `attendance/` (프로젝트 `techminton-league`)
  · 원생 명단·차량 노선 `attendance/roster` — **코드에 이름을 넣지 않습니다**(공개 저장소이므로)
  · 날짜별 출결 `attendance/days/<YYYY-MM-DD>/…`, 요일 고정 이동 `attendance/perm`, 변경 이력 `attendance/log/timeline`
- 시트 반영: `📤 시트 보내기` → Apps Script 웹앱(`APPS_SCRIPT_URL`)이 구글 시트에 직접 씀
- 자동 시트 반영(v1.0.22): 출석·결석·보강 등이 바뀌면 4초 디바운스 뒤 마지막 상태만 자동 전송(날짜 변경·화면 이탈 시 즉시). 상태는 `sheetInfo` 에 `자동 전송 중…` / `18:10 자동 반영됨` 으로 보인다.
- 아이폰 주소창 접힘·가로모드(v1.0.23): 스크롤을 `.app` 내부가 아니라 `window(body)`가 맡아 아이폰 사파리 가로모드에서 스크롤 시 위쪽 주소창이 자동으로 접힌다. 가로모드(세로 ≤520px)에서는 헤더 sticky 해제·상단 슬림화.
- 유동 학생(flex) 출석부 연동·차량 직접 입력 보강(v1.0.24): 차량 상단 `1부/2부 확정`·`미정`과 유동 학생 승차 `O`가 오늘 출석부로 연동(`att:dayMove`+`makeup`, 오늘만 이동·`sh:autoFlex` 자동 플래그)되고, 차량 `직접 입력` 보강도 고유 학생이면 `sid`를 저장해 `linkAttMakeup`으로 출석부에 반영한다.
- 종료일(endDate) 지원(v1.0.25): 원생 데이터에 `endDate: "YYYY-MM-DD"`가 있으면 그 날까지는 그대로, **다음 날부터** 오늘 출석부·차량 운행 노선 칩·월별 현황·CSV·시트 전송에서 빠진다(휴원·종료 원생).

## 파일

| 파일 | 내용 |
| --- | --- |
| `index.html` | 화면·출결·차량 운행 로직(미니앱과 동일, 저장층만 `LS`로 교체) |
| `store.js` | 저장층 — 앱 키 ↔ RTDB 경로 변환, 캐시·오프라인 대기열·실시간 동기화 |
| `app-boot.js` | 구글 로그인 게이트, 원생 명단 로드, 부팅, 시트 보내기 |
| `firebase-config.js` | Firebase 설정 · 허용 계정 목록 · **Apps Script URL** |
| `manifest.webmanifest`, `sw.js`, `icon-*.png` | 홈 화면 추가(PWA) · 오프라인 캐시 |
| `manifest-ios.webmanifest` | 아이폰·아이패드 전용 manifest(`display: browser`) — iOS 전체화면 앱은 구글 로그인이 막혀서(2026-12-18) 사파리로 열리게 함 |
| `database.rules.json` | Firebase 보안 규칙(콘솔에 그대로 붙여 넣는 용도) |
| `vendor/` | Firebase JS SDK 10.12.2 (compat) 사본 — CDN 이 막혀도 뜨게 |

### 로그인 방식 (2026-12-18 수정)

- **기본은 `signInWithPopup`**(같은 창 안에서 끝난다).
  iOS 사파리(ITP)는 `authDomain`(`techminton-league.firebaseapp.com`)의 저장소를 사이트 도메인과
  다른 것으로 보고 막기 때문에, `signInWithRedirect` 로 돌아오면 로그인 상태가 풀려
  **로그인 화면만 되풀이**됐습니다.
- `signInWithRedirect` 는 **팝업 차단(`auth/popup-blocked`)·미지원 환경** 에서만 폴백으로 씁니다.
  **홈 화면 앱(standalone)에서도 먼저 팝업**을 씁니다(2026-12-18 v1.0.4).
  iOS standalone 은 `firebaseapp.com` 리다이렉트 복귀 시 저장소가 격리돼 세션이 남지 않기 때문입니다.
- 팝업 실패·리다이렉트 오류는 로그인 화면에 원인 코드를 그대로 보여 줍니다(무반응·무한루프 방지).
  90초 무응답·창 복귀 시 버튼이 스스로 풀리고, 화면 아래 **`로그인 정보 지우고 처음부터`** 로 세션을 비울 수 있습니다.
- 파일을 고치면 `index.html` 의 `?v=` 값과 `sw.js` 의 `VERSION`·`SHELL` 을 함께 올려야 아이폰이 새 파일을 바로 받습니다.
- 홈 화면 앱에서 팝업도 막히면 `manifest.webmanifest` 의 `display` 를 `standalone` → `browser` 로 바꾸는 대안이 있습니다(앱처럼 안 보이고 사파리 주소창이 보임).
  더 근본적인 해결은 `authDomain` 을 같은 도메인으로 두는 것입니다(커스텀 도메인 필요).

### 자동 시트 전송·보강 카드 (2026-12-21, v1.0.22)

- `att:*`·`makeup:*` 값이 실제로 바뀌면 `app-boot.js` 가 `LS.setItem/removeItem` 을 가로채 4초 디바운스를 건다. 연타 중간 상태는 나가지 않고 마지막 상태만 `attSheetPayload(날짜)` 로 보낸다. 차량 운행에서 결석·보강이 출석부로 연동되는 변경도 같은 경로다.
- `setCurrentDate`·`shiftDate`·`goToday` 로 날짜가 바뀌거나 `pagehide`·`visibilitychange(hidden)` 때 대기 중인 전송이 있으면 기다리지 않고 그 날짜 payload 로 즉시 보낸다.
- `+ 보강`(추가 수업·오늘만 이동)은 자동으로 `✓ 출석`을 찍지 않고 `미체크`로 들어간다. 미체크 보강 카드는 `.stu-card.mk-wait`(연한 하늘색)으로 구분한다.

### iOS 주소창 접힘(body 스크롤) · 가로모드 슬림화 (2026-12-21, v1.0.23)

- `html`·`body` 의 `height:100%; overflow:hidden` 제약을 풀고(`min-height:100%; height:auto; overflow-x: clip`), `.app` 은 `min-height:100dvh; overflow-y:visible` 로 두어 세로 스크롤을 **window**가 맡는다. iOS Safari 는 window 스크롤에서만 주소창을 자동으로 접는다.
- 스크롤 위치 저장·복원(`getScrollTop`·`setScrollTop`·`getScrollMaxTop`)은 `window.scrollY` / `window.scrollTo` / `document.scrollingElement` 기준으로 바뀌었다.
- 모달(`.modal-backdrop.open`)이 열려 있는 동안에는 `html.modal-open` 으로 배경 스크롤을 잠근다(`syncModalScrollLock`).
- `@media (orientation: landscape) and (max-height: 520px)`: 헤더를 `position: static` 으로 풀어 스크롤 시 위로 함께 올라가게 하고, 여백·폰트·부 배너(`.sh-sess-head`)·정류장 카드 간격을 슬림하게 줄여 카드가 넓게 보이게 했다. 데스크톱·세로모드에는 영향 없음.

### 유동 학생(flex) 출석부 연동 · 직접 입력 보강 (2026-12-28, v1.0.24)

- 차량 상단 유동 바(`1부 확정`/`2부 확정`/`미정`)를 누르면 노선에 `flex` 표시가 있는 학생을 오늘 출석부에서도 그 부로 **오늘만 이동**한다(`att:dayMove` + `makeup`, 영구 이동 `att:permAdd`/`att:permDel` 미사용). 원래 부·`미정`으로 돌리면 자동으로 건 이동만 해제한다.
- 유동 학생이 차량에서 승차 `O`로 체크되면 오늘 `sh:flex`가 미정이거나 다른 부일 때 그 부의 출석부에도 표시한다(원래 부와 다르면 오늘만 이동). 일반 고정 학생의 `O` 체크 동작은 그대로다.
- 자동 연동은 `sh:autoFlex:<날짜>:<학생ID>` 표식으로 관리하고(`store.js` `days/<날짜>/shuttle/autoFlex/<ID>`), 수동 보강(`att:dayAdd`·수동 `makeup`/`dayMove`)·수동 출석 체크·영구 이동은 덮어쓰지 않는다. `attSheetPayload` 에는 이 키가 들어가지 않는다.
- 차량 `직접 입력` 보강(`saveShMk`, 오늘만)에서 이름이 고유 원생으로 매칭되면 `sh:mk` 항목에 `sid`를 저장하고 `linkAttMakeup`으로 출석부 보강까지 연동한다. 매칭되지 않는 외부 이름은 기존처럼 `sid` 없이 저장한다.

### 종료일(endDate) — 휴원·종료 원생 (2026-12-30, v1.0.25)

- 원생 데이터에 `endDate: "YYYY-MM-DD"` 가 있으면 **그 날까지는 그대로** 정규 명단에 나오고, **다음 날부터** 오늘 출석부·차량 운행 노선 칩·월별 현황·CSV·시트 전송에서 빠진다. RTDB `attendance/roster/students/<ID>` 에 넣고, 돌아오면 그 필드만 지우면 된다.
- `+ 보강`·차량 `+ 보강`으로 직접 넣은 `mk`(보강)는 종료일 뒤에도 정상 체크·집계 대상이다.
- 종료일 전 날짜의 화면·기록은 그대로 보인다. 종료일이 들어 있는 달(예: 12월 30일 종료 → 12월)의 월별 현황·CSV에는 남고, 그 다음 달부터 빠진다(`isHiddenInMonth`).

### 기기별 전체화면 (2026-12-21 수정, v1.0.21)

- **안드로이드(갤럭시 크롬·삼성 인터넷)·데스크톱** → `manifest.webmanifest` (`display: standalone`, `orientation` 없음 → 세로·가로 모두 주소창 없는 전체화면). `index.html` 이 iOS 가 아닌 기기에서만 `<meta name="mobile-web-app-capable" content="yes">` 를 추가합니다.
- **아이폰·아이패드** → `index.html` <head> 의 첫 스크립트가 `<link rel="manifest">` 를 `manifest-ios.webmanifest` (`display: browser`) 로 교체합니다. iOS 홈 화면 앱(standalone)에서는 구글 로그인이 무한 반복되므로(2026-12-18 v1.0.3·v1.0.4 실기기 확인) iOS 는 사파리로 열리게 둡니다.
- `apple-mobile-web-app-capable` 메타는 **넣지 않습니다**(iOS 전체화면 강제 방지).
- 아이폰은 설정이 바뀌면 기존 홈 화면 아이콘을 지우고 사파리에서 다시 `홈 화면에 추가` 해야 반영됩니다. 갤럭시는 크롬을 완전히 닫고 다시 열면 새 manifest 로 갱신됩니다.

## 처음 한 번 설정 (사용자)

1. **Firebase 규칙 게시** — <https://console.firebase.google.com/project/techminton-league/database/techminton-league-default-rtdb/rules>
   `database.rules.json` 내용을 붙여 넣고 **게시**. 이때부터 `attendance`는 로그인한 허용 계정만 읽고 씁니다.
2. **GitHub Pages 켜기** — 저장소 Settings → Pages → Source `Deploy from a branch` → `main` / `/ (root)` → Save.
   잠시 뒤 `https://caran-tech.github.io/techminton-attendance/` 가 열립니다.
   (이미 Firebase Auth 에 `caran-tech.github.io` 가 승인된 도메인으로 들어가 있어 추가 작업은 없습니다)
3. **Apps Script 배포 주소 넣기** — 테크민턴 계정으로 만든 웹앱을 배포한 뒤 나온 `/exec` 주소를
   `firebase-config.js` 의 `APPS_SCRIPT_URL` 에 넣고 커밋하면 `📤 시트 보내기` 가 바로 동작합니다.
   (그 전에는 버튼을 누르면 "아직 설정되지 않았습니다" 안내만 나옵니다)
4. **두 번째 사람을 허용하려면** — Firebase 콘솔 → Realtime Database 데이터 탭에서
   `access/<그 사람 uid>: true` 한 줄을 추가합니다(코드 수정 없음). `firebase-config.js` 의
   `ALLOWED_EMAILS` 는 화면에서 먼저 걸러 주는 목록이고, 최종 판단은 DB 규칙이 합니다.

## 동작 방식 (요약)

- 앱은 지금과 똑같이 `att:2026-12-17:<학생ID>:2` 같은 키로 읽고 씁니다.
  `store.js` 가 그 키를 `attendance/days/2026-12-17/attS/<학생ID>/2` 로 바꿔 주므로 화면·규칙·탭 동작은 그대로입니다.
- **키 하나 = 잎 하나**라서 두 기기가 서로 다른 학생을 체크해도 덮어쓰지 않습니다.
- 부팅 순서: 구글 로그인 → `roster` 읽기 → 오늘·어제·`perm`·`log` 스냅숏 → `boot()`.
  스냅숏을 받은 뒤에만 쓰기를 시작하므로 첫 화면이 저장값을 덮어쓰지 않습니다.
- 지난 날짜(`◀`)·월별 현황은 그 날짜/그 달을 그때 한 번 받아 캐시에 채웁니다.
- `ui:scroll:*`(마지막 보던 위치)는 기기 값이라 동기화하지 않습니다.
- 오프라인: 기기에 남은 값으로 화면이 뜨고, 체크는 `저장 대기 N건`으로 쌓였다가 연결되면 자동으로 보냅니다.

## 개인정보

- 공개 저장소이므로 **원생 이름·학년·정류장은 코드에 넣지 않습니다.** 전부 로그인 뒤 RTDB에서 받습니다.
- 로그아웃하면 이 기기에 저장된 출석 자료(원생 이름 포함)를 지웁니다.
- `league_state/`는 리그·대회 앱이 아직 로그인 없이 쓰기 때문에 이번에 잠그지 않았습니다. 대회 앱에 로그인을 붙이는 시점에 함께 잠그는 것을 권합니다.

## 다음 단계(2단계 후보)

1. 차량 키를 `이름` → `학생ID`로 (이름 변경·동명이인 안전)
2. `sh:mk`·`perm` 배열을 잎 단위로 쪼개 동시 편집 충돌 제거
3. 변경 이력(`log:timeline`)도 항목 단위로만 쓰기(지금은 배열 전체를 한 번에 씀)
4. 교육비 앱도 같은 방식으로
