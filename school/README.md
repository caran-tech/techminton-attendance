# 방과후 출석부 (웹앱)

태전 테크민턴의 **방과후·늘봄 학교 출석부** 미니앱을 독립 웹앱으로 옮긴 것입니다.
같은 화면·같은 기능 그대로이고, 저장소만 **Firebase Realtime Database**로 바뀌었습니다.

- 주소: `https://caran-tech.github.io/techminton-attendance/school/`
  (체육관 출석부 `caran-tech/techminton-attendance` 저장소의 `school/` 폴더)
  (폰·아이패드에서 사파리/크롬으로 열고 → 공유 → **홈 화면에 추가** 하면 앱처럼 열립니다)
- 로그인: **구글 로그인**(허용 계정 `tjtechminton@gmail.com` 만). 로그인 전에는 학생 이름·명단이 화면에 나오지 않습니다.
- 저장: Firebase RTDB `attendance/school/` (프로젝트 `techminton-league`)
  · 학교 목록·순서·요일·시간 `attendance/school/schools/<학교>/{day, order, hidden, classes}`
  · 기본 명단 `attendance/school/default_rosters` — **공개 소스에 이름을 넣지 않습니다**
  · 날짜별 출결 `attendance/school/records/<YYYY-MM-DD>/<학교>/<반>/<학생키>`
  · 날짜별 상점 `attendance/school/points/<YYYY-MM-DD>/<학교>/<반>/<학생키>`
  · 명단을 고친 반만 `attendance/school/rosters/<학교>/<반>` (없으면 기본 명단 사용)
- 접근 규칙: 기존 `attendance` 규칙(`tjtechminton@gmail.com` · `access/<uid>`)을 그대로 따릅니다(추가 규칙 변경 없음).

## 기능

- **요일별 학교 자동 선택**: 월 용전초 · 화 상인초 · 수 달서초 · 목 태현초 · 금 매천초. A·B반 탭과 수업 시간 안내.
  오늘 요일에 해당하는 **표시 중** 학교가 있으면 그 학교를, 없으면 첫 번째 표시 중 학교를 엽니다.
- **출결**: 날짜별 체크, `✓ 전원 출석`, `초기화`, 이전 날짜 조회·수정, 월간 출석표(표 복사·CSV).
- **결석 사유 7버튼**: 병결 · 개인사정 · 체험학습 · 부모 학습 동행 · 조퇴 · 연락두절 · 기타(직접 입력).
- **상점**: 전화기 스타일 큰 숫자 키패드(`1~9`, `⌫`, `0`, `0점`, 3자리), `저장 후 다음 ▸`(결석생 자동 건너뜀), 분기 합산 순위.
- **명단 관리**: 분기별 학생 추가·삭제·반/학교 이동, 일괄 붙여넣기, 반별 `기본 명단으로 복구`(Firebase `default_rosters` 기준).
- **🏫 학교 관리** (명단 관리 탭 안):
  · **순서 변경** ▲ 위로 / ▼ 아래로 — 정한 순서가 상단 학교 칩 순서가 됩니다(`order`).
  · **학교 추가** — 학교명, 수업 요일(월~일), A반·B반 시간(B반을 비우면 A반만).
  · **학교 수정** — 요일·반별 시간 변경(학교명은 고정).
  · **표시 / 숨김** — `hidden` 으로 관리. 숨긴 학교는 상단 칩·메인 화면에서 빠지지만 목록에는 남아 있고,
    다시 `표시 중`으로 바꾸면 지난 명단·출결·상점을 그대로 볼 수 있습니다. 기록은 삭제되지 않습니다.
- **초기 자료 넣기**: 구글 로그인 직후 URL 해시 `#seed=...` 가 있으면 DB가 **비어 있을 때만** `attendance/school/` 에 자동 저장하고 해시를 지웁니다.
  명단 관리 화면 아래 **초기 명단·기록 불러오기 (seed.json)** 버튼으로 `seed.json` 파일을 직접 넣을 수도 있습니다.
- **모바일·태블릿**: 큰 글씨, 44px 이상 터치 영역, 라이트·다크 모드, PWA(홈 화면 추가) 지원.

## 파일

| 파일 | 내용 |
| --- | --- |
| `index.html` | 화면·출결·상점·명단/학교 관리 로직(미니앱과 동일, 저장층만 `LS`로 교체) |
| `store.js` | 저장층 — 앱 키 ↔ RTDB 경로 변환, 기기 캐시·오프라인 대기열·실시간 동기화, 초기 자료 불러오기 |
| `app-boot.js` | 구글 로그인 게이트, `#seed=` 자동 넣기, 기본 명단·학교 목록 로드, 부팅 |
| `firebase-config.js` | Firebase 설정 · 허용 계정 목록 · 버전 |
| `manifest.webmanifest`, `sw.js`, 아이콘 | 홈 화면 추가(PWA, 스코프 `/techminton-attendance/school/`) · 오프라인 캐시(`tm-school-*`) |
| `vendor/` | Firebase JS SDK 10.12.2 (compat) 사본 — CDN 이 막혀도 뜨게 |

모든 정적 자산 링크에는 `?v=20261218` 캐시 버스팅 쿼리가 붙어 있습니다.
파일을 고치면 `index.html` 의 `?v=` 값과 `sw.js` 의 `VERSION`·`SHELL` 을 함께 올려 주세요.
루트(`/techminton-attendance/`) 파일은 체육관 출석부 파일이므로 이 폴더(`school/`)만 수정합니다.
서비스 워커는 `tm-school-` 접두사 캐시만 지우므로 루트 앱의 캐시(`tm-att-…`)를 건드리지 않습니다.

## 데이터 구조 (RTDB `attendance/school/`)

```
attendance/school/
  schools/<학교>/{day: 0..6, order: 1..N, hidden: false|true, classes/{A,B}/{time}}   # 학교 목록·순서·표시
  default_rosters/<학교>/{day, classes/{A,B}/{time, students:[{gcn,name}]}}           # 5개교 100명 기본 명단
  rosters/<학교>/<반>/{v:1, students:[{id,gcn,name}]}                                 # 명단을 고쳤을 때만 생김
  records/<YYYY-MM-DD>/<학교>/<반>/<학생키> = {s:"O"} | {s:"X", r:"사유"}
  points/<YYYY-MM-DD>/<학교>/<반>/<학생키> = 20
```

- `day`: 1=월 … 6=토, 0=일. `hidden: true` 인 학교는 상단 칩에 나오지 않습니다(관리 목록에는 남음).
- `<학생키>` 는 학생 id(`1-1-1#홍길동`)에서 RTDB 키 금지 문자(`. # $ [ ] /`)를 `%XX` 로 바꾼 것(`1-1-1%23홍길동`).
- 앱 키 `att:v1:rec:<학교>:<반>:<날짜>` · `att:v1:pts:<학교>:<반>:<날짜>` · `att:v1:roster:<학교>:<반>` · `att:v1:schools` 와 1:1로 대응합니다.
- 초기 자료(`work/school-app/seed.json`)는 로그인 뒤 `#seed=` URL 이나 명단 관리 화면의 seed.json 버튼으로 한 번 넣습니다.

## 개인정보

- 공개 저장소이므로 **학생 이름·학년·반은 코드에 넣지 않습니다.** 전부 로그인 뒤 RTDB에서 받습니다.
- 로그아웃하면 이 기기에 저장된 출석 자료(학생 이름 포함)를 지웁니다.
- 서비스 워커 캐시에도 학생 명단은 들어가지 않습니다.
