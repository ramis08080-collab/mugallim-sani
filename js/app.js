import { viewDay } from './day.js';
import { viewQuick } from './extra.js';
import { currentLang, setLang, loadTranslations } from './i18n.js';
import { sb, session, loadSession, isStaff, isAdmin } from './db.js';
import { loadCourse, applyVisibility, applyLanguage } from './content.js';
import { loadLocal, syncFromServer, flush } from './store.js';
import { loadAudioIndex, stop } from './audio.js';
import { h } from './ui.js';
import { viewAuth, viewNewPassword, viewHome, viewLesson, viewReview, viewHistory, viewMySubmissions, viewSettings } from './student.js';
import { viewTeacher } from './teacher.js';

const app = document.getElementById('app');
let recovery = false;

function renderNav() {
  const nav = document.getElementById('nav');
  nav.innerHTML = '';
  if (!session.user) return;
  const cur = location.hash.split('/')[1] || '';
  const link = (href, label, key) => h('a', { href, class: cur === key ? 'active' : '' }, label);
  nav.append(link('#/', 'Уроки', ''), link('#/review', 'Повторение', 'review'), link('#/history', 'История', 'history'));
  if (isStaff()) nav.append(link('#/teacher/groups', 'Преподаватель', 'teacher'));
  nav.append(link('#/settings', 'Настройки', 'settings'));
}

async function route() {
  stop();
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  renderNav();
  window.scrollTo(0, 0);
  if (recovery) return viewNewPassword(app);
  if (!session.user) return viewAuth(app);
  const [page, a, b] = parts;
  try {
    switch (page) {
      case undefined: return await viewHome(app);
      case 'login': location.hash = '#/'; return;
      case 'lesson': return viewLesson(app, a, b || 'learn');
      case 'day': return viewDay(app);
      case 'quick': return await viewQuick(app, 'quick');
      case 'train': return await viewQuick(app, 'train');
      case 'review': return viewReview(app, a);
      case 'history': return viewHistory(app);
      case 'my': return await viewMySubmissions(app);
      case 'settings': return await viewSettings(app);
      case 'teacher':
        if (!isStaff()) { app.innerHTML = '<p>Раздел для преподавателей.</p>'; return; }
        if (a === 'roles' && !isAdmin()) return viewTeacher(app, 'groups');
        return await viewTeacher(app, a || 'groups', b);
      default: app.innerHTML = '<p>Страница не найдена. <a href="#/">На главную</a></p>';
    }
  } catch (e) {
    console.error(e);
    app.append(h('p.feedback.bad', 'Ошибка: ' + (e.message || e)));
  }
}

// Язык объяснений берётся из профиля; арабский текст не переводится.
async function useLanguage() {
  if (!session.user) return;
  if (session.profile?.lang) setLang(session.profile.lang);
  if (currentLang() === 'ru') return;
  applyLanguage(await loadTranslations(), isStaff());
}

async function start() {
  try {
    await loadCourse();
  } catch (e) {
    app.innerHTML = '<p class="feedback bad">Не удалось загрузить учебный материал. Проверьте сеть.</p>';
    return;
  }
  await loadSession();
  applyVisibility(isStaff());
  await useLanguage();
  loadLocal();
  await loadAudioIndex();
  sb.auth.onAuthStateChange(async (event) => {
    if (event === 'PASSWORD_RECOVERY') { recovery = true; route(); return; }
    if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') {
      const was = session.user?.id;
      await loadSession();
      applyVisibility(isStaff());
      await useLanguage();
      if (was !== session.user?.id) { loadLocal(); await loadAudioIndex(); syncFromServer().catch(() => {}); route(); }
    }
    if (event === 'USER_UPDATED') recovery = false;
  });
  window.addEventListener('hashchange', route);
  const off = document.getElementById('offline');
  const net = () => { off.hidden = navigator.onLine; if (navigator.onLine) flush(); };
  window.addEventListener('online', net); window.addEventListener('offline', net); net();
  await route();
  if (session.user) syncFromServer().then(() => { if (!location.hash.startsWith('#/lesson') && !location.hash.startsWith('#/review')) route(); }).catch(() => {});
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}

start();
