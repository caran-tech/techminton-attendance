/*!
 * firebase-config.js — 방과후 출석부 웹앱 설정 (값을 바꾸면 여기만 고치면 됩니다)
 *
 *  · FIREBASE_CONFIG : 리그·대회 앱, 체육관 출석부 앱과 같은 Firebase 프로젝트(techminton-league)
 *  · ALLOWED_EMAILS  : 이 앱을 쓸 수 있는 구글 계정. 여기에 없는 계정은 DB 규칙이 막습니다.
 *                      (출석부 규칙은 `access/<uid>: true` 도 허용하므로, 콘솔에 한 줄 추가하면 늘릴 수 있습니다)
 *  · APP_VERSION     : 화면 아래 표시 · 파일 캐시 갱신용
 *
 * 저장 위치: Firebase Realtime Database `attendance/school/`
 *   · default_rosters            : 5개교 100명 기본 명단(로그인 뒤에만 읽음. 공개 소스에 이름 없음)
 *   · records/<날짜>/<학교>/<반>/<학생키> : 날짜별 출결
 *   · points/<날짜>/<학교>/<반>/<학생키>  : 날짜별 상점
 *   · rosters/<학교>/<반>        : 명단을 고쳤을 때만 생기는 덮어쓰기 명단
 *   · sessionMonths/<학교>/<YYYY-MM> : 수업 월(수업일 날짜 목록, 예: ["2026-12-31", …]). 설정이 없으면 달력 기준으로 보여 준다.
 * 체육관 출석부의 `attendance/meta`·`days`·`perm`·`log` 와는 겹치지 않습니다.
 * (접근 규칙은 기존 `attendance` 규칙을 그대로 따릅니다 — 추가 규칙 변경 없음)
 */
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyA9XFvWLYeZZLNJJYfzIADD_WftH3l4QrY",
  authDomain: "techminton-league.firebaseapp.com",
  databaseURL: "https://techminton-league-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "techminton-league",
  storageBucket: "techminton-league.firebasestorage.app",
  messagingSenderId: "26110796819",
  appId: "1:26110796819:web:2668b2a1f2f03227c48be6"
};

window.ALLOWED_EMAILS = ["tjtechminton@gmail.com"];

window.APP_VERSION = "1.1.0 (2026-12-31)";
