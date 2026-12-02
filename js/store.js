// Прогресс ученика: хранится на устройстве и отправляется в базу. Без сети копится очередь.
import { sb, session, isStaff } from './db.js';
import { REVIEW_DAYS } from './config.js';
import { course, courseElements } from './content.js';

const k = (name) => `ms:${session.user?.id || 'guest'}:${name}`;
const read = (name, def) => { try { return JSON.parse(localStorage.getItem(k(name))) ?? def; } catch { return def; } };
const write = (name, v) => localStorage.setItem(k(name), JSON.stringify(v));

export const state = { mastery: {}, progress: {}, history: [] };

export function loadLocal() {
  state.mastery = read('mastery', {});
  state.progress = read('progress', {});
  state.history = read('history', []);
}
function saveLocal() {
  write('mastery', state.mastery);
  write('progress', state.progress);
  write('history', state.history.slice(-500));
}

// ---- очередь отправки ----
function queue() { return read('queue', []); }
function setQueue(q) { write('queue', q); }
function enqueue(op) { const q = queue(); q.push(op); setQueue(q); flush(); }

let flushing = false;
export async function flush() {
  if (flushing || !session.user || !navigator.onLine) return;
  flushing = true;
  try {
    let q = queue();
    while (q.length) {
      const op = q[0];
      let error = null;
      if (op.t === 'attempt') ({ error } = await sb.from('attempts').insert(op.row));
      else if (op.t === 'mastery') {
        const m = state.mastery[op.id];
        if (m) ({ error } = await sb.from('mastery').upsert({ user_id: session.user.id, element_id: op.id,
          correct_count: m.c, wrong_count: m.w, streak: m.s, next_review: m.n ? new Date(m.n).toISOString() : null, updated_at: new Date(m.u).toISOString() }));
      } else if (op.t === 'progress') {
        const p = state.progress[op.id];
        if (p) ({ error } = await sb.from('lesson_progress').upsert({ user_id: session.user.id, lesson_id: op.id, status: p.status,
          best_score: p.best, passed_at: p.passedAt ? new Date(p.passedAt).toISOString() : null, updated_at: new Date().toISOString() }));
      }
      if (error && /fetch|network|Failed/i.test(error.message || '')) break; // нет сети — попробуем позже
      q = queue(); q.shift(); setQueue(q);
      // дубликаты одинаковых upsert убираем
      if (op.t !== 'attempt') { q = queue().filter((x) => !(x.t === op.t && x.id === op.id)); setQueue(q); }
    }
  } catch (_) { /* сеть пропала */ }
  flushing = false;
}
window.addEventListener('online', flush);

// ---- загрузка с сервера и слияние ----
export async function syncFromServer() {
  if (!session.user || !navigator.onLine) return;
  const uid = session.user.id;
  const [m, p, a] = await Promise.all([
    sb.from('mastery').select('*').eq('user_id', uid),
    sb.from('lesson_progress').select('*').eq('user_id', uid),
    sb.from('attempts').select('lesson_id,exercise_type,element_id,correct,is_test,created_at').eq('user_id', uid).order('created_at', { ascending: false }).limit(500),
  ]);
  for (const r of m.data || []) {
    const local = state.mastery[r.element_id];
    const u = Date.parse(r.updated_at);
    if (!local || local.u < u) state.mastery[r.element_id] = { c: r.correct_count, w: r.wrong_count, s: r.streak, n: r.next_review ? Date.parse(r.next_review) : null, u };
  }
  for (const r of p.data || []) {
    const local = state.progress[r.lesson_id];
    const passed = r.status === 'passed' || local?.status === 'passed';
    state.progress[r.lesson_id] = { ...local, status: passed ? 'passed' : 'started', best: Math.max(r.best_score, local?.best || 0),
      passedAt: local?.passedAt || (r.passed_at ? Date.parse(r.passed_at) : null), note: local?.note };
  }
  if (a.data?.length) {
    const server = a.data.map((r) => ({ t: Date.parse(r.created_at), lesson: r.lesson_id, type: r.exercise_type, el: r.element_id, ok: r.correct, test: r.is_test })).reverse();
    const lastServer = server.at(-1)?.t || 0;
    state.history = [...server, ...state.history.filter((h) => h.t > lastServer)];
  }
  saveLocal();
  flush();
}

// ---- запись ответов ----
export function recordAnswer({ lesson, type, el, ok, test = false }) {
  const now = Date.now();
  if (el) {
    const m = state.mastery[el] || { c: 0, w: 0, s: 0, n: null, u: now };
    if (ok) { m.c++; m.s++; m.n = now + REVIEW_DAYS[Math.min(m.s, REVIEW_DAYS.length) - 1] * 864e5; }
    else { m.w++; m.s = 0; m.n = now; }
    m.u = now;
    state.mastery[el] = m;
  }
  state.history.push({ t: now, lesson, type, el, ok, test });
  saveLocal();
  enqueue({ t: 'attempt', row: { lesson_id: lesson, exercise_type: type, element_id: el || null, correct: ok, is_test: test } });
  if (el) enqueue({ t: 'mastery', id: el });
}

// Отметки, которые хранятся только на устройстве: самопроверка экзамена, неудачные попытки
export function setLessonMeta(lessonId, patch) {
  const p = state.progress[lessonId] || { status: 'started', best: 0, passedAt: null };
  Object.assign(p, patch);
  state.progress[lessonId] = p;
  saveLocal();
}

export function setLessonResult(lessonId, score, passed, note) {
  const p = state.progress[lessonId] || { status: 'started', best: 0, passedAt: null };
  p.best = Math.max(p.best, score);
  if (passed && p.status !== 'passed') { p.status = 'passed'; p.passedAt = Date.now(); }
  if (note) p.note = note;
  state.progress[lessonId] = p;
  saveLocal();
  enqueue({ t: 'progress', id: lessonId });
}

export function startLesson(lessonId) {
  if (!state.progress[lessonId]) { state.progress[lessonId] = { status: 'started', best: 0, passedAt: null }; saveLocal(); enqueue({ t: 'progress', id: lessonId }); }
}

// ---- расчёты ----
export const isMastered = (m) => !!m && m.c >= 3 && m.s >= 2;

export function lessonStatus(lesson) {
  const p = state.progress[lesson.id];
  if (p?.status === 'passed') return 'passed';
  // черновой модуль преподаватель просматривает без последовательной блокировки
  if (isStaff() && course.data.modules.find((m) => m.id === lesson.module)?.status === 'draft') return p ? 'current' : 'open';
  const i = course.lessons.indexOf(lesson);
  // предыдущий обычный урок (входные тесты в цепочке не участвуют)
  let j = i - 1;
  while (j >= 0 && course.lessons[j].kind === 'entry') j--;
  if (lesson.kind === 'entry') return j >= 0 && state.progress[course.lessons[j].id]?.status === 'passed' ? 'passed' : 'open';
  if (j < 0) return p ? 'current' : 'open';
  const prev = course.lessons[j];
  return state.progress[prev.id]?.status === 'passed' ? (p ? 'current' : 'open') : 'locked';
}

export function masteryPercent(elements = courseElements()) {
  if (!elements.length) return 0;
  const done = elements.filter((e) => isMastered(state.mastery[e.id])).length;
  return Math.round((done / elements.length) * 100);
}

// Что повторить: просроченные и проблемные элементы из открытых уроков
export function dueElements(limit = 12) {
  const now = Date.now();
  const opened = new Set(Object.keys(state.progress));
  const list = courseElements().filter((e) => opened.has(e.lesson));
  const scored = list.map((e) => {
    const m = state.mastery[e.id];
    if (!m) return { e, score: 1 };
    let score = 0;
    if (m.n && m.n <= now) score += 2;
    if (m.w > m.c) score += 3;
    if (m.s === 0 && m.w > 0) score += 2;
    return { e, score };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((x) => x.e);
}
