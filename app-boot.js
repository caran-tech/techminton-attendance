/*!
 * app-boot.js — 로그인 게이트 · 원생 명단 로드 · 부팅 · 시트 보내기
 *
 * 화면(index.html)은 미니앱 그대로이고, 이 파일이 그 앞뒤를 맡는다.
 *   ① 구글 로그인(허용 계정만) → ② attendance/roster 를 RTDB 에서 읽어 화면 명단 채우기
 *   → ③ 오늘·어제·고정 이동(perm)·변경 이력(log) 스냅숏을 받은 뒤 boot() 호출
 * 로그인 전에는 원생 이름·노선이 한 줄도 화면에 나오지 않는다.
 */
(function () {
  "use strict";

  var cfg = window.FIREBASE_CONFIG || {};
  var allowed = (window.ALLOWED_EMAILS || []).map(function (e) { return String(e).toLowerCase(); });
  var $ = function (id) { return document.getElementById(id); };

  var gate = $("gate"), gateBtn = $("gateBtn"), gateMsg = $("gateMsg"), gateSmall = $("gateSmall");
  var appEl = $("app"), netbar = $("netbar"), toastEl = $("toast");
  var appReady = false;
  var autoSheetArmed = false;      // boot() 가 끝난 뒤에만 자동 시트 전송을 건다(v1.0.22)
  var toastTimer = null;
  var auth = null, db = null;

  /* ---------- 작은 도우미 ---------- */
  function pad(n) { return String(n).padStart(2, "0"); }
  function todayStr() {
    var d = new Date();
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }
  function yesterdayStr() {
    var d = new Date(Date.now() - 86400000);
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }
  function toast(text, warn) {
    if (!toastEl) return;
    toastEl.textContent = text;
    toastEl.hidden = false;
    toastEl.className = warn ? "warn" : "";
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.hidden = true; }, warn ? 7000 : 4000);
  }

  function setGate(state, msg, small) {
    if (!gate) return;
    if (state === "hide") { gate.classList.add("hide"); return; }
    gate.classList.remove("hide");
    appEl.style.display = "none";
    gate.dataset.mode = state;
    gateBtn.disabled = (state === "loading");
    gateBtn.textContent = state === "login" ? "테크민턴 계정으로 로그인" : (state === "loading" ? "불러오는 중…" : "다시 시도");
    gateMsg.textContent = msg || "";
    gateMsg.className = "gate-msg" + (state === "denied" || state === "error" ? " err" : "");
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

  /* ---------- 원생 명단 ---------- */
  // 정류장 표시 이름 통일 (2026-12-18): RTDB 에 남아 있는 옛 이름도 불러온 직후 같은 이름으로 맞춘다.
  //   매천센트럴파크상가 / 매천센트럴파크정문 / 매천센트럴파크 정문 앞 → 매천센트럴파크 정문 앞
  //   협성휴포레 / 협성휴포레 키즈스테이션 → 협성휴포레 키즈스테이션
  //   대백인터빌 102동 / 대백인터빌 103동 / 대백인터빌 → 대백인터빌
  // sh:st:·sh:mk: 키는 정류장 번호(idx) 기준이라 기존 기록에는 영향이 없다.
  function normalizeStopName(name) {
    var s = String(name == null ? "" : name).trim();
    if (s.indexOf("매천센트럴파크") === 0) return "매천센트럴파크 정문 앞";
    if (s.indexOf("협성휴포레") === 0) return "협성휴포레 키즈스테이션";
    if (s.indexOf("대백인터빌") === 0) return "대백인터빌";
    return name == null ? "" : String(name);
  }
  function normalizeItems(v) {
    if (!v) return [];
    var arr = Array.isArray(v) ? v : Object.keys(v).sort(function (a, b) { return a - b; }).map(function (k) { return v[k]; });
    return arr.map(function (it) {
      if (it && typeof it === "object") {
        var o = { name: it.name };
        if (it.flex) o.flex = it.flex;
        return o;
      }
      return it;
    }).filter(function (it) { return it && (typeof it === "string" || it.name); });
  }
  function normalizeRoutes(raw) {
    var out = {};
    Object.keys(raw || {}).forEach(function (day) {
      var d = raw[day] || {}, dd = {};
      Object.keys(d).forEach(function (sess) {
        var stops = d[sess];
        if (!stops) return;
        var arr = Array.isArray(stops) ? stops : Object.keys(stops).sort(function (a, b) { return a - b; }).map(function (k) { return stops[k]; });
        dd[sess] = arr.filter(Boolean).map(function (st) {
          return {
            time: st.time || "",
            stop: normalizeStopName(st.stop || ""),
            drop: normalizeItems(st.drop),
            pick: normalizeItems(st.pick)
          };
        });
      });
      out[day] = dd;
    });
    return out;
  }
  function applyRoster(students, routes) {
    window.STUDENTS.length = 0;
    (students || []).forEach(function (s) { if (s && s.id) window.STUDENTS.push(s); });
    Object.keys(window.SHUTTLE_ROUTES).forEach(function (k) { delete window.SHUTTLE_ROUTES[k]; });
    Object.keys(routes || {}).forEach(function (k) {
      var day = routes[k] || {}, fixed = {};
      Object.keys(day).forEach(function (sess) {
        var stops = day[sess];
        if (!Array.isArray(stops)) { fixed[sess] = stops; return; }
        fixed[sess] = stops.map(function (st) {
          var copy = {};
          Object.keys(st || {}).forEach(function (f) { copy[f] = st[f]; });
          copy.stop = normalizeStopName(copy.stop);
          return copy;
        });
      });
      window.SHUTTLE_ROUTES[k] = fixed;
    });
  }
  function loadRoster() {
    return db.ref("attendance/roster").once("value").then(function (snap) {
      var r = snap.val() || {};
      var map = r.students || {};
      var meta = r.meta || {};
      var list = Array.isArray(meta.order) && meta.order.length
        ? meta.order.map(function (id) { return map[id]; }).filter(Boolean)
        : Object.keys(map).map(function (k) { return map[k]; });
      var routes = normalizeRoutes(r.routes || {});
      applyRoster(list, routes);
      LS.setRoster(list, routes);
      return list.length > 0;
    }).catch(function (err) {
      // 오프라인·규칙 문제로 못 받으면 이 기기에 남아 있던 명단으로 연다
      var cached = LS.cachedRoster();
      if (!cached) throw err;
      applyRoster(cached.students, cached.routes);
      return true;
    });
  }

  /* ---------- 로그인 → 부팅 ---------- */
  function openApp(user) {
    if (appReady) return;
    appReady = true;
    setGate("hide");
    appEl.style.display = "block";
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
    autoSheetArmed = true;                             // 첫 화면 준비 후부터 변경을 자동 전송으로 모은다
    refreshFootStatus();
  }

  function start(user) {
    setGate("loading", "출석부를 불러오는 중…", "처음 한 번만 로그인하면 이 기기에서는 다시 묻지 않습니다.");
    LS.attach(db);
    LS.onChange(onRemoteChange);
    LS.onStatus(onPendingChange);
    loadRoster()
      .then(function (ok) {
        if (!ok) throw new Error("원생 명단이 비어 있습니다");
        return LS.ensurePerm();
      })
      .then(function () { return LS.ensureLog(); })
      .then(function () {
        return Promise.all([LS.ensureDate(todayStr()), LS.ensureDate(yesterdayStr())]);
      })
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

  /* ---------- 다른 기기 변경 → 다시 그리기 ---------- */
  function onRemoteChange(info) {
    if (!appReady) return;
    if (info && info.external === false) return;      // 내가 쓴 값의 메아리만 왔다
    var cur = (typeof currentDate !== "undefined") ? currentDate : "";
    var tab = (typeof activeTab !== "undefined") ? activeTab : "";
    if (info && info.date && info.date !== cur && tab !== "monthly") return;
    try {
      if (tab === "shuttle") renderShuttle();
      else if (tab === "today") renderToday();
      else if (tab === "monthly") renderMonthly();
      else if (tab === "history") renderTimeline();
    } catch (e) { /* 그리는 중 오류는 앱을 멈추지 않는다 */ }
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
   * 사이트 도메인(caran-tech.github.io)과 다른 것으로 보고 막는다.
   * 그래서 signInWithRedirect 로 돌아오면 로그인 상태가 풀려 '로그인 화면만 되풀이'된다.
   * → 기본은 같은 창에서 끝나는 signInWithPopup, 팝업을 못 쓰는 경우에만 리다이렉트.
   */
  var signingIn = false;
  var loginTimer = null;
  var lastAuthError = "";   // onAuthStateChanged(null) 이 지워 버리지 않도록 따로 들고 있는다
  var blockState = null;     // 허용되지 않은 계정 등 — 로그아웃 뒤에도 문구를 유지한다

  function isIOS() {
    var ua = navigator.userAgent || "";
    if (/iPad|iPhone|iPod/.test(ua)) return true;
    return navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  }
  function isStandalone() {
    if (window.navigator.standalone === true) return true;   // iOS 홈화면 앱
    try { return !!(window.matchMedia && window.matchMedia("(display-mode: standalone)").matches); }
    catch (e) { return false; }
  }
  // 카카오톡·네이버·인스타그램 등 인앱 브라우저 — 구글이 로그인 자체를 거절한다(disallowed_useragent)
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

  // 리다이렉트 폴백 — 팝업을 쓸 수 없을 때만(팝업 차단·미지원 환경)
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
      // 성공하면 onAuthStateChanged 가 이어서 앱을 연다
      if (res && res.user) { resetLoginBtn(); }
    }).catch(function (err) {
      var code = String((err && err.code) || "");
      var msg = String((err && err.message) || "");
      var body = code + " " + msg;

      // 팝업 자체를 못 여는 환경 → 리다이렉트로 한 번만 넘긴다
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

    // 홈화면 앱(standalone)도 먼저 팝업을 시도한다.
    // iOS standalone 에서 리다이렉트는 authDomain(firebaseapp.com) 저장소가 격리돼
    // 돌아와도 세션이 유지되지 않아 '로그인 화면 반복'이 된다(2026-12-18).
    // 팝업을 못 여는 환경에서만 아래 popupLogin 안에서 리다이렉트로 넘긴다.
    popupLogin();

    // 어느 쪽도 응답이 없을 때 버튼이 잠긴 채로 남지 않게 하는 안전장치
    if (loginTimer) clearTimeout(loginTimer);
    loginTimer = setTimeout(function () {
      if (!signingIn || appReady) return;
      if (auth.currentUser) return;
      resetLoginBtn();
      setLoginMsg("로그인 창에서 마무리하지 못했습니다. 다시 눌러 주세요.\n(응답 없음 · " + (isIOS() ? "iOS" : "브라우저") + ")", true);
    }, 90000);
  });

  // 팝업을 닫았는데 SDK 가 계속 기다리는 경우 — 창으로 돌아오면 버튼을 풀어 준다(무반응 방지)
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

  // 리다이렉트로 돌아온 경우의 결과(폴백으로 간 경우에만 의미가 있다)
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
      if (blockState) {                       // 허용되지 않은 계정 안내를 지우지 않는다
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
    start(user);
  });

  /* ---------- 로그아웃 ---------- */
  window.doSignOut = function (e) {
    if (e && e.preventDefault) e.preventDefault();
    if (!window.confirm("로그아웃할까요?\n\n이 기기에 저장된 출석 자료는 지워지고, 다시 로그인하면 Firebase 에서 그대로 불러옵니다.")) return;
    try {
      if (typeof flushAllPendingLogs === "function") flushAllPendingLogs();
    } catch (err) {}
    LS.clearData();
    auth.signOut().then(function () { location.reload(); });
  };

  /* ---------- 📤 시트 보내기 ---------- */
  function getIdToken(force) {
    var u = auth.currentUser;
    if (!u) return Promise.reject(new Error("로그인이 필요합니다"));
    return u.getIdToken(!!force).then(function (token) {
      if (token) lastSheetToken = token;
      return token;
    });
  }

  function postSheet(url, payload, force, noCors, keepalive) {
    return getIdToken(force).then(function (token) {
      var body = Object.assign({}, payload, { action: "sync", idToken: token });
      var opt = {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(body)
      };
      if (noCors) opt.mode = "no-cors";
      if (keepalive) opt.keepalive = true;           // 화면을 떠나는 중에도 요청이 끊기지 않게
      return fetch(url, opt).then(function (r) {
        if (noCors) return { ok: null, nocors: true };
        return r.json().catch(function () { return { ok: false, code: "bad_json", message: "시트 서버 응답을 읽지 못했습니다" }; })
          .then(function (res) {
            if (res && res.code === "auth" && !force) return postSheet(url, payload, true, noCors, keepalive);
            return res;
          });
      });
    });
  }

  // 시트 반영 성공 시 오늘 출석 스냅숏을 리그·대회 앱용으로 올린다(수동·자동 공통).
  function applyLeagueToday(res) {
    if (res && res.date === todayStr() && Array.isArray(res.present)) {
      db.ref("league_state/techminton_league_today_att").set({
        date: res.date,
        updatedAt: new Date().toISOString(),
        present: res.present
      }).catch(function () {});
    }
  }

  window.sendToSheet = function (e) {
    if (e && e.preventDefault) e.preventDefault();
    var url = String(window.APPS_SCRIPT_URL || "").trim();
    var btn = $("sheetSendBtn"), info = $("sheetInfo");
    if (!url) {
      toast("시트 직통 연동이 아직 설정되지 않았습니다. Apps Script 배포 주소를 firebase-config.js 의 APPS_SCRIPT_URL 에 넣으면 이 버튼이 바로 동작합니다.", true);
      return;
    }
    // 수동으로 보내면 대기 중인 자동 전송은 취소한다(같은 날짜 값을 바로 보내므로).
    if (autoSheetTimer) { clearTimeout(autoSheetTimer); autoSheetTimer = null; }
    autoSheetDate = "";
    var dateStr = (typeof currentDate !== "undefined") ? currentDate : todayStr();
    var payload;
    try {
      payload = window.attSheetPayload(dateStr);
    } catch (err) {
      toast("보낼 값을 만들지 못했습니다: " + (err && err.message), true);
      return;
    }
    if (!payload.roster.length) { toast("원생 명단을 아직 불러오지 못했습니다.", true); return; }

    var label = btn ? btn.textContent : "";
    if (btn) { btn.textContent = "보내는 중…"; btn.classList.add("busy"); }
    if (info) info.textContent = "";

    postSheet(url, payload, false, false)
      .then(function (res) {
        if (!res || res.nocors) {
          toast("시트로 보냈지만 결과를 확인할 수 없습니다(브라우저 보안). 시트를 열어 확인해 주세요.", true);
          return;
        }
        if (res.ok !== true) throw new Error(res.message || "시트가 요청을 거절했습니다");
        var sec = res.ms ? Math.round(res.ms / 100) / 10 : 0;
        var parts = ["시트 반영 " + (res.changed | 0) + "칸"];
        if (res.same) parts.push("같은 값 " + res.same);
        if (res.green) parts.push("보강녹색 " + res.green);
        if (sec) parts.push(sec + "초");
        if (res.unmatched && res.unmatched.length) parts.push("못 찾음 " + res.unmatched.length + "명");
        if (res.protected && res.protected.length) parts.push("사람이 쓴 칸 " + res.protected.length + "개 유지");
        var msg = parts.join(" · ");
        var now = new Date();
        if (info) info.textContent = pad(now.getHours()) + ":" + pad(now.getMinutes()) + " " + msg;
        toast(msg, false);
        applyLeagueToday(res);
      })
      .catch(function (err) {
        var text = (err && err.message) || String(err);
        if (/Failed to fetch|NetworkError|Load failed/i.test(text)) {
          // 브라우저가 응답을 못 읽는 경우(CORS) — 서버에는 도착했을 수 있어 한 번 더 보낸다
          postSheet(url, payload, false, true).then(function () {
            toast("시트로 보냈지만 결과를 확인할 수 없습니다. 시트를 열어 확인해 주세요.", true);
          }).catch(function () {
            toast("시트 서버에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.", true);
          });
          return;
        }
        toast("시트에 반영하지 못했습니다: " + text, true);
        if (/로그인|auth/i.test(text) || /auth/.test((err && err.code) || "")) {
          toast("로그인이 만료되었습니다. 로그아웃 후 다시 로그인해 주세요.", true);
        }
      })
      .then(function () {
        if (btn) { btn.textContent = label; btn.classList.remove("busy"); }
      });
  };

  /* ---------- 자동 시트 전송 (v1.0.22, 2026-12-21) ----------
   * 출석·보강·차량↔출석 연동처럼 시트로 보낼 값(att:*, makeup:*)이 바뀌면
   * 4초 디바운스 뒤 '마지막 상태'만 Apps Script 로 자동 전송한다.
   *   · 연타(출석→결석→미체크) 중에는 타이머가 계속 밀려 중간 상태가 나가지 않는다
   *   · 날짜를 바꾸거나(setCurrentDate·shiftDate·goToday) 화면을 떠날 때
   *     (pagehide/visibilitychange) 대기 중인 전송이 있으면 그 날짜 payload 로 바로 보낸다
   *   · 수동 📤 시트 보내기 버튼과 상태 문구(sheetInfo)는 그대로 둔다
   */
  var AUTO_SHEET_DELAY_MS = 4000;
  var autoSheetTimer = null;
  var autoSheetDate = "";        // 디바운스 대기 중인 전송의 날짜("" 이면 대기 없음)
  var autoSheetSending = false;
  var autoSheetAgain = "";       // 보내는 중에 새 변경/밀린 전송이 생기면 그 날짜
  var lastSheetToken = "";       // pagehide 순간에 바로 보낼 때 쓰는 마지막 ID 토큰

  function sheetUrl() { return String(window.APPS_SCRIPT_URL || "").trim(); }
  function autoSheetRelevantKey(k) {
    k = String(k || "");
    return k.indexOf("att:") === 0 || k.indexOf("makeup:") === 0;
  }
  function autoSheetTimeHM() {
    var d = new Date();
    return pad(d.getHours()) + ":" + pad(d.getMinutes());
  }
  function autoSheetSchedule() {
    if (!appReady || !autoSheetArmed || !sheetUrl()) return;
    autoSheetDate = (typeof currentDate !== "undefined") ? currentDate : todayStr();
    if (autoSheetTimer) clearTimeout(autoSheetTimer);
    var info = $("sheetInfo");
    if (info && !autoSheetSending) info.textContent = "자동 전송 중…";
    autoSheetTimer = setTimeout(function () {
      autoSheetTimer = null;
      var d = autoSheetDate;
      autoSheetDate = "";
      if (!d) return;
      if (autoSheetSending) { autoSheetAgain = d; return; }
      autoSheetSend(d, false);
    }, AUTO_SHEET_DELAY_MS);
  }
  // 대기 중인 자동 전송을 기다리지 않고 바로 보낸다(날짜 변경·화면 이탈).
  function autoSheetFlush(reason) {
    if (!autoSheetDate && !autoSheetTimer) return;
    if (autoSheetTimer) { clearTimeout(autoSheetTimer); autoSheetTimer = null; }
    var d = autoSheetDate || ((typeof currentDate !== "undefined") ? currentDate : todayStr());
    autoSheetDate = "";
    if (autoSheetSending) { autoSheetAgain = d; return; }
    if (!autoSheetArmed || !sheetUrl()) return;
    autoSheetSend(d, reason === "unload");
  }
  window.attSheetAutoFlush = autoSheetFlush;

  function autoSheetSend(dateStr, unload) {
    var url = sheetUrl();
    if (!url) return;
    var info = $("sheetInfo");
    var payload;
    try { payload = window.attSheetPayload(dateStr); } catch (err) { return; }
    if (!payload.roster.length) return;
    autoSheetSending = true;
    if (info) info.textContent = "자동 전송 중…";
    // 화면을 떠나는 중(unload)이면서 마지막 토큰이 있으면 즉시 keepalive 요청으로 보낸다.
    var sendPromise;
    if (unload && lastSheetToken) {
      sendPromise = fetch(url, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(Object.assign({}, payload, { action: "sync", idToken: lastSheetToken })),
        keepalive: true
      }).then(function (r) { return r.json().catch(function () { return { ok: null, nocors: true }; }); });
    } else {
      sendPromise = postSheet(url, payload, false, false, !!unload);
    }
    sendPromise
      .then(function (res) {
        if (!res || res.nocors) {
          if (info) info.textContent = autoSheetTimeHM() + " 자동 전송됨 · 결과 확인 불가";
          return;
        }
        if (res.ok !== true) throw new Error(res.message || "시트가 요청을 거절했습니다");
        if (info) info.textContent = autoSheetTimeHM() + " 자동 반영됨 · " + (res.changed | 0) + "칸";
        applyLeagueToday(res);
      })
      .catch(function (err) {
        var text = (err && err.message) || String(err);
        if (info) info.textContent = "자동 반영 실패 · 📤 눌러 다시 보내기";
        toast("시트 자동 반영에 실패했습니다: " + text, true);
      })
      .then(function () {
        autoSheetSending = false;
        if (autoSheetAgain) {
          var next = autoSheetAgain;
          autoSheetAgain = "";
          autoSheetSend(next, false);
        }
      });
  }

  // LS 쓰기 가로채기 — 시트 payload 에 들어가는 키(att:*, makeup:*)가 실제로 바뀔 때만 자동 전송을 건다.
  // 차량 운행에서 결석/보강 연동으로 setSessStatus·setMakeupSessions 를 부를 때도 이 경로를 지난다.
  (function hookAutoSheetWrites() {
    var ls = window.LS;
    if (!ls || !ls.setItem || !ls.removeItem) return;
    var origSet = ls.setItem, origRemove = ls.removeItem;
    ls.setItem = function (k, v) {
      var before = ls.getItem(k);
      origSet.call(ls, k, v);
      if (ls.getItem(k) !== before && autoSheetRelevantKey(k)) autoSheetSchedule();
    };
    ls.removeItem = function (k) {
      var before = ls.getItem(k);
      origRemove.call(ls, k);
      if (before !== null && ls.getItem(k) === null && autoSheetRelevantKey(k)) autoSheetSchedule();
    };
  })();

  // 화면을 떠날 때 대기 중인 자동 전송을 그 날짜 payload 로 바로 보낸다.
  window.addEventListener("pagehide", function () { autoSheetFlush("unload"); });
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") autoSheetFlush("hidden");
  });

  window.copyMonthCsv = function (e) {
    if (e && e.preventDefault) e.preventDefault();
    var text;
    try { text = window.monthCsvText(); } catch (err) { toast("CSV 를 만들지 못했습니다", true); return; }
    var done = function () { toast("이번 달 출석 현황을 복사했습니다. 노션·문자에 붙여 넣으세요.", false); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () { toast("복사하지 못했습니다. CSV 파일로 저장해 주세요.", true); });
    } else {
      toast("이 브라우저에서는 복사를 지원하지 않습니다. CSV 파일로 저장해 주세요.", true);
    }
  };

  /* ---------- 연결 상태 · 서비스 워커 ---------- */
  window.addEventListener("online", function () {
    if (netbar) netbar.hidden = true;
    LS.flushPending();
  });
  window.addEventListener("offline", refreshFootStatus);

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("sw.js").catch(function () {});
    });
  }
})();
