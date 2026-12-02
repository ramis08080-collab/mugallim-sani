// Прогресс ученика: хранится на устройстве и отправляется в базу. Без сети копится очередь.
import { sb, session, isStaff } from './db.js';
import { SRS } from './config.js';
import { course, courseElements } from './content.js';

const k = (name) => `ms:${session.user?.id || 'guest'}:${name}`;
const read = (name, def) => { try { return JSON.parse(localStorage.getItem(k(name))) ?? def; } catch { return def; } };
const write = (name, v) => localStorage.setItem(k(name), JSON.stringify(v));

export const state = { mastery: {}, progress: {}, history: [], day: null, days: {}, norm: null };

export function loadLocal() {
  state.mastery = read('mastery', {});
  state.progress = read('progress', {});
  state.history = read('history', []);
  state.day = read('day', null);
  state.days = read('days', {});
  state.norm = read('norm', null);
}
function saveLocal() {
  write('mastery', state.mastery);
  write('progress', state.progress);
  write('history', state.history.slice(-500));
  write('day', state.day);
  write('days', state.days);
  write('norm', state.norm);
}
export const saveState = saveLocal;
// отправить на сервер состояние дня или выбранную норму
export function syncDay() { if (state.day) enqueue({ t: 'day', id: state.day.date }); }
export function syncNorm() { enqueue({ t: 'norm', id: 'norm' }); }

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
          correct_count: m.c, wrong_count: m.w, streak: m.s, interval_days: m.iv || null, first_seen: m.f ? new Date(m.f).toISOString() : null, lapses: m.l || 0, next_review: m.n ? new Date(m.n).toISOString() : null, updated_at: new Date(m.u).toISOString() }));
      } else if (op.t === 'day') {
        const d = state.day?.date === op.id ? state.day : null;
        if (d) ({ error } = await sb.from('daily_log').upsert({ user_id: session.user.id, day: d.date, norm: state.norm, fresh_count: d.fresh.length, review_count: d.review.length,
          steps: d.steps, done: d.done, completed_at: d.done ? new Date().toISOString() : null, updated_at: new Date().toISOString() }));
        if (d?.done && !error) await sb.rpc('complete_day');
      } else if (op.t === 'norm') {
        ({ error } = await sb.from('profiles').update({ norm: state.norm }).eq('id', session.user.id));
      } else if (op.t === 'progress') {
        // «пройден» ставит только сервер; ученик записывает лишь начало урока
        ({ error } = await sb.from('lesson_progress').upsert({ user_id: session.user.id, lesson_id: op.id, status: 'started', best_score: 0 }, { onConflict: 'user_id,lesson_id', ignoreDuplicates: true }));
      } else if (op.t === 'done') {
        ({ error } = await sb.rpc('mark_done', { p_lesson: op.id }));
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
    if (!local || local.u < u) state.mastery[r.element_id] = { f: r.first_seen ? Date.parse(r.first_seen) : local?.f, l: r.lapses ?? local?.l, iv: r.interval_days || undefined, c: r.correct_count, w: r.wrong_count, s: r.streak, n: r.next_review ? Date.parse(r.next_review) : null, u };
  }
  for (const r of p.data || []) {
    const local = state.progress[r.lesson_id];
    // сервер — источник истины: если преподаватель вернул урок на повторение, он снова «начат»
    const passed = r.status === 'passed';
    state.progress[r.lesson_id] = { ...local, status: passed ? 'passed' : 'started', best: Math.max(r.best_score, local?.best || 0),
      passedAt: passed ? (r.passed_at ? Date.parse(r.passed_at) : local?.passedAt) : null, note: local?.note, golden: !!r.golden_at, returned: !!r.returned_at && !passed };
  }
  for (const r of a.data || []) { const d = dayKey(Date.parse(r.created_at)); if (!state.days[d]) state.days[d] = { n: 1 }; }
  // норма и выполненные дни — с сервера (для другого устройства)
  const [pr, dl] = await Promise.all([sb.from('profiles').select('norm').eq('id', uid).single(), sb.from('daily_log').select('day,done').eq('user_id', uid).order('day', { ascending: false }).limit(60)]);
  if (!state.norm && pr.data?.norm) state.norm = pr.data.norm;
  for (const r of dl.data || []) state.days[r.day] = { ...(state.days[r.day] || { n: 1 }), done: r.done || state.days[r.day]?.done };
  if (a.data?.length) {
    const server = a.data.map((r) => ({ t: Date.parse(r.created_at), lesson: r.lesson_id, type: r.exercise_type, el: r.element_id, ok: r.correct, test: r.is_test })).reverse();
    const lastServer = server.at(-1)?.t || 0;
    state.history = [...server, ...state.history.filter((h) => h.t > lastServer)];
  }
  saveLocal();
  flush();
}

// ---- запись ответов ----
export const dayKey = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const startOfDay = (t = Date.now()) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
// интервал элемента в днях: сохранённый или восстановленный из дат (если запись пришла с сервера)
export const intervalOf = (m) => m.iv || (m.n && m.u ? Math.max(1, Math.round((m.n - m.u) / 864e5)) : 1);
export const stageOf = (m) => { if (!m) return 0; const iv = intervalOf(m); return iv < 3 ? 1 : iv < 7 ? 2 : iv < 14 ? 3 : iv < 30 ? 4 : 5; };

// Интервальное повторение. r: 0 — ошибка, 1 — трудно, 2 — нормально, 3 — легко. srs:false — только журнал, без повторения.
export function recordAnswer({ lesson, type, el, ok, test = false, r, srs = true }) {
  const now = Date.now();
  if (el && srs) {
    let m = state.mastery[el];
    const tomorrow = startOfDay(now) + 864e5;
    if (!m) {
      // первое знакомство: завтра на повторение
      m = { c: ok ? 1 : 0, w: ok ? 0 : 1, s: ok ? 1 : 0, iv: 1, n: tomorrow, f: now, l: 0, u: now };
    } else if (ok) {
      m.c++; m.s++;
      const due = !m.n || m.n <= now, learnedToday = m.f && dayKey(m.f) === dayKey(now) && intervalOf(m) <= 1;
      if (due && !learnedToday) {
        const base = intervalOf(m), k = r === 1 ? SRS.hard : r === 3 ? SRS.easy : SRS.normal;
        m.iv = Math.min(SRS.capDays, Math.max(base + (r === 1 ? 0 : r === 3 ? 2 : 1), Math.round(base * k)));
        m.n = startOfDay(now) + m.iv * 864e5;
      }
      m.u = now;
    } else {
      m.w++; m.s = 0; m.l = (m.l || 0) + 1;
      m.iv = Math.max(1, Math.floor(intervalOf(m) / 4));
      m.n = tomorrow; m.u = now;
    }
    state.mastery[el] = m;
  }
  state.history.push({ t: now, lesson, type, el, ok, test });
  state.days[dayKey(now)] = { ...(state.days[dayKey(now)] || {}), n: (state.days[dayKey(now)]?.n || 0) + 1 };
  saveLocal();
  enqueue({ t: 'attempt', row: { lesson_id: lesson, exercise_type: type, element_id: el || null, correct: ok, is_test: test } });
  if (el && srs) enqueue({ t: 'mastery', id: el });
}

// Серия дней: сколько дней подряд (до сегодня или вчера) были занятия
export function streak() {
  let n = 0, t = startOfDay();
  if (!state.days[dayKey(t)]) t -= 864e5;
  while (state.days[dayKey(t)]) { n++; t -= 864e5; }
  return n;
}

// Элементы, срок повторения которых наступил: сначала самые просроченные, затем с большим числом ошибок
export function dueNow() {
  const now = Date.now();
  return courseElements().filter((e) => { const m = state.mastery[e.id]; return m && m.n && m.n <= now; })
    .sort((a, b) => (state.mastery[a.id].n - state.mastery[b.id].n) || (state.mastery[b.id].w - state.mastery[a.id].w));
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
  if (passed && p.status !== 'passed') { p.status = 'passed'; p.passedAt = Date.now(); p.returned = false; }
  if (passed && score >= 90) p.golden = true;
  if (note) p.note = note;
  state.progress[lessonId] = p;
  saveLocal();
}

// Урок без теста (вступление, чтение суры): отметка уходит на сервер, без сети — из очереди
export function markDone(lessonId, note) {
  setLessonResult(lessonId, 100, true, note);
  enqueue({ t: 'done', id: lessonId });
}

// Тест на сервере: билет и сдача
export async function testStart(lessonId) {
  const { data, error } = await sb.rpc('test_start', { p_lesson: lessonId });
  if (error) throw error;
  return data;
}
export async function testSubmit(session_id, results) {
  const { data, error } = await sb.rpc('test_submit', { p_session: session_id, p_answers: results.map((r) => ({ e: r.el.id, ...r.ans })) });
  if (error) throw error;
  return data;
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
