/*!
 * sw.js — 테크민턴 출석부 서비스 워커
 *
 * 원칙
 *  · 화면(index.html)은 **네트워크 우선** — 배포한 새 화면이 바로 반영되고, 끊겼을 때만 캐시를 쓴다.
 *  · SDK·아이콘은 **캐시 우선** — 비행기 모드에서도 앱이 뜨게.
 *  · Firebase(다른 도메인) 요청·로그인 리다이렉트는 절대 건드리지 않는다(same-origin GET 만 처리).
 *  · 범위는 이 폴더(/techminton-attendance/) 안으로 한정된다 — 리그 앱(/)의 sw.js 와 겹치지 않는다.
 */
const VERSION = "tm-att-v22";  // 2026-12-21 기기별 전체화면 분리(안드로이드 standalone·가로 허용 / iOS는 browser manifest) + 차량 운행 '설명보기' 모달 (v1.0.21)
const SHELL = [
  "./",
  "./index.html",
  "./firebase-config.js",
  "./firebase-config.js?v=1.0.21",
  "./store.js",
  "./store.js?v=1.0.21",
  "./app-boot.js",
  "./app-boot.js?v=1.0.21",
  "./manifest.webmanifest",
  "./manifest-ios.webmanifest",
  "./favicon.svg?v=107",
  "./favicon-32.png?v=107",
  "./apple-touch-icon.png?v=107",
  "./icon-192.png?v=107",
  "./icon-512.png?v=107",
  "./icon-maskable-512.png?v=107",
  "./vendor/firebase-app-compat.js",
  "./vendor/firebase-auth-compat.js",
  "./vendor/firebase-database-compat.js"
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
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;      // Firebase·구글 로그인은 그대로 통과
  if (!url.pathname.startsWith(self.registration.scope.replace(self.location.origin, ""))) return;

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
        .catch(() => caches.match(req).then((hit) => hit || caches.match("./index.html")))
    );
    return;
  }

  // 그 밖의 같은 폴더 자원은 캐시 우선
  event.respondWith(
    caches.match(req).then((hit) => {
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
