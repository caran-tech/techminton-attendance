/*!
 * store.js — 방과후 출석부 웹앱 저장층
 *
 * 화면(index.html)은 미니앱과 똑같은 `att:v1:...` 키를 쓰고, 이 파일이 그 키를
 *   ① 기기 캐시(localStorage)  ↔  ② Firebase RTDB `attendance/school/`
 * 사이에서 옮긴다. (체육관 출석부의 attendance/meta·days·perm·log 와 겹치지 않는다)
 *
 * 앱 키 ↔ RTDB 경로
 *   att:v1:rec:<학교>:<반>:<YYYY-MM-DD> → attendance/school/records/<날짜>/<학교>/<반>/<학생키>
 *   att:v1:pts:<학교>:<반>:<YYYY-MM-DD> → attendance/school/points/<날짜>/<학교>/<반>/<학생키>
 *   att:v1:roster:<학교>:<반>           → attendance/school/rosters/<학교>/<반>   (고친 반만 생김)
 *   att:v1:schools                      → attendance/school/schools              (학교 목록·요일·반별 시간)
 *   att:v1:sessionMonths                → attendance/school/sessionMonths/<학교>/<YYYY-MM> (수업 월별 수업일 목록)
 *   att:v1:theme                        → 이 기기에만 (RTDB 로 보내지 않음)
 *   attendance/school/default_rosters   → fetchDefaultRosters() (5개교 100명 기본 명단)
 *
 * 학생 id(`1-1-1#홍길동`)에는 RTDB 키로 쓸 수 없는 `#` 가 있어서 키에서는 %23 으로 바꾼다.
 * 키 하나 = RTDB 잎 하나라서 두 기기가 서로 다른 학생을 체크해도 덮어쓰지 않는다.
 */
(function (global) {
  "use strict";

  var ROOT = "attendance/school";
  var raw = global.localStorage;
  var DEFAULTS_CACHE_KEY = "school:v1:defaults";

  /* ============================================================
     1. 키 ↔ RTDB 경로
     ============================================================ */
  var R = {
    rec: /^att:v1:rec:([^:]+):([^:]+):(\d{4}-\d{2}-\d{2})$/,
    pts: /^att:v1:pts:([^:]+):([^:]+):(\d{4}-\d{2}-\d{2})$/,
    roster: /^att:v1:roster:([^:]+):([^:]+)$/,
    schools: /^att:v1:schools$/,
    sessionMonths: /^att:v1:sessionMonths$/
  };

  // RTDB 키에 쓸 수 없는 문자(. # $ [ ] /)는 %XX 로 바꿔 넣는다.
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

  function parseKey(k) {
    k = String(k);
    var m;
    if ((m = R.rec.exec(k))) return { kind: "rec", school: m[1], cls: m[2], date: m[3] };
    if ((m = R.pts.exec(k))) return { kind: "pts", school: m[1], cls: m[2], date: m[3] };
    if ((m = R.roster.exec(k))) return { kind: "roster", school: m[1], cls: m[2] };
    if (R.schools.test(k)) return { kind: "schools" };
    if (R.sessionMonths.test(k)) return { kind: "sessionMonths" };
    return null;
  }

  function kindNode(kind) { return kind === "rec" ? "records" : "points"; }

  function pathStrOf(pk) {
    if (pk.kind === "rec" || pk.kind === "pts") {
      return kindNode(pk.kind) + "/" + pk.date + "/" + pk.school + "/" + pk.cls;
    }
    if (pk.kind === "schools") return "schools";
    if (pk.kind === "sessionMonths") return "sessionMonths";
    return "rosters/" + pk.school + "/" + pk.cls;
  }

  function pathForKey(k) {
    var pk = parseKey(k);
    if (!pk) return null;
    return pathStrOf(pk).split("/");
  }

  function pad(n) { return String(n).padStart(2, "0"); }

  /* ============================================================
     2. 캐시 (앱 키 → JSON 문자열)
     ============================================================ */
  var cache = Object.create(null);
  var keyList = null;
  var dateKeys = Object.create(null);     // 날짜 → { rec: {앱 키}, pts: {앱 키} }
  var dateRefs = Object.create(null);     // 날짜 → ref 배열
  var datePromises = Object.create(null);
  var loadedMonths = Object.create(null);
  var monthPromises = Object.create(null);
  var rostersLoaded = false;
  var rosterRef = null;
  var rosterKeys = Object.create(null);
  var schoolsLoaded = false;
  var schoolsRef = null;
  var schoolsRemote = Object.create(null);  // schools/<학교> → 마지막으로 서버에서 본 값
  var sessionLoaded = false;
  var sessionRef = null;
  var sessionRemote = {};                   // { <학교>: { <YYYY-MM>: [날짜…] } } 마지막으로 서버에서 본 값
  var remoteState = Object.create(null);  // RTDB 경로 → 마지막으로 서버에서 본 값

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
        if (!parseKey(k)) continue;
        var v = raw.getItem(k);
        if (v !== null) cache[k] = v;
      }
    } catch (e) {}
  })();

  /* ============================================================
     3. Firebase 연결 · 구독
     ============================================================ */
  var db = null;
  var queue = Object.create(null);        // path → 값 (null 이면 삭제)
  var queueTimer = null;
  var pending = Object.create(null);      // 저장 실패로 남은 쓰기
  var selfWrite = Object.create(null);    // path → 시각 (내가 쓴 값의 메아리 무시용)
  var ready = false;
  var changeHandler = null;
  var statusHandler = null;
  var notifyTimer = null;
  var notifyDate = null;
  var notifyExternal = false;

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
    db.ref(".info/connected").on("value", function (snap) {
      if (!snap.val()) { status(); return; }
      Object.keys(pending).forEach(function (p) { queue[p] = pending[p]; });
      flush();
      status();
    });
  }

  function markSelf(p) { selfWrite[p] = Date.now(); }
  function selfRecent(p, ms) {
    if (!p) return false;
    var now = Date.now(), lim = ms || 5000, hit = false;
    Object.keys(selfWrite).forEach(function (q) {
      if (hit) return;
      if (now - selfWrite[q] >= lim) return;
      if (q === p || q.indexOf(p + "/") === 0 || p.indexOf(q + "/") === 0) hit = true;
    });
    return hit;
  }
  function selfRecentKey(k) {
    var pk = parseKey(k);
    return pk ? selfRecent(pathStrOf(pk)) : false;
  }

  /* ---------- 스냅숏 → 캐시 ---------- */
  // 내가 방금 쓴 값은 서버 메아리가 늦어도 지우거나 덮지 않는다.
  function mergeRecent(kind, date, school, cls, decoded) {
    var key = "att:v1:" + kind + ":" + school + ":" + cls + ":" + date;
    var cur = cache[key];
    if (!cur) return decoded;
    var curMap;
    try { curMap = JSON.parse(cur); } catch (e) { return decoded; }
    var base = kindNode(kind) + "/" + date + "/" + school + "/" + cls;
    Object.keys(curMap).forEach(function (id) {
      if (!selfRecent(base + "/" + enc(id))) return;
      if (JSON.stringify(decoded[id]) !== JSON.stringify(curMap[id])) decoded[id] = curMap[id];
    });
    return decoded;
  }

  // 한 종류(rec 또는 pts)의 날짜 노드: { <학교>: { <반>: { <학생키>: 값 } } }
  function applyKind(kind, date, node) {
    var out = Object.create(null);
    var seenPaths = Object.create(null);

    if (node && typeof node === "object") {
      Object.keys(node).forEach(function (school) {
        var sn = node[school];
        if (!sn || typeof sn !== "object") return;
        Object.keys(sn).forEach(function (cls) {
          var nodeCls = sn[cls];
          if (nodeCls == null) return;
          var p = kindNode(kind) + "/" + date + "/" + school + "/" + cls;
          var decoded = {};
          if (typeof nodeCls === "object") {
            Object.keys(nodeCls).forEach(function (ek) { decoded[dec(ek)] = nodeCls[ek]; });
          }
          decoded = mergeRecent(kind, date, school, cls, decoded);
          out["att:v1:" + kind + ":" + school + ":" + cls + ":" + date] = JSON.stringify(decoded);
          seenPaths[p] = nodeCls;
        });
      });
    }

    Object.keys(seenPaths).forEach(function (p) { remoteState[p] = seenPaths[p]; });

    var changed = [];
    var set = Object.create(null);
    Object.keys(out).forEach(function (k) {
      set[k] = 1;
      if (cache[k] !== out[k]) { cacheSet(k, out[k]); changed.push(k); }
    });

    var box = dateKeys[date];
    if (!box) box = dateKeys[date] = { rec: Object.create(null), pts: Object.create(null) };
    var prev = box[kind] || Object.create(null);
    Object.keys(prev).forEach(function (k) {
      if (k in set) return;
      var pk = parseKey(k);
      var p = pk ? pathStrOf(pk) : "";
      if (pk && selfRecent(p)) { set[k] = 1; return; }
      if (pk) remoteState[p] = Object.create(null);
      if (cacheDel(k)) changed.push(k);
    });
    box[kind] = set;
    return changed;
  }

  function normalizeStudents(v) {
    if (!v) return [];
    var arr = Array.isArray(v) ? v : Object.keys(v).sort(function (a, b) { return (+a) - (+b); }).map(function (k) { return v[k]; });
    return arr.filter(Boolean).map(function (st) {
      var gcn = (st && st.gcn != null) ? String(st.gcn) : "";
      var name = (st && st.name != null) ? String(st.name) : "";
      return { id: (st && st.id) ? String(st.id) : (gcn + "#" + name), gcn: gcn, name: name };
    });
  }

  function applyRosters(node) {
    var out = Object.create(null);
    if (node && typeof node === "object") {
      Object.keys(node).forEach(function (school) {
        var sn = node[school] || {};
        Object.keys(sn).forEach(function (cls) {
          var cnode = sn[cls];
          var students = normalizeStudents(cnode && cnode.students);
          var key = "att:v1:roster:" + school + ":" + cls;
          out[key] = JSON.stringify({ v: 1, students: students });
          remoteState["rosters/" + school + "/" + cls] = cnode || {};
        });
      });
    }

    var changed = [];
    var set = Object.create(null);
    Object.keys(out).forEach(function (k) {
      set[k] = 1;
      if (cache[k] !== out[k]) { cacheSet(k, out[k]); changed.push(k); }
    });
    Object.keys(rosterKeys).forEach(function (k) {
      if (k in set) return;
      if (selfRecentKey(k)) { set[k] = 1; return; }
      if (cacheDel(k)) changed.push(k);
    });
    rosterKeys = set;
    return changed;
  }

  // 학교 목록·요일·반별 시간·순서·표시/숨김:
  //   { <학교>: { day: 0..6, order: 1..N, hidden: false|true, classes: { A: { time }, B: { time } } } }
  function normalizeSchools(node) {
    var out = {};
    if (node && typeof node === "object") {
      Object.keys(node).forEach(function (name) {
        var s = node[name] || {};
        var classes = {};
        Object.keys(s.classes || {}).forEach(function (cid) {
          var c = s.classes[cid] || {};
          classes[cid] = { time: c.time == null ? "" : String(c.time) };
        });
        out[name] = {
          day: Number(s.day) || 0,
          order: Number(s.order) || 0,
          hidden: s.hidden === true,
          classes: classes
        };
      });
    }
    return out;
  }

  function applySchools(node) {
    var out = normalizeSchools(node);
    var changed = [];
    var key = "att:v1:schools";
    var val = JSON.stringify(out);
    if (cache[key] !== val) { cacheSet(key, val); changed.push(key); }
    schoolsRemote = out;
    return changed;
  }

  // 수업 월(수업일 날짜 목록): { <학교>: { <YYYY-MM>: ["YYYY-MM-DD", …] } }
  // RTDB 는 배열을 {0:…, 1:…} 로 돌려주므로 두 모양을 모두 받아 날짜 배열로 맞춘다.
  function normalizeSessionMonths(node) {
    var out = {};
    if (node && typeof node === "object") {
      Object.keys(node).forEach(function (school) {
        var sn = node[school];
        if (!sn || typeof sn !== "object") return;
        var months = {};
        Object.keys(sn).forEach(function (ym) {
          if (!/^\d{4}-\d{2}$/.test(ym)) return;
          var raw = sn[ym];
          var arr = Array.isArray(raw)
            ? raw.slice()
            : (raw && typeof raw === "object"
                ? Object.keys(raw).sort(function (a, b) { return (+a) - (+b); }).map(function (k) { return raw[k]; })
                : []);
          var dates = [];
          arr.forEach(function (d) {
            d = String(d || "");
            if (/^\d{4}-\d{2}-\d{2}$/.test(d) && dates.indexOf(d) < 0) dates.push(d);
          });
          dates.sort();
          if (dates.length) months[ym] = dates;
        });
        if (Object.keys(months).length) out[school] = months;
      });
    }
    return out;
  }

  function applySessionMonths(node) {
    var out = normalizeSessionMonths(node);
    var changed = [];
    var key = "att:v1:sessionMonths";
    var val = JSON.stringify(out);
    if (cache[key] !== val) { cacheSet(key, val); changed.push(key); }
    sessionRemote = out;
    return changed;
  }

  function ensureSessionMonths() {
    if (sessionLoaded || !db) return Promise.resolve(sessionLoaded);
    sessionLoaded = true;
    sessionRef = db.ref(ROOT + "/sessionMonths");
    return new Promise(function (resolve) {
      var settled = false;
      sessionRef.on("value", function (snap) {
        var changed = applySessionMonths(snap.val());
        if (!settled) { settled = true; resolve(true); }
        if (changed.length) scheduleNotify(null, anyExternal(changed));
      }, function () {
        if (!settled) { settled = true; resolve(false); }
      });
    });
  }

  function scheduleNotify(date, external) {
    if (date) notifyDate = date || notifyDate;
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
    if (datePromises[date]) return datePromises[date];
    if (!db) return Promise.resolve(false);

    datePromises[date] = new Promise(function (resolve) {
      var left = 2, settled = false, failed = false;
      var refs = dateRefs[date] = [];
      function done() {
        if (settled) return;
        settled = true;
        if (failed) {
          // 규칙 거부·네트워크 실패 — 기기에 있던 값으로 계속 쓰고, 다음에 다시 시도할 수 있게 둔다
          setTimeout(function () { delete datePromises[date]; }, 0);
        }
        resolve(!failed);
      }
      ["rec", "pts"].forEach(function (kind) {
        var ref = db.ref(ROOT + "/" + kindNode(kind) + "/" + date);
        refs.push(ref);
        var handler = function (snap) {
          var changed = applyKind(kind, date, snap.val());
          if (changed.length) scheduleNotify(date, anyExternal(changed));
          left--;
          if (left <= 0) done();
        };
        var onErr = function () {
          failed = true;
          try { ref.off("value", handler); } catch (e) {}
          left--;
          if (left <= 0) done();
          scheduleNotify(date, true);
        };
        ref.on("value", handler, onErr);
      });
    });
    return datePromises[date];
  }

  function ensureMonth(month) {
    if (loadedMonths[month]) return Promise.resolve(true);
    if (monthPromises[month]) return monthPromises[month];
    if (!db) { loadedMonths[month] = true; return Promise.resolve(false); }
    function q(node) {
      return db.ref(ROOT + "/" + node).orderByKey()
        .startAt(month + "-01").endAt(month + "-31").once("value");
    }
    monthPromises[month] = Promise.all([q("records"), q("points")]).then(function (snaps) {
      var recs = snaps[0].val() || {};
      var pts = snaps[1].val() || {};
      var dates = {};
      Object.keys(recs).forEach(function (d) { dates[d] = 1; });
      Object.keys(pts).forEach(function (d) { dates[d] = 1; });
      Object.keys(dates).forEach(function (d) {
        var changed = [];
        changed = changed.concat(applyKind("rec", d, recs[d] || null));
        changed = changed.concat(applyKind("pts", d, pts[d] || null));
        if (changed.length) scheduleNotify(d, anyExternal(changed));
      });
      loadedMonths[month] = true;
      return true;
    }).catch(function () {
      loadedMonths[month] = true;
      return false;
    });
    return monthPromises[month];
  }

  function monthsBetween(from, to) {
    var out = [];
    var a = String(from).slice(0, 7), b = String(to).slice(0, 7);
    var y = parseInt(a.slice(0, 4), 10), m = parseInt(a.slice(5, 7), 10);
    for (var guard = 0; guard < 120; guard++) {
      var ym = y + "-" + pad(m);
      out.push(ym);
      if (ym >= b) break;
      m++;
      if (m > 12) { m = 1; y++; }
    }
    return out;
  }
  function hasMonth(month) { return !!loadedMonths[month]; }
  function hasRange(from, to) {
    if (!from || !to) return false;
    return monthsBetween(from, to).every(function (m) { return !!loadedMonths[m]; });
  }
  function ensureRange(from, to) {
    return Promise.all(monthsBetween(from, to).map(ensureMonth)).then(function () { return true; });
  }

  function ensureRosters() {
    if (rostersLoaded || !db) return Promise.resolve(rostersLoaded);
    rostersLoaded = true;
    rosterRef = db.ref(ROOT + "/rosters");
    return new Promise(function (resolve) {
      var settled = false;
      rosterRef.on("value", function (snap) {
        var changed = applyRosters(snap.val());
        if (!settled) { settled = true; resolve(true); }
        if (changed.length) scheduleNotify(null, anyExternal(changed));
      }, function () {
        if (!settled) { settled = true; resolve(false); }
      });
    });
  }

  function ensureSchools() {
    if (schoolsLoaded || !db) return Promise.resolve(schoolsLoaded);
    schoolsLoaded = true;
    schoolsRef = db.ref(ROOT + "/schools");
    return new Promise(function (resolve) {
      var settled = false;
      schoolsRef.on("value", function (snap) {
        var changed = applySchools(snap.val());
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
    var paths = Object.keys(batch);
    if (!paths.length) return;
    if (!db) {
      paths.forEach(function (p) { queue[p] = batch[p]; });
      return;
    }
    var updates = {};
    paths.forEach(function (p) {
      updates[p] = batch[p];
      markSelf(p);
    });
    db.ref(ROOT).update(updates).then(function () {
      var touched = false;
      paths.forEach(function (p) { if (p in pending) { delete pending[p]; touched = true; } });
      if (touched) savePending();
      status();
    }).catch(function () {
      var touched = false;
      paths.forEach(function (p) {
        if (!(p in pending) || pending[p] !== batch[p]) { pending[p] = batch[p]; touched = true; }
      });
      if (touched) savePending();
      status();
    });
  }

  /* ============================================================
     4. LS — 화면이 쓰는 인터페이스 (localStorage 와 같은 모양)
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

      var pk = parseKey(k);
      if (!pk) return;                 // theme 등 이 기기에만 두는 값
      if (!ready) return;              // 스냅숏 전에는 RTDB 로 보내지 않는다

      var p = pathStrOf(pk);
      if (pk.kind === "rec" || pk.kind === "pts") {
        var decoded = {};
        try { decoded = JSON.parse(v) || {}; } catch (e) { decoded = {}; }
        var newRemote = {};
        Object.keys(decoded).forEach(function (id) { newRemote[enc(id)] = decoded[id]; });
        var oldRemote = remoteState[p] || {};
        var n = 0;
        Object.keys(newRemote).forEach(function (ek) {
          if (JSON.stringify(oldRemote[ek]) !== JSON.stringify(newRemote[ek])) {
            queue[p + "/" + ek] = newRemote[ek];
            n++;
          }
        });
        Object.keys(oldRemote).forEach(function (ek) {
          if (!(ek in newRemote)) { queue[p + "/" + ek] = null; n++; }
        });
        remoteState[p] = newRemote;
        if (n) schedule();
        return;
      }
      if (pk.kind === "schools") {
        var nextSchools = null;
        try { nextSchools = JSON.parse(v); } catch (e) { nextSchools = null; }
        if (!nextSchools || typeof nextSchools !== "object") return;
        var n2 = 0;
        Object.keys(nextSchools).forEach(function (name) {
          if (JSON.stringify(schoolsRemote[name]) !== JSON.stringify(nextSchools[name])) {
            queue["schools/" + name] = nextSchools[name];
            n2++;
          }
        });
        Object.keys(schoolsRemote).forEach(function (name) {
          if (!(name in nextSchools)) { queue["schools/" + name] = null; n2++; }
        });
        schoolsRemote = nextSchools;
        if (n2) schedule();
        return;
      }
      if (pk.kind === "sessionMonths") {
        var nextSm = null;
        try { nextSm = normalizeSessionMonths(JSON.parse(v)); } catch (e) { nextSm = {}; }
        var n3 = 0;
        var names = {};
        Object.keys(nextSm).forEach(function (s) { names[s] = 1; });
        Object.keys(sessionRemote).forEach(function (s) { names[s] = 1; });
        Object.keys(names).forEach(function (s) {
          var a = sessionRemote[s] || {}, b = nextSm[s] || {};
          var months = {};
          Object.keys(a).forEach(function (m) { months[m] = 1; });
          Object.keys(b).forEach(function (m) { months[m] = 1; });
          Object.keys(months).forEach(function (m) {
            var va = a[m] ? JSON.stringify(a[m]) : null;
            var vb = b[m] ? JSON.stringify(b[m]) : null;
            if (va === vb) return;
            queue["sessionMonths/" + s + "/" + m] = b[m] ? b[m] : null;
            n3++;
          });
        });
        sessionRemote = nextSm;
        if (n3) schedule();
        return;
      }
      if (pk.kind === "roster") {
        var obj = null;
        try { obj = JSON.parse(v); } catch (e) { obj = null; }
        if (!obj || typeof obj !== "object") return;
        queue[p] = obj;
        remoteState[p] = obj;
        schedule();
      }
    },
    removeItem: function (k) {
      k = String(k);
      if (!(k in cache)) return;
      cacheDel(k);

      var pk = parseKey(k);
      if (!pk) return;
      if (!ready) return;

      var p = pathStrOf(pk);
      if (pk.kind === "rec" || pk.kind === "pts") {
        var oldRemote = remoteState[p] || {};
        var n = 0;
        Object.keys(oldRemote).forEach(function (ek) { queue[p + "/" + ek] = null; n++; });
        remoteState[p] = Object.create(null);
        if (n) schedule();
        return;
      }
      if (pk.kind === "sessionMonths") {
        var n4 = 0;
        Object.keys(sessionRemote).forEach(function (s) {
          Object.keys(sessionRemote[s] || {}).forEach(function (m) {
            queue["sessionMonths/" + s + "/" + m] = null;
            n4++;
          });
        });
        sessionRemote = {};
        if (n4) schedule();
        return;
      }
      if (pk.kind === "roster") {
        queue[p] = null;
        remoteState[p] = null;
        schedule();
      }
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
    ensureRosters: ensureRosters,
    ensureSchools: ensureSchools,
    ensureSessionMonths: ensureSessionMonths,
    ensureDate: ensureDate,
    ensureMonth: ensureMonth,
    ensureRange: ensureRange,
    hasMonth: hasMonth,
    hasRange: hasRange,

    markReady: function () { ready = true; },
    isReady: function () { return ready; },
    onChange: function (fn) { changeHandler = fn; },
    onStatus: function (fn) { statusHandler = fn; status(); },
    flushPending: function () {
      Object.keys(pending).forEach(function (p) { queue[p] = pending[p]; });
      flush();
    },
    pathForKey: pathForKey,

    /* --- 기본 명단 (Firebase attendance/school/default_rosters) --- */
    fetchDefaultRosters: function () {
      function cached() {
        try {
          var s = raw.getItem(DEFAULTS_CACHE_KEY);
          return s ? JSON.parse(s) : null;
        } catch (e) { return null; }
      }
      if (!db) return Promise.resolve(cached());
      return db.ref(ROOT + "/default_rosters").once("value").then(function (snap) {
        var v = snap.val() || {};
        if (Object.keys(v).length) {
          try { raw.setItem(DEFAULTS_CACHE_KEY, JSON.stringify(v)); } catch (e) {}
          return v;
        }
        return cached() || v;
      }).catch(function (err) {
        var c = cached();
        if (c) return c;
        throw err;
      });
    },
    cachedDefaultRosters: function () {
      try {
        var s = raw.getItem(DEFAULTS_CACHE_KEY);
        return s ? JSON.parse(s) : null;
      } catch (e) { return null; }
    },

    /* --- 초기 자료 (#seed= · seed.json 수동 불러오기) --- */
    isSchoolEmpty: function () {
      if (!db) return Promise.resolve(false);
      return db.ref(ROOT).once("value").then(function (snap) {
        var v = snap.val();
        return !v || (typeof v === "object" && Object.keys(v).length === 0);
      });
    },
    importSeed: function (seed) {
      if (!seed || typeof seed !== "object") return Promise.reject(new Error("seed 형식이 아닙니다"));
      var dr = seed.default_rosters;
      if (!dr || typeof dr !== "object" || !Object.keys(dr).length) {
        return Promise.reject(new Error("default_rosters 가 비어 있습니다"));
      }
      if (!db) return Promise.reject(new Error("Firebase 에 연결되어 있지 않습니다"));
      var updates = { default_rosters: dr };
      if (seed.schools && typeof seed.schools === "object") {
        Object.keys(seed.schools).forEach(function (name) {
          updates["schools/" + name] = seed.schools[name];
        });
      }
      ["records", "points"].forEach(function (node) {
        var n = seed[node];
        if (!n || typeof n !== "object") return;
        Object.keys(n).forEach(function (date) {
          var dn = n[date] || {};
          Object.keys(dn).forEach(function (school) {
            var sn = dn[school] || {};
            Object.keys(sn).forEach(function (cls) {
              updates[node + "/" + date + "/" + school + "/" + cls] = sn[cls];
            });
          });
        });
      });
      if (seed.rosters && typeof seed.rosters === "object") {
        Object.keys(seed.rosters).forEach(function (school) {
          var sn = seed.rosters[school] || {};
          Object.keys(sn).forEach(function (cls) {
            updates["rosters/" + school + "/" + cls] = sn[cls];
          });
        });
      }
      if (seed.sessionMonths && typeof seed.sessionMonths === "object") {
        var smSeed = normalizeSessionMonths(seed.sessionMonths);
        Object.keys(smSeed).forEach(function (school) {
          Object.keys(smSeed[school]).forEach(function (ym) {
            updates["sessionMonths/" + school + "/" + ym] = smSeed[school][ym];
          });
        });
      }
      return db.ref(ROOT).update(updates).then(function () { return true; });
    },
    decodeSeed: function (payload) {
      function b64urlToBytes(s) {
        s = String(s).replace(/-/g, "+").replace(/_/g, "/");
        while (s.length % 4) s += "=";
        var bin = atob(s);
        var out = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
      }
      var str = String(payload || "");
      var gz = false;
      if (str.indexOf("gz.") === 0) { gz = true; str = str.slice(3); }
      var bytes = b64urlToBytes(str);
      if (!gz) {
        return Promise.resolve(JSON.parse(new TextDecoder("utf-8").decode(bytes)));
      }
      if (typeof DecompressionStream === "undefined") {
        return Promise.reject(new Error("이 브라우저에서는 압축된 초기 자료를 열 수 없습니다"));
      }
      var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
      return new Response(stream).text().then(function (text) { return JSON.parse(text); });
    },
    seedSummary: function (seed) {
      if (!seed || typeof seed !== "object" || !seed.default_rosters) return null;
      var schools = 0, students = 0;
      Object.keys(seed.default_rosters).forEach(function (schoolName) {
        var s = seed.default_rosters[schoolName] || {};
        schools++;
        Object.keys(s.classes || {}).forEach(function (cid) {
          var c = s.classes[cid] || {};
          var list = Array.isArray(c.students) ? c.students : (c.students ? Object.keys(c.students).map(function (k) { return c.students[k]; }) : []);
          students += list.length;
        });
      });
      var entries = 0;
      ["records", "points"].forEach(function (node) {
        var n = seed[node] || {};
        Object.keys(n).forEach(function (date) {
          var dn = n[date] || {};
          Object.keys(dn).forEach(function (school) {
            var sn = dn[school] || {};
            Object.keys(sn).forEach(function (cls) {
              entries += Object.keys(sn[cls] || {}).length;
            });
          });
        });
      });
      return { schools: schools, students: students, entries: entries };
    },

    /* --- 로그아웃 등 — 학생 이름이 기기에 남지 않게 지운다 --- */
    clearData: function () {
      Object.keys(cache).forEach(function (k) {
        if (parseKey(k)) cacheDel(k);
      });
      try {
        raw.removeItem(DEFAULTS_CACHE_KEY);
        raw.removeItem("pending:writes");
      } catch (e) {}
      dateKeys = Object.create(null);
      datePromises = Object.create(null);
      loadedMonths = Object.create(null);
      monthPromises = Object.create(null);
      rosterKeys = Object.create(null);
      remoteState = Object.create(null);
      pending = Object.create(null);
      queue = Object.create(null);
      Object.keys(dateRefs).forEach(function (d) {
        (dateRefs[d] || []).forEach(function (ref) { try { ref.off(); } catch (e) {} });
      });
      dateRefs = Object.create(null);
      if (rosterRef) { try { rosterRef.off(); } catch (e) {} rosterRef = null; }
      if (schoolsRef) { try { schoolsRef.off(); } catch (e) {} schoolsRef = null; }
      if (sessionRef) { try { sessionRef.off(); } catch (e) {} sessionRef = null; }
      rostersLoaded = false;
      schoolsLoaded = false;
      sessionLoaded = false;
      schoolsRemote = Object.create(null);
      sessionRemote = {};
      ready = false;
      status();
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
