/*!
 * app-boot.js — 로그인 게이트 · 기본 명단 로드 · 부팅
 *
 *   ① 구글 로그인(허용 계정만) → ② attendance/school/default_rosters·schools·sessionMonths 를 RTDB 에서 읽어
 *   DEFAULTS·SCHOOLS·수업 월을 채우기 → ③ 명단 덮어쓰기(rosters)·오늘 날짜 스냅숏을 받은 뒤 boot() 호출
 * 로그인 전에는 학생 이름·명단이 한 줄도 화면에 나오지 않는다.
 */
(function () {
  "use strict";

  var cfg = window.FIREBASE_CONFIG || {};
  var allowed = (window.ALLOWED_EMAILS || []).map(function (e) { return String(e).toLowerCase(); });
  var $ = function (id) { return document.getElementById(id); };

  var gate = $("gate"), gateBtn = $("gateBtn"), gateMsg = $("gateMsg"), gateSmall = $("gateSmall");
  var appEl = $("app"), netbar = $("netbar");
  var appReady = false;
  var seedResult = null;   // "done" | "skip" | null
  var auth = null, db = null;

  /* ---------- 작은 도우미 ---------- */
  function pad(n) { return String(n).padStart(2, "0"); }
  function todayStr() {
    var d = new Date();
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }

  function setGate(state, msg, small) {
    if (!gate) return;
    if (state === "hide") { gate.classList.add("hide"); return; }
    gate.classList.remove("hide");
    if (appEl) appEl.style.display = "none";
    gate.dataset.mode = state;
    if (gateBtn) {
      gateBtn.disabled = (state === "loading");
      gateBtn.textContent = state === "login" ? "테크민턴 계정으로 로그인" : (state === "loading" ? "불러오는 중…" : "다시 시도");
    }
    if (gateMsg) {
      gateMsg.textContent = msg || "";
      gateMsg.className = "gate-msg" + (state === "denied" || state === "error" ? " err" : "");
    }
    if (gateSmall) gateSmall.textContent = small || "";
  }

  function errText(err) {
    var code = (err && (err.code || err.name)) || "";
    var msg = (err && err.message) || String(err || "");
    if (/PERMISSION_DENIED|permission_denied/.test(code + " " + msg)) {
      return "이 계정에는 출석부 접근 권한이 없습니다.\nFirebase 규칙의 허용 목록(access/<uid>)을 확인해 주세요.";
    }
    if (/network|offline|unavailable/i.test(code + " " + msg)) {
      return "인터넷에 연결하지 못했습니다. 연결을 확인하고 다시 시도해 주세요.";
    }
    return "출석부를 열지 못했습니다.\n" + msg;
  }

  /* ---------- Firebase 초기화 ---------- */
  try {
    if (!firebase.apps.length) firebase.initializeApp(cfg);
    auth = firebase.auth();
    db = firebase.database();
  } catch (e) {
    setGate("error", "Firebase 를 시작하지 못했습니다.\n" + (e && e.message), "");
    return;
  }

  var provider = new firebase.auth.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });

  /* ---------- 로그인 → 부팅 ---------- */
  function openApp(user) {
    if (appReady) return;
    appReady = true;
    setGate("hide");
    if (appEl) appEl.style.display = "block";
    var foot = $("appFoot"), email = $("footEmail"), ver = $("footVer");
    if (foot) foot.style.display = "flex";
    if (email) email.textContent = user && user.email ? user.email : "";
    if (ver) ver.textContent = "v" + (window.APP_VERSION || "");
    try {
      window.boot();                                   // index.html 의 초기화
    } catch (e) {
      setGate("error", "화면을 그리지 못했습니다.\n" + (e && e.message), "");
      appReady = false;
      return;
    }
    if (seedResult && window.SCHOOL_APP && window.SCHOOL_APP.toast) {
      window.SCHOOL_APP.toast(seedResult === "done"
        ? "초기 명단·기록을 불러왔어요"
        : "이미 자료가 있어 초기 자료는 건너뛰었어요");
    }
    seedResult = null;
    refreshFootStatus();
  }

  /* ---------- 1회용 초기 설정 URL (#seed=...) ----------
   * 구글 로그인에 성공하면 해시의 seed 를 읽어 attendance/school/ 에 넣는다.
   * 이미 자료가 있으면(비어 있지 않으면) 덮어쓰지 않고 건너뛴다. 해시는 곧바로 지운다.
   */
  function getSeedPayload() {
    var h = String(location.hash || "");
    if (h.indexOf("#seed=") !== 0) return null;
    return h.slice(6);
  }
  function clearSeedHash() {
    try { history.replaceState(null, "", location.pathname + location.search); }
    catch (e) { location.hash = ""; }
  }
  function startWithSeed(user, payload) {
    setGate("loading", "초기 명단·기록을 넣는 중…", "처음 한 번만 열리는 설정이에요.");
    LS.attach(db);
    LS.onStatus(onPendingChange);
    LS.decodeSeed(payload).then(function (seed) {
      if (!LS.seedSummary(seed)) throw new Error("seed 형식이 올바르지 않습니다");
      return LS.isSchoolEmpty().then(function (empty) {
        if (!empty) return "skip";
        return LS.importSeed(seed).then(function () { return "done"; });
      });
    }).then(function (result) {
      clearSeedHash();
      seedResult = result;
      start(user);
    }).catch(function (err) {
      clearSeedHash();
      setGate("error", "초기 자료를 넣지 못했습니다.\n" + ((err && err.message) || err),
        "주소를 새로 열어 다시 시도해 주세요.");
    });
  }

  function start(user) {
    setGate("loading", "출석부를 불러오는 중…", "처음 한 번만 로그인하면 이 기기에서는 다시 묻지 않습니다.");
    LS.attach(db);
    LS.onStatus(onPendingChange);
    LS.fetchDefaultRosters()
      .then(function (defaults) {
        if (!defaults || !Object.keys(defaults).length) throw new Error("기본 명단이 비어 있습니다");
        window.applyDefaultRosters(defaults);
        return LS.ensureSchools();
      })
      .then(function () { return LS.ensureSessionMonths ? LS.ensureSessionMonths() : true; })
      .then(function () { return LS.ensureRosters(); })
      .then(function () { return LS.ensureDate(todayStr()); })
      .then(function () {
        LS.markReady();
        LS.flushPending();
        openApp(user);
      })
      .catch(function (err) {
        appReady = false;
        setGate("error", errText(err), "앱을 다시 열거나 아래 버튼으로 다시 시도해 주세요.");
      });
  }

  function onPendingChange(hasPending, count) {
    if (!netbar) return;
    if (hasPending) {
      netbar.hidden = false;
      netbar.textContent = "저장 대기 " + count + "건 · 연결되면 자동으로 보냅니다";
    } else {
      netbar.hidden = true;
    }
  }
  function refreshFootStatus() {
    if (!netbar || navigator.onLine) return;
    netbar.hidden = false;
    netbar.textContent = "오프라인 · 기기에 저장된 값으로 보여 줍니다";
  }

  /* ---------- 구글 로그인 ----------
   * iOS 사파리(ITP)는 authDomain(techminton-league.firebaseapp.com)의 저장소를
   * 사이트 도메인과 다른 것으로 보고 막는다. 그래서 기본은 같은 창에서 끝나는
   * signInWithPopup, 팝업을 못 쓰는 경우에만 signInWithRedirect 로 넘긴다.
   */
  var signingIn = false;
  var loginTimer = null;
  var lastAuthError = "";
  var blockState = null;

  function isIOS() {
    var ua = navigator.userAgent || "";
    if (/iPad|iPhone|iPod/.test(ua)) return true;
    return navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  }
  function isStandalone() {
    if (window.navigator.standalone === true) return true;
    try { return !!(window.matchMedia && window.matchMedia("(display-mode: standalone)").matches); }
    catch (e) { return false; }
  }
  function isInAppBrowser() {
    var ua = navigator.userAgent || "";
    return /KAKAOTALK|NAVER|Instagram|FBAN|FBAV|Line\/|DaumApps|everytime|Toss|; wv\)/i.test(ua);
  }
  function verTag() { return window.APP_VERSION ? "\nv" + window.APP_VERSION : ""; }
  function loginSmall() {
    if (isStandalone()) return "홈화면 앱에서도 로그인 창이 열립니다. 창이 안 열리면 같은 창에서 이동합니다." + verTag();
    if (isInAppBrowser()) return "앱 안 브라우저에서는 구글이 로그인을 막습니다. 아이폰 '사파리'로 열어 주세요." + verTag();
    return "처음 한 번만 로그인하면 이 기기에서는 다시 묻지 않습니다." + verTag();
  }

  function setLoginMsg(text, isErr) {
    if (!gateMsg) return;
    gateMsg.className = "gate-msg" + (isErr ? " err" : "");
    gateMsg.textContent = text || "";
  }
  function resetLoginBtn() {
    signingIn = false;
    if (loginTimer) { clearTimeout(loginTimer); loginTimer = null; }
    if (!gateBtn) return;
    gateBtn.disabled = false;
    gateBtn.textContent = "테크민턴 계정으로 로그인";
  }

  function redirectLogin(why) {
    if (loginTimer) { clearTimeout(loginTimer); loginTimer = null; }
    if (gateBtn) { gateBtn.disabled = true; gateBtn.textContent = "이동 중…"; }
    setLoginMsg((why ? why + "\n" : "") + "구글 로그인 화면으로 이동합니다…", false);
    auth.signInWithRedirect(provider).catch(function (err) {
      resetLoginBtn();
      setLoginMsg("로그인 화면으로 이동하지 못했습니다.\n" + ((err && (err.code || err.message)) || ""), true);
    });
  }

  function popupLogin() {
    var p;
    try {
      p = auth.signInWithPopup(provider);          // 클릭 이벤트 안에서 바로 불러야 iOS 가 막지 않는다
    } catch (e) {
      redirectLogin("팝업 로그인을 시작하지 못했습니다.");
      return;
    }
    p.then(function (res) {
      if (res && res.user) { resetLoginBtn(); }
    }).catch(function (err) {
      var code = String((err && err.code) || "");
      var msg = String((err && err.message) || "");
      var body = code + " " + msg;

      if (/popup-blocked|popup_blocked|operation-not-supported-in-this-environment|web-storage-unsupported/i.test(body)) {
        redirectLogin("이 브라우저에서는 로그인 창을 열 수 없어 다른 방식으로 진행합니다.");
        return;
      }

      resetLoginBtn();

      if (/popup-closed-by-user|cancelled-popup-request|user-cancelled/i.test(body)) {
        setLoginMsg("로그인 창이 닫혔습니다. 다시 눌러 주세요.", true);
        return;
      }
      if (/disallowed_useragent|disallowed-useragent/i.test(body)) {
        setLoginMsg("구글이 이 브라우저에서의 로그인을 막았습니다.\n아이폰 '사파리' 앱에서 같은 주소를 열어 로그인해 주세요.", true);
        return;
      }
      if (/unauthorized-domain|invalid-api-key|api-key-not-valid/i.test(body)) {
        setLoginMsg("Firebase 설정을 확인해 주세요.\n" + (code || msg), true);
        return;
      }
      setLoginMsg("로그인하지 못했습니다.\n" + (code ? code + " — " + msg : msg), true);
    });
  }

  if (gateBtn) gateBtn.addEventListener("click", function () {
    var mode = (gate && gate.dataset.mode) || "login";
    if (mode === "loading") return;
    if (mode === "error") { location.reload(); return; }
    if (signingIn) return;

    signingIn = true;
    blockState = null;
    lastAuthError = "";
    if (gateBtn) { gateBtn.disabled = true; gateBtn.textContent = "로그인 중…"; }
    setLoginMsg("", false);

    popupLogin();

    if (loginTimer) clearTimeout(loginTimer);
    loginTimer = setTimeout(function () {
      if (!signingIn || appReady) return;
      if (auth.currentUser) return;
      resetLoginBtn();
      setLoginMsg("로그인 창에서 마무리하지 못했습니다. 다시 눌러 주세요.\n(응답 없음 · " + (isIOS() ? "iOS" : "브라우저") + ")", true);
    }, 90000);
  });

  // 팝업을 닫았는데 SDK 가 계속 기다리는 경우 — 창으로 돌아오면 버튼을 풀어 준다
  window.addEventListener("focus", function () {
    if (!signingIn || appReady) return;
    setTimeout(function () {
      if (!signingIn || appReady || auth.currentUser) return;
      resetLoginBtn();
      setLoginMsg("로그인이 아직 끝나지 않았습니다.\n로그인 창을 닫으셨다면 다시 눌러 주세요.", true);
    }, 8000);
  });

  // 세션이 꼬였을 때 사용자가 스스로 풀 수 있는 탈출구(게이트 화면 맨 아래)
  if (gate && gateSmall && !$("gateReset")) {
    var resetBtn = document.createElement("button");
    resetBtn.id = "gateReset";
    resetBtn.type = "button";
    resetBtn.textContent = "로그인 정보 지우고 처음부터";
    resetBtn.style.cssText = "display:block;margin:16px auto 0;background:none;border:0;color:#64748b;" +
      "font:inherit;font-size:12px;text-decoration:underline;padding:8px;cursor:pointer;";
    resetBtn.addEventListener("click", function () {
      try { auth.signOut(); } catch (e) {}
      try {
        Object.keys(localStorage).forEach(function (k) { if (/^firebase:/i.test(k)) localStorage.removeItem(k); });
      } catch (e) {}
      try { if (window.indexedDB) window.indexedDB.deleteDatabase("firebaseLocalStorageDb"); } catch (e) {}
      try { sessionStorage.clear(); } catch (e) {}
      location.reload();
    });
    gateSmall.parentNode.appendChild(resetBtn);
  }

  auth.getRedirectResult().then(function (res) {
    if (res && res.user) { resetLoginBtn(); }
  }).catch(function (err) {
    var code = String((err && err.code) || "");
    var msg = String((err && err.message) || "");
    if (!code && !msg) return;
    lastAuthError = "로그인을 마치지 못했습니다.\n" + (code ? code + " — " + msg : msg) +
      "\n다시 눌러 주세요. 계속 되면 사파리에서 주소를 새로 열어 주세요.";
    setLoginMsg(lastAuthError, true);
  });

  auth.onAuthStateChanged(function (user) {
    if (!user) {
      appReady = false;
      resetLoginBtn();
      if (loginTimer) { clearTimeout(loginTimer); loginTimer = null; }
      if (blockState) {
        setGate(blockState.state, blockState.msg, blockState.small);
        return;
      }
      setGate("login", lastAuthError || "허용된 테크민턴 계정으로만 열립니다.", loginSmall());
      return;
    }
    lastAuthError = "";
    blockState = null;
    resetLoginBtn();
    var email = String(user.email || "").toLowerCase();
    if (allowed.length && allowed.indexOf(email) < 0) {
      blockState = {
        state: "denied",
        msg: "허용되지 않은 계정입니다.\n" + (email || "이 계정") + " → 테크민턴 계정으로 다시 로그인해 주세요.",
        small: "아래 버튼을 누르고 테크민턴 계정(tjtechminton@gmail.com)을 고르세요." + verTag()
      };
      auth.signOut().catch(function () {});
      setGate(blockState.state, blockState.msg, blockState.small);
      return;
    }
    if (appReady) return;
    var seedPayload = getSeedPayload();
    if (seedPayload) { startWithSeed(user, seedPayload); return; }
    start(user);
  });

  /* ---------- 로그아웃 ---------- */
  window.doSignOut = function (e) {
    if (e && e.preventDefault) e.preventDefault();
    if (!window.confirm("로그아웃할까요?\n\n이 기기에 저장된 출석 자료는 지워지고, 다시 로그인하면 Firebase 에서 그대로 불러옵니다.")) return;
    try { LS.clearData(); } catch (err) {}
    auth.signOut().then(function () { location.reload(); });
  };

  /* ---------- 연결 상태 · 서비스 워커 ---------- */
  window.addEventListener("online", function () {
    if (netbar) netbar.hidden = true;
    try { LS.flushPending(); } catch (e) {}
  });
  window.addEventListener("offline", refreshFootStatus);

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("sw.js").catch(function () {});
    });
  }
})();
