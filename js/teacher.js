import { h, ar, toast, fmtDate, progressBar } from './ui.js';
import { sb, session, isAdmin } from './db.js';
import { course, el, courseElements, lessonElements } from './content.js';
import { audio, loadAudioIndex, publicUrl, play } from './audio.js';
import { SUPABASE_URL } from './config.js';
import { ERROR_TYPES, AUDIO_BUCKET, SUBMISSIONS_BUCKET } from './config.js';

const MASTERED = (m) => m.correct_count >= 3 && m.streak >= 2;

function tabs(active) {
  const list = [['groups', 'Группы и ученики'], ['audio', 'Записи чтеца']];
  if (isAdmin()) list.push(['roles', 'Роли']);
  return h('div.tabs', list.map(([id, label]) => h('a', { href: `#/teacher/${id}`, class: id === active ? 'active' : '' }, label)));
}

export async function viewTeacher(root, tab = 'groups', arg) {
  root.innerHTML = '';
  root.append(h('h1', 'Кабинет преподавателя'), tabs(tab));
  const body = h('div'); root.append(body);
  if (tab === 'groups') return arg ? groupView(body, arg) : groupsView(body);
  if (tab === 'student') return studentView(body, arg);
  if (tab === 'reviews') return reviewsView(body);
  if (tab === 'audio') return audioView(body);
  if (tab === 'roles' && isAdmin()) return rolesView(body);
}

// ---------- группы ----------
async function groupsView(body) {
  const name = h('input', { placeholder: 'Название группы, например «Взрослые, вторник»' });
  body.append(h('div.card', h('h3', 'Новая группа'), h('div.field-inline', name, h('button.btn', { type: 'button', onclick: async () => {
    if (!name.value.trim()) return;
    const { error } = await sb.from('groups').insert({ name: name.value.trim(), teacher_id: session.user.id });
    if (error) return toast(error.message);
    viewTeacher(document.querySelector('#app'), 'groups');
  } }, 'Создать')), h('p.muted.small', 'После создания дайте ученикам код группы: они вводят его в «Настройках».')));
  const { data, error } = await sb.from('groups').select('id,name,join_code,teacher_id,group_members(count)').order('created_at');
  if (error) return body.append(h('p.feedback.bad', error.message));
  if (!data.length) return body.append(h('p.muted', 'Групп пока нет.'));
  body.append(h('div.card', h('table.tbl', h('tr', h('th', 'Группа'), h('th', 'Код'), h('th', 'Учеников'), h('th', '')),
    data.map((g) => h('tr', h('td', g.name, g.teacher_id !== session.user.id ? h('span.muted.small', ' (чужая)') : ''), h('td', h('b', g.join_code)), h('td', g.group_members?.[0]?.count ?? 0),
      h('td', h('a.btn.sm.secondary', { href: `#/teacher/groups/${g.id}` }, 'Открыть')))))));
}

async function groupView(body, groupId) {
  const { data: g } = await sb.from('groups').select('*').eq('id', groupId).single();
  if (!g) return body.append(h('p', 'Группа не найдена.'));
  body.append(h('div.spread', h('h2', g.name), h('span', 'Код для учеников: ', h('b', { style: 'font-size:20px' }, g.join_code))));
  const { data: members } = await sb.from('group_members').select('student_id, joined_at, profiles(full_name)').eq('group_id', groupId);
  if (!members?.length) return body.append(h('div.card', 'В группе пока нет учеников.'));
  const ids = members.map((m) => m.student_id);
  const since = new Date(Date.now() - 6 * 864e5).toISOString().slice(0, 10);
  const [prog, mast, subs, last, days] = await Promise.all([
    sb.from('lesson_progress').select('user_id,lesson_id,status,best_score').in('user_id', ids),
    sb.from('mastery').select('user_id,correct_count,streak').in('user_id', ids),
    sb.from('submissions').select('student_id,status').in('student_id', ids).eq('status', 'pending'),
    sb.from('attempts').select('user_id,created_at').in('user_id', ids).order('created_at', { ascending: false }).limit(1000),
    sb.from('daily_log').select('user_id,day,done,norm').in('user_id', ids).gte('day', since),
  ]);
  const total = courseElements().length;
  const tbl = h('table.tbl', h('tr', h('th', 'Ученик'), h('th', 'Уроков пройдено'), h('th', 'Освоено'), h('th', 'Норма за 7 дней'), h('th', 'Последнее занятие'), h('th', '')));
  for (const m of members) {
    const id = m.student_id;
    const passed = (prog.data || []).filter((p) => p.user_id === id && p.status === 'passed').length;
    const mastered = (mast.data || []).filter((x) => x.user_id === id && MASTERED(x)).length;
    const pct = Math.round((mastered / total) * 100);
    const pending = (subs.data || []).filter((s) => s.student_id === id).length;
    const lastAt = (last.data || []).find((a) => a.user_id === id)?.created_at;
    tbl.append(h('tr', h('td', m.profiles?.full_name || 'без имени'), h('td', `${passed} из ${course.lessons.length}`), h('td', { style: 'min-width:110px' }, progressBar(pct), h('span.small', pct + '%')),
      h('td', (() => { const d = (days.data || []).filter((x) => x.user_id === id); const n = d.filter((x) => x.done).length; return d.length ? h('span.badge' + (n >= 5 ? '.ok' : n ? '' : '.grey'), `${n} из 7`) : h('span.muted', '—'); })()),
      h('td.small', lastAt ? fmtDate(lastAt) : '—'),
      h('td', h('a.btn.sm.secondary', { href: `#/teacher/student/${id}` }, 'Подробно'),
        g.teacher_id === session.user.id ? h('button.btn.sm.ghost', { type: 'button', onclick: async () => {
          if (!confirm('Убрать ученика из группы? Его прогресс сохранится.')) return;
          await sb.from('group_members').delete().eq('group_id', groupId).eq('student_id', id);
          viewTeacher(document.querySelector('#app'), 'groups', groupId);
        } }, 'Убрать') : null)));
  }
  body.append(h('div.card', { style: 'overflow-x:auto' }, tbl));
}

async function studentView(body, id) {
  const [{ data: p }, prog, mast, att, subs, self] = await Promise.all([
    sb.from('profiles').select('*').eq('id', id).single(),
    sb.from('lesson_progress').select('*').eq('user_id', id),
    sb.from('mastery').select('*').eq('user_id', id),
    sb.from('attempts').select('*').eq('user_id', id).order('created_at', { ascending: false }).limit(60),
    sb.from('submissions').select('*').eq('student_id', id).order('created_at', { ascending: false }),
    sb.from('attempts').select('lesson_id,exercise_type,element_id,correct,created_at').eq('user_id', id).like('exercise_type', 'self-%').order('created_at', { ascending: false }).limit(500),
  ]);
  if (!p) return body.append(h('p', 'Нет доступа к этому ученику.'));
  body.append(h('h2', p.full_name || 'Ученик'));
  const pmap = Object.fromEntries((prog.data || []).map((r) => [r.lesson_id, r]));
  body.append(h('div.card', h('h3', 'Уроки'), h('table.tbl', h('tr', h('th', 'Урок'), h('th', 'Статус'), h('th', 'Лучший тест')),
    course.lessons.map((l) => { const r = pmap[l.id]; return h('tr', h('td', l.title), h('td', r ? (r.status === 'passed' ? h('span.badge.ok', 'пройден') : h('span.badge', 'начат')) : h('span.badge.grey', '—')), h('td', r?.best_score ? r.best_score + '%' : '')); }))));
  // слабые места: элементы с наибольшим числом ошибок
  const weak = (mast.data || []).filter((r) => r.wrong_count > 0 && el(r.element_id)).sort((a, b) => b.wrong_count - a.wrong_count).slice(0, 12);
  body.append(h('div.card', h('h3', 'Слабые места'), weak.length ? h('table.tbl', h('tr', h('th', 'Элемент'), h('th', 'Что это'), h('th', 'Урок'), h('th', 'Ошибок'), h('th', 'Верно')),
    weak.map((r) => { const e = el(r.element_id); return h('tr', h('td.ar', { lang: 'ar' }, e.ar), h('td.small', e.label || ''), h('td.small', course.lessonById.get(e.lesson)?.title || ''), h('td', String(r.wrong_count)), h('td', String(r.correct_count))); }))
    : h('p.muted', 'Ошибок пока нет.')));
  // самопроверка чтения (уровни с самостоятельной аттестацией)
  const sc = self.data || [];
  if (sc.length) {
    const n = (t) => sc.filter((r) => r.exercise_type === t).length;
    const exam = sc.find((r) => r.exercise_type === 'self-exam');
    body.append(h('div.card', h('h3', 'Самопроверка чтения'), h('p', `Ученик сам оценил своё чтение: «получилось» — ${n('self-ok')}, «есть ошибки» — ${n('self-bad')}, «не уверен» — ${n('self-unsure')}.`),
      exam ? h('p', `Самопроверка на экзамене (${fmtDate(exam.created_at)}): ${exam.correct ? 'по всем пунктам «да»' : 'есть пункты «не всегда» или «не уверен»'}.`) : null,
      h('p.muted.small', 'Это самооценка ученика, преподаватель записи не слушает. Сравните её с результатами тестов: если самооценка высокая, а в тестах много ошибок — ученику стоит повторить материал.')));
  }
  const mmap = Object.fromEntries((mast.data || []).map((r) => [r.element_id, r]));
  const vmap = {};
  for (const s of subs.data || []) if (s.verdict && !vmap[s.element_id]) vmap[s.element_id] = s.verdict;
  const vl = { correct: ['читает верно', 'ok'], minor: ['неточность', 'warn'], error: ['ошибка', 'bad'] };
  for (const l of course.lessons.filter((x) => x.kind !== 'intro')) {
    const els = lessonElements(l);
    if (!els.length) continue;
    body.append(h('div.card', h('h3', l.title), h('table.tbl', h('tr', h('th', 'Элемент'), h('th', 'Узнаёт')),
      els.map((e) => { const m = mmap[e.id]; const v = vl[vmap[e.id]];
        return h('tr', h('td.ar', { lang: 'ar' }, e.ar), h('td', m ? [MASTERED(m) ? h('span.badge.ok', 'освоено') : h('span.badge', 'в работе'), h('span.small.muted', ` ${m.correct_count}✓ ${m.wrong_count}✗`)] : h('span.muted', '—'))); }))));
  }
  body.append(h('div.card', h('h3', 'Последние ответы'), (att.data || []).length ? h('table.tbl', h('tr', h('th', 'Когда'), h('th', 'Урок'), h('th', 'Задание'), h('th', 'Элемент'), h('th', '')),
    att.data.map((a) => h('tr', h('td.small', fmtDate(a.created_at)), h('td.small', course.lessonById.get(a.lesson_id)?.title || a.lesson_id), h('td.small', (a.is_test ? 'тест · ' : '') + a.exercise_type),
      h('td', a.element_id ? ar(el(a.element_id)?.ar || a.element_id) : ''), h('td', a.correct ? '✓' : '✗')))) : h('p.muted', 'Нет.')));
}

// ---------- проверка записей ----------
async function reviewsView(body) {
  const onlyPending = h('input', { type: 'checkbox', checked: true, style: 'width:auto' });
  const list = h('div');
  body.append(h('label', { style: 'display:flex;gap:8px;align-items:center;color:var(--ink)' }, onlyPending, 'Только непроверенные'), list);
  const load = async () => {
    list.innerHTML = '<p class="muted">Загрузка…</p>';
    let q = sb.from('submissions').select('*, profiles!submissions_student_id_fkey(full_name)').order('created_at', { ascending: true }).limit(100);
    if (onlyPending.checked) q = q.eq('status', 'pending');
    const { data, error } = await q;
    list.innerHTML = '';
    if (error) return list.append(h('p.feedback.bad', error.message));
    if (!data.length) return list.append(h('div.card', 'Записей для проверки нет.'));
    for (const s of data) list.append(await reviewCard(s));
  };
  onlyPending.onchange = load;
  load();
}

async function reviewCard(s) {
  const e = el(s.element_id);
  const { data: signed } = await sb.storage.from(SUBMISSIONS_BUCKET).createSignedUrl(s.audio_path, 3600);
  const player = h('audio', { controls: true, src: signed?.signedUrl || '', preload: 'none', style: 'width:100%;max-width:340px' });
  let verdict = s.verdict;
  const vbtns = h('div.row');
  const opts = [['correct', 'Верно'], ['minor', 'Мелкая неточность'], ['error', 'Ошибка']];
  const paint = () => [...vbtns.children].forEach((b, i) => (b.className = 'btn sm ' + (opts[i][0] === verdict ? '' : 'secondary')));
  opts.forEach(([v, label]) => vbtns.append(h('button', { type: 'button', onclick: () => { verdict = v; paint(); } }, label)));
  paint();
  const type = h('select', h('option', { value: '' }, 'тип ошибки (если есть)'), ERROR_TYPES.map((t) => h('option', { value: t, selected: s.error_type === t }, t)));
  const comment = h('textarea', { rows: 2, placeholder: 'Комментарий ученику' }, s.comment || '');
  const save = h('button.btn', { type: 'button' }, 'Сохранить оценку');
  const card = h('div.card.stack',
    h('div.spread', h('div', h('b', s.profiles?.full_name || 'Ученик'), h('span.muted.small', ' · ' + fmtDate(s.created_at) + ' · ' + (course.lessonById.get(s.lesson_id)?.title || s.lesson_id))),
      s.status === 'reviewed' ? h('span.badge.ok', 'проверено') : h('span.badge.warn', 'ждёт')),
    h('div.row', h('span', { style: 'font-size:46px' }, ar(e?.ar || s.element_id)), audio.index[s.element_id] ? h('button.btn.sm.secondary', { type: 'button', onclick: () => play(s.element_id, { times: 1 }) }, '▶ Эталон') : h('span.muted.small', 'эталона нет')),
    h('div', h('span.muted.small', 'Запись ученика:'), player), vbtns, type, comment, save);
  save.onclick = async () => {
    if (!verdict) return toast('Выберите оценку');
    const { error } = await sb.from('submissions').update({ status: 'reviewed', verdict, error_type: type.value || null, comment: comment.value.trim() || null, reviewer_id: session.user.id, reviewed_at: new Date().toISOString() }).eq('id', s.id);
    if (error) return toast(error.message);
    toast('Оценка сохранена'); card.style.opacity = '.5';
  };
  return card;
}

// ---------- эталонные записи ----------
async function audioView(body) {
  await loadAudioIndex();
  body.append(h('div.card.info', 'Загрузите запись квалифицированного чтеца для каждого элемента (mp3, m4a, wav, ogg). Ученики слышат запись только после того, как её примет второй проверяющий. Отдельная медленная запись нужна для трудных букв.'));
  body.append(synthPanel());
  const reciter = h('input', { placeholder: 'Имя чтеца (сохраняется с записью)', value: localStorage.getItem('ms:reciter') || '' });
  reciter.onchange = () => localStorage.setItem('ms:reciter', reciter.value);
  body.append(h('div.card', h('label', 'Чтец'), reciter));
  const sections = [
    ['Вступление: названия букв алфавита', course.data.alphabet.map((a) => el(a.id))],
    ...course.lessons.filter((l) => l.kind !== 'intro').map((l) => [l.title, lessonElements(l)]),
  ];
  const seen = new Set();
  let total = 0, approved = 0;
  for (const [title, els] of sections) {
    const rows = els.filter((e) => { if (seen.has(e.id) || (title.startsWith('Вступление') && e.kind === 'letter')) return false; seen.add(e.id); return true; });
    if (!rows.length) continue;
    const tbl = h('table.tbl', h('tr', h('th', ''), h('th', 'Элемент'), h('th', 'Запись'), h('th', 'Медленная'), h('th', 'Статус'), h('th', 'Синтез')));
    for (const e of rows) { total++; if (audio.index[e.id]?.approved) approved++; tbl.append(audioRow(e, reciter)); }
    body.append(h('div.card', { style: 'overflow-x:auto' }, h('h3', title), tbl));
  }
  body.insertBefore(h('div.card', h('b', `Принято записей: ${approved} из ${total}`), progressBar(Math.round((approved / total) * 100))), body.children[1]);
}

function audioRow(e, reciterInput) {
  const tr = h('tr');
  const render = () => {
    const r = audio.index[e.id];
    tr.innerHTML = '';
    const file = (slow) => {
      const input = h('input', { type: 'file', accept: 'audio/*', style: 'display:none' });
      input.onchange = () => input.files[0] && upload(e, input.files[0], slow, reciterInput.value).then(render);
      const has = slow ? r?.slow_path : r?.path;
      return h('div.row', has ? h('button.btn.sm.secondary', { type: 'button', onclick: () => new Audio(publicUrl(has)).play() }, '▶') : null,
        h('button.btn.sm' + (has ? '.ghost' : '.secondary'), { type: 'button', disabled: slow && !r, onclick: () => input.click() }, has ? 'заменить' : 'загрузить'), input);
    };
    let status;
    if (!r) status = h('span.badge.grey', 'нет записи');
    else if (r.approved) status = h('span.badge.ok', 'принята');
    else {
      const mine = r.uploaded_by === session.user.id;
      status = h('div', h('span.badge.warn', 'ждёт приёмки'), ' ',
        h('button.btn.sm', { type: 'button', onclick: async () => {
          if (mine && !isAdmin()) return toast('Запись должен принять другой проверяющий.');
          if (mine && !confirm('Вы сами загрузили эту запись. Принять без второго проверяющего?')) return;
          const { error } = await sb.from('reference_audio').update({ approved: true, approved_by: session.user.id, updated_at: new Date().toISOString() }).eq('element_id', e.id);
          if (error) return toast(error.message);
          r.approved = true; render();
        } }, 'Принять'));
    }
    const sy = audio.synth[e.id];
    const synthCell = !sy ? h('span.muted.small', e.quran ? 'не для Корана' : '—') : h('div.row',
      h('button.btn.sm.secondary', { type: 'button', onclick: () => new Audio(publicUrl(sy.path)).play() }, '▶'),
      h('button.btn.sm.ghost', { type: 'button', onclick: async () => {
        const { error } = await sb.from('synth_audio').update({ enabled: !sy.enabled }).eq('element_id', e.id);
        if (error) return toast(error.message);
        sy.enabled = !sy.enabled; render();
      } }, sy.enabled ? 'отключить' : 'включить'), sy.enabled ? null : h('span.badge.grey', 'выкл'));
    tr.append(h('td.ar', { lang: 'ar' }, e.ar), h('td.small', e.label, e.quran ? h('div.muted', `${e.quran.number}:${e.quran.ayah}`) : null, h('div.muted', { style: 'font-size:11px' }, e.id)), h('td', file(false)), h('td', file(true)), h('td', status), h('td', synthCell));
  };
  render();
  return tr;
}

async function upload(e, file, slow, reciter) {
  const ext = (file.name.split('.').pop() || 'mp3').toLowerCase();
  const path = `${e.id}/${slow ? 'slow' : 'main'}-${Date.now()}.${ext}`;
  toast('Загрузка…');
  const up = await sb.storage.from(AUDIO_BUCKET).upload(path, file, { contentType: file.type || 'audio/mpeg', upsert: false });
  if (up.error) return toast('Ошибка: ' + up.error.message);
  const prev = audio.index[e.id];
  const row = { element_id: e.id, path: slow ? prev.path : path, slow_path: slow ? path : prev?.slow_path || null, reciter: reciter || prev?.reciter || null,
    approved: false, approved_by: null, uploaded_by: session.user.id, updated_at: new Date().toISOString() };
  const { error } = await sb.from('reference_audio').upsert(row);
  if (error) return toast('Ошибка: ' + error.message);
  audio.index[e.id] = row;
  toast('Загружено. Запись ждёт приёмки.');
}

// ---------- роли ----------
async function rolesView(body) {
  const mail = h('input', { type: 'email', placeholder: 'почта пользователя' });
  const out = h('div');
  body.append(h('div.card', h('h3', 'Назначить преподавателя'), h('p.muted.small', 'Пользователь сначала регистрируется сам, затем вы находите его по почте и меняете роль.'),
    h('div.field-inline', mail, h('button.btn', { type: 'button', onclick: async () => {
      out.innerHTML = '';
      const { data, error } = await sb.rpc('find_user_by_email', { mail: mail.value });
      if (error) return toast(error.message);
      if (!data?.length) return out.append(h('p.muted', 'Не найден.'));
      const u = data[0];
      const sel = h('select', ['student', 'teacher', 'admin'].map((r) => h('option', { value: r, selected: r === u.role }, { student: 'ученик', teacher: 'преподаватель', admin: 'администратор' }[r])));
      out.append(h('div.row', { style: 'margin-top:10px' }, h('b', u.full_name || mail.value), sel, h('button.btn.sm', { type: 'button', onclick: async () => {
        const { error: e2 } = await sb.rpc('set_role', { target: u.id, new_role: sel.value });
        toast(e2 ? e2.message : 'Роль изменена');
      } }, 'Сохранить')));
    } }, 'Найти')), out));
}


// ---------- черновой синтез (Azure) ----------
// Арабские названия букв для озвучки алфавита
const LETTER_NAMES = { hamza: 'هَمْزَة', alif: 'أَلِف', ba: 'بَاء', ta: 'تَاء', tha: 'ثَاء', jim: 'جِيم', hha: 'حَاء', kha: 'خَاء', dal: 'دَال', dhal: 'ذَال',
  ra: 'رَاء', zay: 'زَاي', sin: 'سِين', shin: 'شِين', sad: 'صَاد', dad: 'ضَاد', tta: 'طَاء', zza: 'ظَاء', ayn: 'عَيْن', ghayn: 'غَيْن', fa: 'فَاء',
  qaf: 'قَاف', kaf: 'كَاف', lam: 'لَام', mim: 'مِيم', nun: 'نُون', ha: 'هَاء', waw: 'وَاو', ya: 'يَاء' };

function synthText(e) {
  if (e.id.startsWith('name-')) return LETTER_NAMES[e.id.slice(5)];
  return e.ar;
}

function synthPanel() {
  const status = h('p.small.muted', 'Черновая озвучка голосом Azure — только пока нет записи чтеца. Ученик видит пометку «синтез». Слова из Корана синтезом не озвучиваются. Прослушайте и отключите неудачные файлы.');
  const voice = h('select', h('option', { value: 'ar-SA-HamedNeural' }, 'мужской голос (ar-SA Hamed)'), h('option', { value: 'ar-SA-ZariyahNeural' }, 'женский голос (ar-SA Zariyah)'));
  const btn = h('button.btn', { type: 'button' }, 'Сгенерировать недостающее');
  const all = h('label', { style: 'display:flex;gap:6px;align-items:center;color:var(--ink);margin:0' }, h('input', { type: 'checkbox', style: 'width:auto' }), 'перезаписать уже созданные');
  btn.onclick = async () => {
    const redo = all.querySelector('input').checked;
    const els = [...new Map([...course.data.alphabet.map((a) => el(a.id)), ...courseElements()].map((e) => [e.id, e])).values()]
      .filter((e) => e && !e.quran && !audio.index[e.id] && (redo || !audio.synth[e.id]));
    if (!els.length) return toast('Нечего генерировать');
    if (!confirm(`Создать черновую озвучку для ${els.length} элементов?`)) return;
    btn.disabled = true;
    const { data: { session: s } } = await sb.auth.getSession();
    let done = 0, failed = [];
    for (let i = 0; i < els.length; i += 20) {
      const batch = els.slice(i, i + 20).map((e) => ({ id: e.id, ar: synthText(e) })).filter((x) => x.ar);
      status.textContent = `Создаю… ${done} из ${els.length}`;
      try {
        const r = await fetch(`${SUPABASE_URL}/functions/v1/synth-audio`, { method: 'POST',
          headers: { Authorization: `Bearer ${s.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ items: batch, voice: voice.value }) });
        const j = await r.json();
        if (!r.ok) { status.textContent = 'Ошибка: ' + (j.error || r.status); btn.disabled = false; return; }
        for (const [id, v] of Object.entries(j.results)) if (v !== 'ok') failed.push(id + ': ' + v);
      } catch (err) { failed.push(String(err)); }
      done += batch.length;
    }
    await loadAudioIndex();
    status.textContent = `Готово: ${done - failed.length} из ${done}.` + (failed.length ? ' Ошибки: ' + failed.slice(0, 3).join('; ') : '');
    btn.disabled = false;
    viewTeacher(document.querySelector('#app'), 'audio');
  };
  const count = Object.values(audio.synth).filter((x) => x.enabled).length;
  return h('div.card', h('h3', 'Черновая озвучка (синтез)'), status, h('p.small', `Создано и включено: ${count}`), h('div.row', voice, btn, all));
}
