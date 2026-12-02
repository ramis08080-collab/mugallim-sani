// Тренировка дня, быстрый тест, очки и рейтинг группы (механики из «Класса арабского»)
import { h, shuffle } from './ui.js';
import { sb, session } from './db.js';
import { course, courseElements, lessonElements } from './content.js';
import { state, dueNow, isMastered, testStart, testSubmit } from './store.js';
import { chooseSpec, runSequence, weighted } from './exercises.js';
import { currentLesson } from './day.js';

const started = () => courseElements().filter((e) => state.mastery[e.id]);
const uniq = (list) => [...new Map(list.filter(Boolean).map((e) => [e.id, e])).values()];

// Быстрый тест: срок повторения → с ошибками → текущий урок → любые начатые
function quickPick() {
  const cur = currentLesson();
  return uniq([...dueNow(), ...weighted(started().filter((e) => state.mastery[e.id].w > 0 && !isMastered(state.mastery[e.id])), 10),
    ...(cur ? shuffle(lessonElements(cur)) : []), ...shuffle(started())]).filter((e) => e.kind !== 'name').slice(0, 10);
}

// Тренировка дня: выученное сегодня (не раньше чем через 4 часа), просроченное и нетронутое сегодня, с 2+ ошибками
function trainPick() {
  const now = Date.now(), day0 = new Date().setHours(0, 0, 0, 0);
  const today = new Set(state.day?.review || []);
  const fresh = started().filter((e) => { const m = state.mastery[e.id]; return m.f >= day0 && now - m.f >= 4 * 3600e3; }).slice(0, 6);
  const due = dueNow().filter((e) => !today.has(e.id) && state.mastery[e.id].u < day0).sort((a, b) => state.mastery[b.id].w - state.mastery[a.id].w);
  const hard = started().filter((e) => state.mastery[e.id].w >= 2);
  return uniq([...fresh, ...due, ...hard]).slice(0, 10);
}

export async function viewQuick(root, kind = 'quick') {
  root.innerHTML = '';
  const title = kind === 'train' ? 'Тренировка дня' : 'Быстрый тест';
  root.append(h('h1', title));
  const list = kind === 'train' ? trainPick() : quickPick();
  if (list.length < 2) { root.append(h('div.card', kind === 'train' ? 'Для тренировки пока нет материала: она собирается из выученного сегодня (через 4 часа) и из трудных элементов.' : 'Сначала пройдите норму или урок — тест собирается из пройденного.'), h('a.btn', { href: '#/' }, 'На главную')); return; }
  const pool = uniq([...started(), ...list]);
  const specs = list.map((e) => chooseSpec(e, pool, 4)).filter(Boolean);
  let ticket = null;
  try { ticket = await testStart(kind); } catch (_) { /* без сети — без очков */ }
  const body = h('div'); root.append(body);
  runSequence(body, specs, { lesson: { id: kind }, test: true, title, onDone: async (res) => {
    body.innerHTML = '';
    let server = null;
    if (ticket) try { server = await testSubmit(ticket, res); } catch (_) { /* покажем локальный результат */ }
    const ok = server ? server.correct : res.filter((r) => r.ok).length;
    body.append(h('div.card.stack', h('h2', { style: 'margin:0' }, `Верно: ${ok} из ${res.length}`),
      server?.too_fast ? h('p.feedback.bad', 'Ответы даны слишком быстро — очки не начислены.') : server?.xp ? h('p', `Очки: +${server.xp}`) : h('p.muted.small', server ? 'Дневной предел очков за тренировки уже набран.' : 'Нет сети: очки не начислены.'),
      h('p.muted.small', 'Ошибки вернутся на повторение завтра.'), h('div.row', h('a.btn', { href: '#/' }, 'На главную'))));
  } });
}

// Блоки главной: тренировки, очки, рейтинг группы (если преподаватель его включил)
export async function homeExtras(box) {
  box.append(h('div.card.spread', h('div', h('b', 'Короткое занятие'), h('div.muted.small', '10 вопросов: то, что пора повторить, и то, что давалось трудно.')),
    h('div.row', h('a.btn.secondary', { href: '#/train' }, 'Тренировка дня'), h('a.btn.secondary', { href: '#/quick' }, 'Быстрый тест'))));
  if (!session.user || !navigator.onLine) return;
  try {
    const monday = new Date(); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    const since = monday.toISOString().slice(0, 10);
    const [{ data: xp }, { data: gm }] = await Promise.all([
      sb.from('xp_log').select('amount,day').eq('user_id', session.user.id),
      sb.from('group_members').select('group_id, groups(id,name,board_enabled)').eq('student_id', session.user.id)]);
    const total = (xp || []).reduce((s, r) => s + r.amount, 0), week = (xp || []).filter((r) => r.day >= since).reduce((s, r) => s + r.amount, 0);
    if (total) box.append(h('p.muted.small', `Очки: ${total} · за эту неделю: ${week}. Очки даются за выполненную норму, сданные тесты и тренировки.`));
    for (const g of (gm || []).map((x) => x.groups).filter((g) => g?.board_enabled)) {
      const { data: rows } = await sb.rpc('group_board', { p_group: g.id, p_period: 'week' });
      if (!rows?.length) continue;
      box.append(h('div.card', h('h3', { style: 'margin:0 0 8px' }, `Группа «${g.name}»: очки за неделю`),
        h('table.tbl', rows.map((r, i) => h('tr', { style: r.student_id === session.user.id ? 'font-weight:700' : '' }, h('td', String(i + 1)), h('td', (r.full_name || 'без имени') + (r.student_id === session.user.id ? ' (вы)' : '')), h('td', String(r.xp)), h('td.muted.small', `уроков: ${r.lessons}`)))),
        h('p.muted.small', 'Рейтинг считается с понедельника.')));
    }
  } catch (_) { /* блок необязателен */ }
}
