/*!
 * sw.js — 방과후 출석부 서비스 워커 (스코프: /techminton-attendance/school/)
 *
 * 원칙
 *  · 화면(index.html)은 **네트워크 우선** — 배포한 새 화면이 바로 반영되고, 끊겼을 때만 캐시를 쓴다.
 *  · SDK·아이콘은 **캐시 우선** — 비행기 모드에서도 앱이 뜨게.
 *  · Firebase(다른 도메인) 요청·로그인 리다이렉트는 절대 건드리지 않는다(same-origin GET 만 처리).
 *  · 캐시 이름은 `tm-school-` 접두사로만 지운다 — 체육관 출석부(루트)의 캐시(tm-att-…)를 건드리지 않는다.
 *  · 학생 명단은 캐시에 넣지 않는다(로그인 뒤 Firebase 에서만 받는다).
 */
const VERSION = "tm-school-v2";  // 2026-12-18 UI 업데이트 (이름 23px·키패드 34px·탭 중앙·더블탭 확대 방지)
const CACHE_PREFIX = "tm-school-";
const SHELL = [
  "./",
  "./index.html",
  "./firebase-config.js?v=20261218",
  "./store.js?v=20261218",
  "./app-boot.js?v=20261218",
  "./manifest.webmanifest?v=20261218",
  "./favicon.svg?v=20261218",
  "./favicon-32.png?v=20261218",
  "./apple-touch-icon.png?v=20261218",
  "./icon-192.png?v=20261218",
  "./icon-512.png?v=20261218",
  "./icon-maskable-512.png?v=20261218",
  "./vendor/firebase-app-compat.js?v=20261218",
  "./vendor/firebase-auth-compat.js?v=20261218",
  "./vendor/firebase-database-compat.js?v=20261218"
];
const SHELL_SET = new Set(SHELL.map((p) => new URL(p, self.location).pathname));

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION).then((cache) =>
      // 하나가 실패해도 설치는 끝나야 한다(전체 실패 방지)
      Promise.all(SHELL.map((url) => cache.add(url).catch(() => null)))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.indexOf(CACHE_PREFIX) === 0 && k !== VERSION).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;      // Firebase·구글 로그인은 그대로 통과
  const scopePath = new URL(self.registration.scope).pathname;
  if (!url.pathname.startsWith(scopePath)) return;

  const isNavigate = req.mode === "navigate";
  const isShell = SHELL_SET.has(url.pathname) || isNavigate;

  if (isShell) {
    // 네트워크 우선 → 실패하면 캐시(오프라인)
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.open(VERSION)
          .then((c) => c.match(req))
          .then((hit) => hit || caches.match(new Request(new URL("./index.html", self.location).href))))
    );
    return;
  }

  // 그 밖의 같은 폴더 자원은 캐시 우선 (이 앱의 캐시에서만 찾는다)
  event.respondWith(
    caches.open(VERSION).then((c) => c.match(req)).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res && res.ok && res.type === "basic") {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      });
    })
  );
});
