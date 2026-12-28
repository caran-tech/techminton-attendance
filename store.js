/*!
 * store.js — 테크민턴 출석부 웹앱 저장층
 *
 * 화면 코드(index.html)의 `localStorage.*` 를 `LS.*` 로만 바꿔 두고, LS 가 두 곳을 함께 다룬다.
 *   ① 기기 캐시(localStorage) — 새로고침·비행기 모드에서도 화면이 바로 뜬다
 *   ② Firebase RTDB `attendance/` — 여러 기기가 1~2초 안에 같은 값을 본다
 *
 * 앱 키 하나 = RTDB 잎 하나
 *   `att:2026-12-17:<학생ID>:2`  →  `attendance/days/2026-12-17/attS/<학생ID>/2`
 *   `sh:st:2026-12-17:1:0:pick:홍길동4` → `attendance/days/2026-12-17/shuttle/st/1/0/pick/홍길동4`
 *   `ui:scroll:*` 는 기기 값이라 RTDB 로 보내지 않는다.
 * 설계 근거: work/att-webapp/02-rtdb-schema.md · 07-webapp-changes.md
 */
(function (global) {
  "use strict";

  var ROOT = "attendance";
  var raw = global.localStorage;

  /* ============================================================
     1. 키 ↔ RTDB 경로
     ============================================================ */
  var D = "(\\d{4}-\\d{2}-\\d{2})";
  var R = {
    attS:   new RegExp("^att:" + D + ":([^:]+):([1-3])$"),
    att:    new RegExp("^att:" + D + ":([^:]+)$"),
    makeup: new RegExp("^makeup:" + D + ":([^:]+)$"),
    mkSet:  new RegExp("^att:mkSet:" + D + ":([^:]+)$"),
    move:   new RegExp("^att:dayMove:" + D + ":([^:]+)$"),
    dayAdd: new RegExp("^att:dayAdd:" + D + ":([^:]+)$"),
    // 유동 학생(flex) 출석부 오늘만 이동 자동 플래그(v1.0.24) — 날짜 하루만(days 아래, 차량 노드)
    flexAuto: new RegExp("^sh:autoFlex:" + D + ":([^:]+)$"),
    shCell: new RegExp("^sh:(st|abs|auto|attToSh):" + D + ":([1-3]):(\\d+):(pick|drop):(.+)$"),
    shMk:   new RegExp("^sh:mk:" + D + ":([1-3]):(\\d+)$"),
    shFlex: new RegExp("^sh:flex:" + D + "$"),
    autoAtt:new RegExp("^sh:autoAtt:" + D + ":([^:]+)(?::([1-3]))?$"),
    autoMk: new RegExp("^sh:autoAttMk:" + D + ":([^:]+)$"),
    mkToSh: new RegExp("^sh:attMkToSh:" + D + ":([^:]+)$"),
    permAtt:new RegExp("^att:perm(Add|Del):([월화수목금토일]):(.+)$"),
    permSh: new RegExp("^sh:(perm|rm):([월화수목금토일]):([1-3]):(\\d+)$"),
    // 차량 칩 순서(요일·부·정류장·승하차마다 이름 배열 JSON) — 매주 유지되므로 perm 아래에 둔다
    shOrder:new RegExp("^sh:order:([월화수목금토일]):([1-3]):(\\d+):(pick|drop)$"),
    // 차량 정류장 순서·시간 변경(v1.0.17) — 날짜 하루만(days 아래) / 요일별 매주 고정(perm 아래)
    shRouteDay: new RegExp("^sh:route:day:" + D + ":([1-3])$"),
    shRouteEff: new RegExp("^sh:route:eff:([월화수목금토일]):([1-3])$")
  };

  // RTDB 키에 쓸 수 없는 문자(. # $ [ ] /)는 %XX 로 바꿔 넣는다(실제 이름에는 없음).
  function enc(seg) {
    return String(seg).replace(/[.#$\[\]\/]/g, function (c) {
      return "%" + ("0" + c.charCodeAt(0).toString(16).toUpperCase()).slice(-2);
    });
  }
  function dec(seg) {
    return String(seg).replace(/%([0-9A-Fa-f]{2})/g, function (_, h) {
      return String.fromCharCode(parseInt(h, 16));
    });
  }

  function pathForKey(k) {
    var m;
    if ((m = R.attS.exec(k)))    return ["days", m[1], "attS", enc(m[2]), m[3]];
    if ((m = R.att.exec(k)))     return ["days", m[1], "att", enc(m[2])];
    if ((m = R.makeup.exec(k)))  return ["days", m[1], "makeup", enc(m[2])];
    if ((m = R.mkSet.exec(k)))   return ["days", m[1], "mkSet", enc(m[2])];
    if ((m = R.move.exec(k)))    return ["days", m[1], "dayMove", enc(m[2])];
    if ((m = R.dayAdd.exec(k)))  return ["days", m[1], "dayAdd", enc(m[2])];
    if ((m = R.flexAuto.exec(k))) return ["days", m[1], "shuttle", "autoFlex", enc(m[2])];
    if ((m = R.shCell.exec(k)))  return ["days", m[2], "shuttle", m[1], m[3], m[4], m[5], enc(m[6])];
    if ((m = R.shMk.exec(k)))    return ["days", m[1], "shuttle", "mk", m[2], m[3]];
    if ((m = R.shFlex.exec(k)))  return ["days", m[1], "shuttle", "flex"];
    if ((m = R.autoAtt.exec(k))) return ["days", m[1], "shuttle", "autoAtt", enc(m[2])].concat(m[3] ? [m[3]] : []);
    if ((m = R.autoMk.exec(k)))  return ["days", m[1], "shuttle", "autoAttMk", enc(m[2])];
    if ((m = R.mkToSh.exec(k)))  return ["days", m[1], "shuttle", "attMkToSh", enc(m[2])];
    if ((m = R.permAtt.exec(k))) return ["perm", "att", m[2], enc(m[3]), m[1] === "Add" ? "add" : "del"];
    if ((m = R.permSh.exec(k)))  return ["perm", "shuttle", m[2], m[3], m[4], m[1]];
    if ((m = R.shOrder.exec(k)))  return ["perm", "shuttle", m[1], m[2], m[3], "order", m[4]];
    if ((m = R.shRouteDay.exec(k))) return ["days", m[1], "shuttle", "routeDay", m[2]];
    if ((m = R.shRouteEff.exec(k))) return ["perm", "shuttle", m[1], m[2], "routeEff"];
    if (k === "log:timeline")    return ["log", "timeline"];
    return null;
  }

  function keyForPath(p) {
    var n = p.length;
    if (p[0] === "days" && n >= 3) {
      var d = p[1], kind = p[2];
      if (kind === "attS")    return n === 5 ? "att:" + d + ":" + dec(p[3]) + ":" + p[4] : null;
      if (kind === "att")     return n === 4 ? "att:" + d + ":" + dec(p[3]) : null;
      if (kind === "makeup")  return n === 4 ? "makeup:" + d + ":" + dec(p[3]) : null;
      if (kind === "mkSet")   return n === 4 ? "att:mkSet:" + d + ":" + dec(p[3]) : null;
      if (kind === "dayMove") return n === 4 ? "att:dayMove:" + d + ":" + dec(p[3]) : null;
      if (kind === "dayAdd")  return n === 4 ? "att:dayAdd:" + d + ":" + dec(p[3]) : null;
      if (kind === "shuttle" && n >= 4) {
        var sub = p[3];
        if (sub === "st" || sub === "abs" || sub === "auto" || sub === "attToSh") {
          return n === 8 ? "sh:" + sub + ":" + d + ":" + p[4] + ":" + p[5] + ":" + p[6] + ":" + dec(p[7]) : null;
        }
        if (sub === "mk")        return n === 6 ? "sh:mk:" + d + ":" + p[4] + ":" + p[5] : null;
        if (sub === "routeDay")  return n === 5 ? "sh:route:day:" + d + ":" + p[4] : null;
        if (sub === "flex")      return n === 4 ? "sh:flex:" + d : null;
        if (sub === "autoFlex")  return n === 5 ? "sh:autoFlex:" + d + ":" + dec(p[4]) : null;
        if (sub === "autoAtt")   return n === 5 ? "sh:autoAtt:" + d + ":" + dec(p[4])
                                 : n === 6 ? "sh:autoAtt:" + d + ":" + dec(p[4]) + ":" + p[5] : null;
        if (sub === "autoAttMk") return n === 5 ? "sh:autoAttMk:" + d + ":" + dec(p[4]) : null;
        if (sub === "attMkToSh") return n === 5 ? "sh:attMkToSh:" + d + ":" + dec(p[4]) : null;
      }
      return null;
    }
    if (p[0] === "perm" && n >= 3) {
      if (p[1] === "att")     return n === 5 ? "att:perm" + (p[4] === "add" ? "Add" : "Del") + ":" + p[2] + ":" + dec(p[3]) : null;
      if (p[1] === "shuttle") {
        if (n === 5 && p[4] === "routeEff") return "sh:route:eff:" + p[2] + ":" + p[3];
        if (n === 6 && (p[5] === "perm" || p[5] === "rm")) return "sh:" + p[5] + ":" + p[2] + ":" + p[3] + ":" + p[4];
        if (n === 7 && p[5] === "order") return "sh:order:" + p[2] + ":" + p[3] + ":" + p[4] + ":" + p[6];
        return null;
      }
    }
    return null;
  }

  // RTDB 에서는 배열/객체 통째로 두는 키(값이 문자열이 아니어도 잎으로 취급)
  var OBJECT_LEAF = /^(sh:mk:|sh:perm:|sh:rm:|sh:order:|sh:route:day:|sh:route:eff:|att:perm(Add|Del):|att:mkSet:|sh:attMkToSh:)/;
  var SKIP_SYNC = /^ui:scroll:/;                 // 기기 값
  var LOCAL_ONLY = /^(roster:|pending:|sync:)/;  // 이 기기에만

  function toRemote(k, v) {
    if (v === null || v === undefined) return null;
    var s = String(v);
    if (OBJECT_LEAF.test(k) || k === "log:timeline") {
      try { return JSON.parse(s); } catch (e) { return s; }
    }
    return s;
  }
  function toLocal(k, v) {
    if (v === null || v === undefined) return "";
    if (typeof v === "object") return JSON.stringify(v);
    return String(v);
  }

  /* ============================================================
     2. 캐시 (앱 키 → 문자열)
     ============================================================ */
  var cache = Object.create(null);
  var keyList = null;
  var dateKeys = Object.create(null);    // 날짜 → 그 날짜 스냅숏의 키 집합
  var loadedDates = Object.create(null);
  var datePromises = Object.create(null);
  var loadedMonths = Object.create(null);
  var monthPromises = Object.create(null);
  var permLoaded = false;

  function invalidate() { keyList = null; }

  function cacheSet(k, v) {
    if (cache[k] === v) return false;
    cache[k] = v;
    try { raw.setItem(k, v); } catch (e) { /* 용량 초과 등 — 메모리 캐시로 계속 */ }
    invalidate();
    return true;
  }
  function cacheDel(k) {
    if (!(k in cache)) return false;
    delete cache[k];
    try { raw.removeItem(k); } catch (e) {}
    invalidate();
    return true;
  }

  // 새로고침 직후 바로 그리기 위한 첫 화면: 기기에 남아 있던 값
  (function loadFromDisk() {
    try {
      for (var i = 0; i < raw.length; i++) {
        var k = raw.key(i);
        if (!k) continue;
        var v = raw.getItem(k);
        if (v !== null) cache[k] = v;
      }
    } catch (e) {}
  })();

  /* ============================================================
     3. Firebase 연결 · 구독
     ============================================================ */
  var db = null;
  var queue = Object.create(null);       // path → 값(null 이면 삭제)
  var queueTimer = null;
  var pending = Object.create(null);     // 저장 실패로 남은 쓰기
  var selfWrite = Object.create(null);   // path → 시각 (내가 쓴 값의 메아리 무시용)
  var ready = false;
  var changeHandler = null;
  var statusHandler = null;
  var notifyTimer = null;
  var notifyDate = null;
  var permRef = null, logRef = null;

  function status() {
    var n = Object.keys(pending).length;
    if (statusHandler) statusHandler(n > 0, n);
  }

  function savePending() {
    try {
      var o = {};
      Object.keys(pending).forEach(function (p) { o[p] = pending[p]; });
      raw.setItem("pending:writes", JSON.stringify(o));
    } catch (e) {}
  }
  (function loadPending() {
    try {
      var s = raw.getItem("pending:writes");
      if (!s) return;
      var o = JSON.parse(s);
      Object.keys(o || {}).forEach(function (p) { pending[p] = o[p]; });
    } catch (e) {}
  })();

  function attach(database) {
    db = database;
    // 연결이 돌아오면 못 보낸 쓰기를 다시 보낸다.
    db.ref(".info/connected").on("value", function (snap) {
      if (!snap.val()) { status(); return; }
      Object.keys(pending).forEach(function (p) { queue[p] = pending[p]; });
      flush();
      status();
    });
  }

  function markSelf(path) { selfWrite[path] = Date.now(); }
  function selfRecent(path, ms) {
    var t = selfWrite[path];
    return t && (Date.now() - t) < (ms || 4000);
  }
  function selfRecentAny(ms) {
    var now = Date.now();
    var hit = false;
    Object.keys(selfWrite).forEach(function (p) {
      if (now - selfWrite[p] < (ms || 1500)) hit = true;
    });
    return hit;
  }

  /* ---------- 스냅숏 → 캐시 ---------- */
  // RTDB 는 0부터 빈틈없는 숫자 키를 배열로 돌려준다(정류장 번호 0,1,2 …).
  // 그래서 배열·객체 모두 한 단계씩 내려가고, 배열이 통째로 값인 키(sh:mk·att:permAdd …)만 잎으로 본다.
  function fillPath(p, v, out) {
    if (v === null || v === undefined) return;   // 배열 틈의 빈 자리(null)는 없는 노드다
    var k = keyForPath(p);
    var objLeaf = k && (OBJECT_LEAF.test(k) || k === "log:timeline");
    if (v !== null && typeof v === "object" && !objLeaf) {
      var segs = Array.isArray(v)
        ? v.map(function (_, i) { return String(i); })
        : Object.keys(v);
      segs.forEach(function (seg) { fillPath(p.concat([seg]), v[seg], out); });
      return;
    }
    if (k) out[k] = toLocal(k, v);
  }

  function selfRecentKey(k) {
    var p = pathForKey(k);
    return !!(p && selfRecent("/" + p.join("/")));
  }

  // 날짜 노드 하나를 캐시에 반영하고, 바뀐 키 목록을 돌려준다.
  function applyDate(date, node) {
    var out = Object.create(null);
    if (node) fillPath(["days", date], node, out);
    var changed = [];
    var set = Object.create(null);
    Object.keys(out).forEach(function (k) {
      set[k] = 1;
      if (cache[k] !== out[k]) { cacheSet(k, out[k]); changed.push(k); }
    });
    var prev = dateKeys[date];
    if (prev) {
      Object.keys(prev).forEach(function (k) {
        if (k in set) return;
        // 내가 방금 쓴 값은 서버 메아리가 늦어도 지우지 않는다
        if (selfRecentKey(k)) { set[k] = 1; return; }
        if (cacheDel(k)) changed.push(k);
      });
    }
    dateKeys[date] = set;
    return changed;
  }

  function applyPerm(node) {
    var out = Object.create(null);
    if (node) fillPath(["perm"], node, out);
    var changed = [];
    Object.keys(out).forEach(function (k) {
      if (cache[k] !== out[k]) { cacheSet(k, out[k]); changed.push(k); }
    });
    // 서버에서 사라진 perm 키 정리
    Object.keys(cache).forEach(function (k) {
      if (!(k in out) && pathForKey(k) && pathForKey(k)[0] === "perm") { if (cacheDel(k)) changed.push(k); }
    });
    return changed;
  }

  function applyLog(node) {
    var arr = [];
    if (node) {
      Object.keys(node).sort().forEach(function (key) { arr.push(node[key]); });
    }
    var val = JSON.stringify(arr);
    if (cache["log:timeline"] === val) return [];
    cacheSet("log:timeline", val);
    return ["log:timeline"];
  }

  var notifyExternal = false;
  // external = 다른 기기가 바꾼 값이 섞여 있다(내가 쓴 값의 메아리만 있으면 다시 그리지 않는다)
  function scheduleNotify(date, external) {
    notifyDate = date || notifyDate;
    notifyExternal = notifyExternal || !!external;
    if (notifyTimer) return;
    notifyTimer = setTimeout(function () {
      notifyTimer = null;
      var d = notifyDate, ext = notifyExternal;
      notifyDate = null; notifyExternal = false;
      if (changeHandler) changeHandler({ date: d, external: ext });
    }, 150);
  }
  function anyExternal(keys) {
    for (var i = 0; i < keys.length; i++) { if (!selfRecentKey(keys[i])) return true; }
    return false;
  }

  /* ---------- 날짜/월 구독 ---------- */
  function ensureDate(date) {
    if (loadedDates[date]) return Promise.resolve(true);
    if (datePromises[date]) return datePromises[date];
    if (!db) { loadedDates[date] = true; return Promise.resolve(false); }   // 기기 캐시에 있는 값으로 그린다
    datePromises[date] = new Promise(function (resolve) {
      var ref = db.ref(ROOT + "/days/" + date);
      var settled = false;
      var handler = ref.on("value", function (snap) {
        var changed = applyDate(date, snap.val());
        loadedDates[date] = true;
        if (!settled) { settled = true; resolve(true); }
        if (changed.length) scheduleNotify(date, anyExternal(changed));
      }, function () {
        // 규칙 거부·네트워크 실패 — 기기에 있던 값으로 계속 쓴다
        loadedDates[date] = true;
        if (!settled) { settled = true; resolve(false); }
        try { ref.off("value", handler); } catch (e) {}
        scheduleNotify(date, true);
      });
    });
    return datePromises[date];
  }

  function ensureMonth(month) {
    if (loadedMonths[month]) return Promise.resolve(true);
    if (monthPromises[month]) return monthPromises[month];
    if (!db) { loadedMonths[month] = true; return Promise.resolve(false); }
    monthPromises[month] = db.ref(ROOT + "/days")
      .orderByKey().startAt(month + "-01").endAt(month + "-31")
      .once("value").then(function (snap) {
        var days = snap.val() || {};
        Object.keys(days).forEach(function (d) {
          applyDate(d, days[d]);
          loadedDates[d] = true;
        });
        loadedMonths[month] = true;
        return true;
      }).catch(function () {
        loadedMonths[month] = true;
        return false;
      });
    return monthPromises[month];
  }

  function ensurePerm() {
    if (permLoaded || !db) return Promise.resolve(permLoaded);
    permLoaded = true;
    permRef = db.ref(ROOT + "/perm");
    return new Promise(function (resolve) {
      var settled = false;
      permRef.on("value", function (snap) {
        var changed = applyPerm(snap.val());
        if (!settled) { settled = true; resolve(true); }
        if (changed.length) scheduleNotify(null, anyExternal(changed));
      }, function () {
        if (!settled) { settled = true; resolve(false); }
      });
    });
  }

  function ensureLog() {
    if (logRef || !db) return Promise.resolve(false);
    logRef = db.ref(ROOT + "/log/timeline").limitToLast(500);
    return new Promise(function (resolve) {
      var settled = false;
      logRef.on("value", function (snap) {
        var changed = applyLog(snap.val());
        if (!settled) { settled = true; resolve(true); }
        if (changed.length) scheduleNotify(null, anyExternal(changed));
      }, function () {
        if (!settled) { settled = true; resolve(false); }
      });
    });
  }

  /* ---------- 쓰기 ---------- */
  function schedule() {
    if (queueTimer) return;
    queueTimer = setTimeout(flush, 120);
  }

  function flush() {
    if (queueTimer) { clearTimeout(queueTimer); queueTimer = null; }
    var batch = queue;
    queue = Object.create(null);
    if (!db) {                                   // 아직 연결 전 — 다음에 다시 보낸다
      Object.keys(batch).forEach(function (p) { queue[p] = batch[p]; });
      return;
    }
    Object.keys(batch).forEach(function (path) {
      var val = batch[path];
      markSelf(path);
      var ref = db.ref(ROOT + path);
      var op = (val === null) ? ref.remove() : ref.set(val);
      op.then(function () {
        if (path in pending) { delete pending[path]; savePending(); }
        status();
      }).catch(function () {
        if (!(path in pending) || pending[path] !== val) {
          pending[path] = val;
          savePending();
        }
        status();
      });
    });
  }

  function queueWrite(k, v) {
    var p = pathForKey(k);
    if (!p) return;
    var path = "/" + p.join("/");
    queue[path] = toRemote(k, v);
    schedule();
  }
  function queueRemove(k) {
    var p = pathForKey(k);
    if (!p) return;
    queue["/" + p.join("/")] = null;
    schedule();
  }

  /* ============================================================
     4. LS — 앱이 쓰는 인터페이스 (localStorage 와 같은 모양)
     ============================================================ */
  var LS = {
    getItem: function (k) {
      k = String(k);
      return (k in cache) ? cache[k] : null;
    },
    setItem: function (k, v) {
      k = String(k);
      v = (v === null || v === undefined) ? "" : String(v);
      if (cache[k] === v) return;
      cacheSet(k, v);
      if (SKIP_SYNC.test(k) || LOCAL_ONLY.test(k)) return;
      if (!ready) return;                      // 스냅숏 전에는 RTDB 로 보내지 않는다
      var p = pathForKey(k);
      if (p && p[0] === "days") {
        var d = p[1];
        if (dateKeys[d]) dateKeys[d][k] = 1;
      }
      queueWrite(k, v);
    },
    removeItem: function (k) {
      k = String(k);
      if (!(k in cache)) return;
      cacheDel(k);
      if (SKIP_SYNC.test(k) || LOCAL_ONLY.test(k)) return;
      if (!ready) return;
      queueRemove(k);
    },
    key: function (i) {
      if (!keyList) keyList = Object.keys(cache);
      return (i >= 0 && i < keyList.length) ? keyList[i] : null;
    },
    keys: function () {
      if (!keyList) keyList = Object.keys(cache);
      return keyList.slice();
    },

    /* --- 부팅·구독 --- */
    attach: attach,
    ensureDate: ensureDate,
    ensureMonth: ensureMonth,
    ensurePerm: ensurePerm,
    ensureLog: ensureLog,
    clearDate: function (d) { delete loadedDates[d]; delete datePromises[d]; },
    hasDate: function (d) { return !!loadedDates[d]; },
    hasMonth: function (m) { return !!loadedMonths[m]; },
    resetMonth: function (m) { delete loadedMonths[m]; delete monthPromises[m]; },

    markReady: function () { ready = true; },
    isReady: function () { return ready; },
    // 디버깅·검증용: 앱 키 ↔ RTDB 경로
    pathForKey: pathForKey,
    keyForPath: keyForPath,
    selfRecentAny: selfRecentAny,
    onChange: function (fn) { changeHandler = fn; },
    onStatus: function (fn) { statusHandler = fn; status(); },
    flushPending: function () {
      Object.keys(pending).forEach(function (p) { queue[p] = pending[p]; });
      flush();
    },

    /* --- 원생 명단(로그인 뒤 RTDB → 메모리 + 기기 캐시) --- */
    setRoster: function (students, routes) {
      cacheSet("roster:students", JSON.stringify(students || []));
      cacheSet("roster:routes", JSON.stringify(routes || {}));
    },
    cachedRoster: function () {
      try {
        var s = cache["roster:students"], r = cache["roster:routes"];
        if (!s || !r) return null;
        return { students: JSON.parse(s), routes: JSON.parse(r) };
      } catch (e) { return null; }
    },
    /* 로그아웃 등 — 원생 이름이 기기에 남지 않게 지운다(설정값·대기 중 쓰기는 유지) */
    clearData: function () {
      Object.keys(cache).forEach(function (k) {
        if (LOCAL_ONLY.test(k) && k.indexOf("roster:") !== 0) return;
        if (pathForKey(k) || k.indexOf("roster:") === 0) cacheDel(k);
      });
      dateKeys = Object.create(null);
      loadedDates = Object.create(null);
      datePromises = Object.create(null);
      loadedMonths = Object.create(null);
      monthPromises = Object.create(null);
      permLoaded = false;
      if (permRef) { try { permRef.off(); } catch (e) {} permRef = null; }
      if (logRef) { try { logRef.off(); } catch (e) {} logRef = null; }
    }
  };

  Object.defineProperty(LS, "length", {
    get: function () {
      if (!keyList) keyList = Object.keys(cache);
      return keyList.length;
    }
  });

  global.LS = LS;
})(window);
