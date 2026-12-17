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
            stop: st.stop || "",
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
    Object.keys(routes || {}).forEach(function (k) { window.SHUTTLE_ROUTES[k] = routes[k]; });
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
    if (LS.selfRecentAny(1600)) return;                 // 내가 쓴 값이 되돌아온 것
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

  /* ---------- 구글 로그인 ---------- */
  gateBtn.addEventListener("click", function () {
    var mode = gate.dataset.mode || "login";
    if (mode === "loading") return;
    if (mode === "error") { location.reload(); return; }
    gateBtn.disabled = true;
    gateBtn.textContent = "이동 중…";
    gateMsg.textContent = "";
    auth.signInWithRedirect(provider).catch(function (err) {
      gateBtn.disabled = false;
      gateBtn.textContent = "테크민턴 계정으로 로그인";
      gateMsg.className = "gate-msg err";
      gateMsg.textContent = "로그인하지 못했습니다. " + ((err && err.message) || "");
    });
  });

  auth.getRedirectResult().catch(function (err) {
    if (!err) return;
    gateMsg.className = "gate-msg err";
    gateMsg.textContent = "로그인을 마치지 못했습니다. " + ((err && (err.message || err.code)) || "");
  });

  auth.onAuthStateChanged(function (user) {
    if (!user) {
      appReady = false;
      setGate("login", "허용된 테크민턴 계정으로만 열립니다.",
        "처음 한 번만 로그인하면 이 기기에서는 다시 묻지 않습니다.");
      return;
    }
    var email = String(user.email || "").toLowerCase();
    if (allowed.length && allowed.indexOf(email) < 0) {
      auth.signOut();
      setGate("denied", "허용되지 않은 계정입니다.\n" + (email || "이 계정") + " → 테크민턴 계정으로 다시 로그인해 주세요.", "");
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
    return u.getIdToken(!!force);
  }

  function postSheet(url, payload, force, noCors) {
    return getIdToken(force).then(function (token) {
      var body = Object.assign({}, payload, { action: "sync", idToken: token });
      var opt = {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(body)
      };
      if (noCors) opt.mode = "no-cors";
      return fetch(url, opt).then(function (r) {
        if (noCors) return { ok: null, nocors: true };
        return r.json().catch(function () { return { ok: false, code: "bad_json", message: "시트 서버 응답을 읽지 못했습니다" }; })
          .then(function (res) {
            if (res && res.code === "auth" && !force) return postSheet(url, payload, true, false);
            return res;
          });
      });
    });
  }

  window.sendToSheet = function (e) {
    if (e && e.preventDefault) e.preventDefault();
    var url = String(window.APPS_SCRIPT_URL || "").trim();
    var btn = $("sheetSendBtn"), info = $("sheetInfo");
    if (!url) {
      toast("시트 직통 연동이 아직 설정되지 않았습니다. Apps Script 배포 주소를 firebase-config.js 의 APPS_SCRIPT_URL 에 넣으면 이 버튼이 바로 동작합니다.", true);
      return;
    }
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
        if (res.date === todayStr() && Array.isArray(res.present)) {
          db.ref("league_state/techminton_league_today_att").set({
            date: res.date,
            updatedAt: new Date().toISOString(),
            present: res.present
          }).catch(function () {});
        }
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
