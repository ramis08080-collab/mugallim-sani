// Офлайн: оболочка приложения и учебный материал кэшируются; записи чтеца — по мере прослушивания.
const VERSION = 'v14';
const SHELL = `shell-${VERSION}`;
const AUDIO = 'audio-v1';
const FILES = [
  './', 'index.html', 'css/style.css', 'css/fonts.css',
  'fonts/scheherazade-new-arabic-400-normal.woff2', 'fonts/scheherazade-new-arabic-700-normal.woff2',
  'fonts/inter-cyrillic-400-normal.woff2', 'fonts/inter-cyrillic-600-normal.woff2', 'fonts/inter-cyrillic-700-normal.woff2',
  'fonts/inter-latin-400-normal.woff2', 'fonts/inter-latin-600-normal.woff2', 'fonts/inter-latin-700-normal.woff2', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  'content/course.json', 'js/vendor/supabase.js',
  'js/app.js', 'js/config.js', 'js/db.js', 'js/content.js', 'js/store.js', 'js/audio.js', 'js/ui.js', 'js/exercises.js', 'js/day.js', 'js/extra.js', 'js/i18n.js', 'js/submit.js', 'js/student.js', 'js/teacher.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== AUDIO).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Публичные эталонные записи: сначала кэш
  if (url.pathname.includes('/storage/v1/object/public/reference-audio/')) {
    e.respondWith(caches.open(AUDIO).then(async (c) => {
      const hit = await c.match(req.url);
      if (hit) return hit;
      const res = await fetch(req.url);
      if (res.ok) c.put(req.url, res.clone());
      return res;
    }));
    return;
  }
  if (url.origin !== location.origin) return; // API Supabase — всегда сеть
  // Свои файлы: сеть, при неудаче — кэш
  e.respondWith(fetch(req).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(SHELL).then((c) => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req).then((r) => r || caches.match('index.html'))));
});
