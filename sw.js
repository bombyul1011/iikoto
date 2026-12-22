// iikoto Service Worker
const CACHE = 'iikoto-v2.45';
const ASSETS = [
  './',
  './index.html'
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c => c.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      // 같은 출처를 쓰는 이이타비 캐시(iitabi-*)는 건드리지 않고, 이이코토의 옛 캐시만 지움(감사 P2-1)
      Promise.all(keys.filter(k => k.startsWith('iikoto-') && k !== CACHE).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  if(e.request.url.includes('supabase.co')) return;
  if(e.request.method !== 'GET') return;
  if(e.request.url.includes('workers.dev')) return;

  // 네트워크 우선 — 성공한 응답만 캐시에 갱신하고, 실패하면 같은 요청의 캐시로 대신함.
  // 앱 셸('./') 대체는 페이지 이동 요청에만 적용(감사 P1-10 — 예전엔 app.js 요청에도 HTML을 돌려줘 스플래시에서 멈출 수 있었음).
  // app.js는 ?v= 버전이 달라도 캐시에 있는 것을 대신 씀(이이타비 sw와 같은 방식).
  const reqUrl = new URL(e.request.url);
  const isAppJs = reqUrl.pathname.endsWith('/app.js') || reqUrl.pathname.endsWith('/workout.js'); // 운동 탭 파일도 ?v= 무시하고 캐시로 대신
  e.respondWith(
    fetch(e.request)
      .then(res => {
        if (res && res.ok) {
          const clone = res.clone();
          // app.js?v=... 처럼 쿼리만 다른 옛 버전이 캐시에 계속 쌓이지 않도록, 같은 경로의 이전 항목을 지우고 새로 넣는다.
          caches.open(CACHE).then(async c => {
            const path = new URL(e.request.url).pathname;
            const keys = await c.keys();
            await Promise.all(keys
              .filter(k => k.url !== e.request.url && new URL(k.url).pathname === path)
              .map(k => c.delete(k)));
            await c.put(e.request, clone);
          }).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: isAppJs }).then(hit => {
        if (hit) return hit;
        if (e.request.mode === 'navigate') return caches.match('./').then(shell => shell || Response.error());
        return Response.error();
      }))
  );
});

self.addEventListener('push', e => {
  // Declarative Web Push(iOS 18.4+): 서버가 {web_push:8030, notification:{navigate…}} 형식으로 보내면
  // 브라우저가 알림을 직접 띄우고, 탭하면 navigate URL로 앱을 연다(앱이 백그라운드/종료여도 OS가 처리).
  // 여기서 showNotification을 또 부르면 그 알림이 선언형 알림을 대체해 탭 동작이 다시 이 SW의 notificationclick(iOS 백그라운드에서
  // 발화 안 함)에 의존하게 되므로, 선언형이면 아무것도 하지 않고 브라우저 기본 표시에 맡긴다.
  if (e.notification) { e.waitUntil(Promise.resolve()); return; }
  let data = { title: '이이코토', body: '', url: './' };
  try {
    if (e.data) data = { ...data, ...e.data.json() };
  } catch (err) {
    if (e.data) data.body = e.data.text();
  }
  e.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: './icon-192.png',
      badge: './icon-192.png',
      data: { url: data.url || './' }
    })
  );
});

// 알림 클릭 — 선언형 푸시(iOS 18.4+)를 지원하는 기기에서는 브라우저가 navigate URL로 앱을 열어주므로 이 핸들러는 쓰이지 않는다.
// 이 핸들러는 선언형을 지원하지 않는 환경의 최소 대체 경로: 이미 열린 창이 있으면 포커스, 없으면 알림의 url로 창을 연다.
// (notificationclick은 iOS PWA 백그라운드에서 발화하지 않는 사례가 확인돼 팝업 표시 책임을 이 핸들러에 두지 않는다 — 팝업은 app.js의
// _openFromNotificationUrl이 URL 파라미터로 처리.) 실패해도 앱은 정상 동작한다.
self.addEventListener('notificationclick', e => {
  // 선언형 알림(navigate 보유)은 브라우저가 해당 URL로 이동시키므로 여기서 가로채지 않는다.
  if (e.notification && e.notification.navigate) return;
  e.notification.close();
  const targetUrl = e.notification.data?.url || './';
  e.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
      if (clientList.length > 0) return clientList[0].focus().catch(()=>{});
      return clients.openWindow(targetUrl).catch(()=>{});
    }).catch(()=>{})
  );
});
