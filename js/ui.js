export const $ = (sel, root = document) => root.querySelector(sel);

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// h('div.card', {onclick}, child1, 'text', ...)
export function h(tag, attrs = {}, ...children) {
  const [name, ...classes] = tag.split('.');
  const node = document.createElement(name || 'div');
  if (classes.length) node.className = classes.join(' ');
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { children.unshift(attrs); attrs = {}; }
  for (const [key, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), v);
    else if (key === 'html') node.innerHTML = v;
    else if (key === 'class') node.className += ' ' + v;
    else node.setAttribute(key, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

export const ar = (text, cls = '') => h('span.ar' + (cls ? '.' + cls : ''), { lang: 'ar', dir: 'rtl' }, text);

let toastTimer;
export function toast(msg, ms = 2800) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}

export function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export const fmtDate = (t) => new Date(t).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export function progressBar(pct) {
  return h('div.progress', { title: pct + '%' }, h('span', { style: `width:${pct}%` }));
}

// Арабский отрывок с выделенной частью (место правила таджвида)
export function arHl(text, hl) {
  const span = document.createElement('span');
  span.className = 'ar'; span.lang = 'ar'; span.dir = 'rtl';
  const i = hl ? text.indexOf(hl) : -1;
  if (i < 0) { span.textContent = text; return span; }
  const mark = document.createElement('span');
  mark.className = 'hl'; mark.textContent = hl;
  span.append(text.slice(0, i), mark, text.slice(i + hl.length));
  return span;
}

// Оформление: тема и размер арабского текста (хранятся на устройстве)
const TOP = { green: '#1f5f4a', night: '#10231b', sepia: '#6b4a22' };
export function applyLook() {
  const r = document.documentElement, pref = localStorage.getItem('ms:theme') || 'green';
  const t = pref === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'green') : pref;
  r.dataset.theme = t;
  if (localStorage.getItem('ms:arsize') === 'large') r.dataset.ar = 'large'; else delete r.dataset.ar;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', TOP[t] || TOP.green);
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyLook);
