/*!
 * firebase-config.js — 테크민턴 출석부 웹앱 설정 (값을 바꾸면 여기만 고치면 됩니다)
 *
 *  · FIREBASE_CONFIG : 리그·대회 앱과 같은 Firebase 프로젝트(techminton-league)
 *  · ALLOWED_EMAILS  : 이 앱을 쓸 수 있는 구글 계정. 여기에 없는 계정은 DB 규칙이 막습니다.
 *                      (규칙은 `access/<uid>: true` 도 허용하므로, 콘솔에 한 줄 추가하면 코드 수정 없이 늘릴 수 있습니다)
 *  · APPS_SCRIPT_URL : 구글 시트에 바로 쓰는 Apps Script 웹앱 주소. 비어 있으면 앱이 안내만 합니다.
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

/* Apps Script 배포 후 나온 주소를 그대로 넣으면 `📤 시트 보내기` 가 바로 동작합니다.
   예) "https://script.google.com/macros/s/AKfycb.../exec" */
window.APPS_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbyO9R80jV4nFcAHuODrtm3_8oxX0TUD5xcfUlEZyCsNVjLVE0EDNFr5btdDHDhvlQaw/exec";

window.APP_VERSION = "1.0.20 (2026-12-18)";
