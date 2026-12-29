// iikoto Service Worker
const CACHE = 'iikoto-v2.45';
const ASSETS = ['./'];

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

  const url = new URL(e.request.url), root = new URL('./', self.location).pathname;
  const own = url.origin === self.location.origin;
  // 1) 앱 첫 화면(index.html) — 늘 최신을 확인하되, 2.5초 안에 답이 없으면(약한 신호) 저장해 둔 화면으로 먼저 열고 받은 건 다음에 씀.
  //    알림으로 열려 주소 뒤에 ?가 붙어도 저장은 './' 한 자리에. cache:'no-cache'라 배포 직후에도 브라우저의 10분 사본 대신 새 것을 확인함.
  if (e.request.mode === 'navigate' && own && (url.pathname === root || url.pathname === root + 'index.html')) {
    const net = fetch(url.href, { cache: 'no-cache', credentials: 'same-origin' }).then(async res => {
      if (res.ok) await (await caches.open(CACHE)).put('./', res.clone());
      return res;
    });
    e.waitUntil(net.catch(() => {}));
    e.respondWith((async () => {
      const saved = await caches.match('./');
      if (!saved) return net.catch(() => Response.error());
      const slow = new Promise(ok => setTimeout(() => ok(null), 2500));
      return (await Promise.race([net.catch(() => null), slow])) || saved;
    })());
    return;
  }
  // 2) 앱 코드(app.js?v=…, workout.js?v=…) — 버전이 같으면 기기에 있는 걸 바로 씀. 버전을 올리면 주소가 달라져 새로 받음.
  //    혹시 같은 버전인데 내용이 다르면(배포 순간의 엇갈림) 뒤에서 확인해 다음 실행 때 바로잡음.
  if (own && url.search && (url.pathname === root + 'app.js' || url.pathname === root + 'workout.js')) {
    const save = async res => {
      if (!res.ok) return;
      const c = await caches.open(CACHE);
      await c.put(e.request, res);
      await Promise.all((await c.keys()).filter(k => k.url !== e.request.url && new URL(k.url).pathname === url.pathname).map(k => c.delete(k)));
    };
    e.respondWith(caches.match(e.request).then(hit => {
      if (hit) {
        e.waitUntil(new Promise(ok => setTimeout(ok, 4000)).then(() => fetch(url.href, { cache: 'no-cache' })).then(save).catch(() => {}));
        return hit;
      }
      return fetch(e.request).then(res => { e.waitUntil(save(res.clone()).catch(() => {})); return res; })
        .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || Response.error()));
    }));
    return;
  }
  // 3) 바뀌지 않는 글꼴·아이콘 — 한 번 받으면 계속 그걸 씀(오프라인에서도 아이콘이 보이게)
  if ((url.hostname === 'cdn.jsdelivr.net' && url.pathname.includes('@tabler/icons-webfont@')) || url.hostname === 'fonts.gstatic.com' || (own && /\/fonts\/[^/]+\.woff2$/.test(url.pathname))) {
    e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(res => {
      if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {})); }
      return res;
    })));
    return;
  }
  // 4) 나머지(아카이브앱 등) — 네트워크 우선, 실패하면 같은 요청의 캐시로 대신함(감사 P1-10)
  e.respondWith(
    fetch(e.request)
      .then(res => {
        if (res && res.ok) {
          const clone = res.clone();
          // 쿼리만 다른 옛 버전이 캐시에 계속 쌓이지 않도록, 같은 경로의 이전 항목을 지우고 새로 넣는다.
          caches.open(CACHE).then(async c => {
            const keys = await c.keys();
            await Promise.all(keys
              .filter(k => k.url !== e.request.url && new URL(k.url).pathname === url.pathname && new URL(k.url).origin === url.origin)
              .map(k => c.delete(k)));
            await c.put(e.request, clone);
          }).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(e.request).then(hit => {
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
