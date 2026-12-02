import { h, ar, arHl, esc, toast, progressBar, fmtDate, applyLook } from './ui.js';
import { sb, session, loadSession, isStaff } from './db.js';
import { course, el, lessonElements, nextLesson, quranRef, courseElements, levelOf } from './content.js';
import { normLevel, today, neededSteps, stepsDone } from './day.js';
import { NORMS } from './config.js';
import { homeExtras } from './extra.js';
import { currentLang, setLang } from './i18n.js';
import { state, saveState, syncNorm, streak, dayKey, dueNow, lessonStatus, masteryPercent, dueElements, setLessonResult, setLessonMeta, recordAnswer, markDone, testStart, testSubmit, startLesson, isMastered, syncFromServer } from './store.js';
import { play, playSequence, stop, settings, hasAudio, isSynth } from './audio.js';
import { buildPractice, buildTest, buildReview, runSequence, recorderWidget } from './exercises.js';
import { PASS_PERCENT, PER_GROUP_MIN, PER_GROUP_QUESTIONS, RETRY_AFTER_FAILS, RETRY_HOURS } from './config.js';

const STATUS = { passed: ['пройден', 'ok'], current: ['текущий', ''], open: ['доступен', ''], locked: ['закрыт', 'grey'] };

// ---------- вход ----------
export function viewAuth(root) {
  let mode = 'login';
  const render = () => {
    root.innerHTML = '';
    const form = h('form.card.stack', { style: 'max-width:440px;margin:30px auto' });
    form.append(h('h1', mode === 'login' ? 'Вход' : mode === 'signup' ? 'Регистрация' : 'Восстановление пароля'));
    if (mode === 'signup') form.append(h('label', 'Имя'), h('input', { name: 'name', required: true, autocomplete: 'name' }));
    form.append(h('label', 'Электронная почта'), h('input', { name: 'email', type: 'email', required: true, autocomplete: 'email' }));
    if (mode !== 'reset') form.append(h('label', 'Пароль (не короче 6 символов)'), h('input', { name: 'password', type: 'password', minlength: 6, required: true, autocomplete: mode === 'login' ? 'current-password' : 'new-password' }));
    const msg = h('p.small');
    form.append(h('button.btn', { type: 'submit', style: 'width:100%' }, mode === 'login' ? 'Войти' : mode === 'signup' ? 'Зарегистрироваться' : 'Отправить ссылку'), msg);
    const links = h('div.row.small');
    if (mode !== 'login') links.append(h('a', { href: '#', onclick: (e) => { e.preventDefault(); mode = 'login'; render(); } }, 'Уже есть аккаунт — войти'));
    if (mode !== 'signup') links.append(h('a', { href: '#', onclick: (e) => { e.preventDefault(); mode = 'signup'; render(); } }, 'Регистрация'));
    if (mode === 'login') links.append(h('a', { href: '#', onclick: (e) => { e.preventDefault(); mode = 'reset'; render(); } }, 'Забыли пароль?'));
    form.append(links);
    form.onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(form);
      const email = f.get('email').trim(), password = f.get('password');
      msg.textContent = '…'; msg.className = 'small muted';
      const redirect = location.href.split('#')[0];
      let res;
      if (mode === 'login') res = await sb.auth.signInWithPassword({ email, password });
      else if (mode === 'signup') res = await sb.auth.signUp({ email, password, options: { data: { full_name: f.get('name').trim() }, emailRedirectTo: redirect } });
      else res = await sb.auth.resetPasswordForEmail(email, { redirectTo: redirect });
      if (res.error) { msg.textContent = translateError(res.error.message); msg.className = 'small feedback bad'; return; }
      if (mode === 'signup' && !res.data.session) { msg.textContent = 'Письмо для подтверждения отправлено на почту. Откройте ссылку из письма, затем войдите.'; msg.className = 'small feedback ok'; return; }
      if (mode === 'reset') { msg.textContent = 'Ссылка для смены пароля отправлена на почту.'; msg.className = 'small feedback ok'; return; }
      location.hash = '#/';
    };
    root.append(form, h('p.muted.small', { style: 'text-align:center' }, 'Прогресс сохраняется в вашем аккаунте и доступен с любого устройства.'));
  };
  render();
}

function translateError(m) {
  if (/Invalid login/i.test(m)) return 'Неверная почта или пароль.';
  if (/Email not confirmed/i.test(m)) return 'Почта ещё не подтверждена — откройте ссылку из письма.';
  if (/already registered/i.test(m)) return 'Этот адрес уже зарегистрирован.';
  if (/rate limit/i.test(m)) return 'Слишком много писем за короткое время. Попробуйте позже.';
  return m;
}

export function viewNewPassword(root) {
  root.innerHTML = '';
  const form = h('form.card.stack', { style: 'max-width:440px;margin:30px auto' }, h('h1', 'Новый пароль'),
    h('input', { name: 'password', type: 'password', minlength: 6, required: true }), h('button.btn', { type: 'submit' }, 'Сохранить'));
  form.onsubmit = async (e) => {
    e.preventDefault();
    const { error } = await sb.auth.updateUser({ password: new FormData(form).get('password') });
    if (error) return toast(error.message);
    toast('Пароль изменён'); location.hash = '#/';
  };
  root.append(form);
}

// ---------- главная / кабинет ученика ----------
export async function viewHome(root) {
  root.innerHTML = '';
  const name = session.profile?.full_name;
  const lessons = course.lessons.filter((l) => l.kind !== 'entry');
  const passed = lessons.filter((l) => state.progress[l.id]?.status === 'passed').length;
  const current = lessons.find((l) => ['current', 'open'].includes(lessonStatus(l)));
  const due = dueElements(10);
  const pct = masteryPercent();

  root.append(h('h1', name ? `Ас-саляму алейкум, ${name}!` : 'Ас-саляму алейкум!'));
  const sn = streak();
  root.append(h('div.stats',
    h('div.stat', h('span.muted.small', 'Серия'), h('b', `${sn} ${sn % 10 === 1 && sn % 100 !== 11 ? 'день' : sn % 10 >= 2 && sn % 10 <= 4 && (sn % 100 < 10 || sn % 100 >= 20) ? 'дня' : 'дней'} подряд`), weekStrip()),
    h('div.stat', h('span.muted.small', 'Освоено элементов'), h('b', pct + '%'), progressBar(pct)),
    h('div.stat', h('span.muted.small', 'Пройдено уроков'), h('b', `${passed} из ${lessons.length}`))));

  root.append(normCard(root));
  const extras = h('div'); root.append(extras); homeExtras(extras);

  if (current) root.append(h('div.card.spread', h('div', h('span.badge', 'Рекомендуем'), h('h3', { style: 'margin:6px 0 2px' }, current.title),
    h('span.muted.small', `освоено ${masteryPercent(lessonElements(current))}% элементов урока`)),
    h('a.btn.secondary', { href: `#/lesson/${current.id}` }, 'Открыть урок')));
  else root.append(h('div.card.info', 'Все доступные уроки пройдены. Продолжайте повторение: приложение возвращает пройденное по расписанию.'));

  let shownLevel = null;
  for (const m of course.data.modules) {
    const lv = m.level || 1;
    if (course.data.levels?.length && lv !== shownLevel && course.data.modules.some((x) => (x.level || 1) !== 1)) {
      shownLevel = lv;
      const L = course.data.levels.find((x) => x.n === lv);
      root.append(h('h2.level-head', L ? L.title : `Уровень ${lv}`), L?.note ? h('p.muted.small', L.note) : null);
      const entry = course.lessons.find((l) => l.kind === 'entry' && levelOf(l) === lv);
      if (entry && lessonStatus(entry) !== 'passed') root.append(h('div.card.spread', h('div', h('b', 'Уже умеете читать Коран?'), h('div.muted.small', 'Пройдите входной тест и начните сразу с этого уровня.')),
        h('a.btn.secondary', { href: `#/lesson/${entry.id}` }, 'Входной тест')));
    }
    const card = h('div.card', h('div.spread', h('h2', { style: 'margin:0' }, m.title), h('div.row', m.status === 'draft' ? h('span.badge.warn', 'черновик — видят только преподаватели') : null, m.source ? h('span.badge.grey', m.source) : null)));
    const ul = h('ul.lesson-list');
    for (const l of m.lessons) {
      if (l.kind === 'entry') continue;
      const st = lessonStatus(l);
      const [txt, cls] = STATUS[st];
      const p = state.progress[l.id];
      ul.append(h('li', { class: st === 'locked' ? 'locked' : '' },
        h('div', st === 'locked' ? h('span', l.title) : h('a', { href: `#/lesson/${l.id}` }, l.title), p?.best ? h('span.muted.small', ` · лучший тест ${p.best}%`) : null, (p?.golden || (p?.status === 'passed' && p.best >= 90)) ? h('span.badge.gold', '⭐ золотой') : null, p?.returned ? h('span.badge.warn', 'возвращён на повторение') : null, p?.note ? h('span.muted.small', ` · ${p.note}`) : null),
        h('span.badge' + (cls ? '.' + cls : ''), txt)));
    }
    card.append(ul);
    root.append(card);
  }
  if (course.data.planned?.length) root.append(h('div.card', h('h2', { style: 'margin:0 0 8px' }, 'Готовятся'),
    h('ul.lesson-list', course.data.planned.map((t) => h('li.locked', h('span', t), h('span.badge.grey', 'скоро'))))));
  root.append(h('p.muted.small', course.data.note), course.data.book ? h('p.muted.small', 'Книга: ' + course.data.book) : null);
}

// Неделя: отметки дней с занятиями
function weekStrip() {
  const now = new Date(); const dow = (now.getDay() + 6) % 7;
  const row = h('div.week');
  ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].forEach((name, i) => {
    const d = new Date(now); d.setDate(now.getDate() - dow + i);
    const rec = state.days[dayKey(d.getTime())];
    row.append(h('span.wd' + (rec?.done ? '.done' : rec ? '.some' : '') + (i === dow ? '.today' : ''), { title: rec?.done ? 'норма выполнена' : rec ? 'были занятия' : '' }, name, rec?.done ? ' ✓' : ''));
  });
  return row;
}

// Карточка дневной нормы
function normCard(root) {
  const card = h('div.card.norm');
  const choose = () => {
    card.innerHTML = '';
    const left = courseElements().filter((e) => !state.mastery[e.id]).length;
    card.append(h('h3', { style: 'margin:0 0 4px' }, 'Выберите дневную норму'), h('p.muted.small', 'Несколько минут каждый день дают больше, чем долгое занятие раз в неделю. Уровень можно изменить в любой момент.'),
      h('div.norm-opts', NORMS.map((n) => h('button.option', { type: 'button', onclick: () => { state.norm = n.id; if (state.day && !Object.keys(state.day.steps).length) state.day = null; saveState(); syncNorm(); viewHome(root); } },
        h('b', n.name), h('div.small', `${n.fresh} новых в день · ≈${n.minutes} мин`), h('div.muted.small', `весь материал ≈ за ${Math.ceil(left / n.fresh)} дн.`)))));
  };
  const norm = normLevel();
  if (!norm) { choose(); return card; }
  const day = today(), steps = neededSteps(day), doneN = stepsDone(day);
  const mastered = courseElements().filter((e) => isMastered(state.mastery[e.id])).length;
  card.append(h('div.spread', h('span.badge', `${norm.name} · ${norm.fresh} новых в день`), h('button.btn.sm.ghost', { type: 'button', onclick: choose }, 'Изменить уровень')));
  if (!steps.length) {
    const cur = course.lessons.find((l) => l.kind !== 'entry' && ['current', 'open'].includes(lessonStatus(l)));
    card.append(h('h3', { style: 'margin:10px 0 4px' }, 'Новых элементов и повторений на сегодня нет'),
      cur ? h('p.muted', `Чтобы появились новые, пройдите урок «${cur.title}».`) : h('p.muted', 'Все уроки пройдены. Повторения появятся по расписанию.'),
      cur ? h('a.btn', { href: `#/lesson/${cur.id}` }, 'Открыть урок') : null);
  }
  else {
    card.append(h('div.norm-head', h('div.ring' + (day.done ? '.done' : ''), `${doneN}/${steps.length}`),
      h('div', h('h3', { style: 'margin:0' }, day.done ? 'Норма на сегодня выполнена' : `Сегодня: ${day.fresh.length} новых и ${day.review.length} на повторение`), h('span.muted.small', day.done ? 'Возвращайтесь завтра — придут повторения.' : 'Пройдите все шаги, и норма будет выполнена.'))),
      h('ul.steps', steps.map(([id, label]) => h('li' + (day.steps[id] ? '.done' : ''), label))),
      day.done ? null : h('a.btn', { href: '#/day', style: 'display:block;text-align:center' }, doneN ? 'Продолжить' : 'Начать'));
  }
  card.append(h('p.muted.small', { style: 'margin:10px 0 0' }, `Всего освоено: ${mastered} из ${courseElements().length} · срок повторения наступил: ${dueNow().length}`));
  return card;
}

// ---------- урок ----------
export function viewLesson(root, lessonId, tab = 'learn') {
  const lesson = course.lessonById.get(lessonId);
  root.innerHTML = '';
  if (!lesson) { root.append(h('p', 'Урок не найден.'), h('a', { href: '#/' }, 'На главную')); return; }
  const st = lessonStatus(lesson);
  if (st === 'locked') {
    root.append(h('h1', lesson.title), h('div.card.notice', 'Урок откроется после успешного теста предыдущего урока.'), h('a.btn', { href: '#/' }, 'К урокам'));
    return;
  }
  startLesson(lesson.id);
  if (lesson.kind === 'sura') return renderSuraLesson(root, lesson, st);
  const practiced = localStorage.getItem(`ms:${session.user.id}:practiced:${lesson.id}`) === '1' || state.progress[lesson.id]?.status === 'passed';
  root.append(h('div.spread', h('h1', lesson.title), h('div.row', lesson.page ? h('span.badge.grey', (lesson.matn || lesson.matnAll || lesson.exam ? 'матн, ' : 'книга, ') + lesson.page) : null, h('span.badge.' + (STATUS[st][1] || 'x'), STATUS[st][0]))));
  const tabs = h('div.tabs');
  const tabList = lesson.kind === 'entry' ? [['learn', 'О тесте'], ['test', 'Тест']] : lesson.kind === 'intro' ? [['learn', '1. Вступление'], ['test', 'Входной тест']] : [['learn', '1. Изучение'], ['practice', '2. Упражнения'], ['test', '3. Тест']];
  for (const [id, label] of tabList) tabs.append(h('a', { href: `#/lesson/${lesson.id}/${id}`, class: tab === id ? 'active' : '' }, label));
  root.append(tabs);
  const body = h('div');
  root.append(body);

  if (tab === 'learn') return renderLearn(body, lesson);
  if (tab === 'practice') {
    return runSequence(body, buildPractice(lesson), { lesson, title: 'Упражнения', onDone: (res) => {
      localStorage.setItem(`ms:${session.user.id}:practiced:${lesson.id}`, '1');
      const ok = res.filter((r) => r.ok).length;
      body.innerHTML = '';
      body.append(h('div.card.stack', h('h2', 'Упражнения выполнены'), h('p', `Верно с первого раза: ${ok} из ${res.length}.`),
        h('div.row', h('a.btn', { href: `#/lesson/${lesson.id}/test` }, 'Перейти к тесту'), h('a.btn.secondary', { href: `#/lesson/${lesson.id}/practice`, onclick: () => setTimeout(() => viewLesson(root, lesson.id, 'practice')) }, 'Ещё раз'))));
    } });
  }
  if (tab === 'test') {
    const until = retryBlockedUntil(lesson);
    if (until) {
      body.append(h('div.card.notice', `Две попытки подряд не удались. Следующая попытка откроется ${fmtDate(until)}. Используйте это время для повторения.`), h('a.btn.secondary', { href: '#/review' }, 'К повторению'));
      return;
    }
    if (lesson.exam && !state.progress[lesson.id]?.self) {
      body.append(h('div.card.notice', 'Сначала выполните часть 1 — самопроверку чтения.'), h('a.btn', { href: `#/lesson/${lesson.id}/learn` }, 'К самопроверке'));
      return;
    }
    if (lesson.kind !== 'intro' && lesson.kind !== 'entry' && !practiced) {
      body.append(h('div.card.notice', 'Сначала выполните упражнения этого урока — тест откроется после них.'), h('a.btn', { href: `#/lesson/${lesson.id}/practice` }, 'К упражнениям'));
      return;
    }
    return renderTest(body, lesson, root);
  }
}

function playerBar(ids) {
  const speed = h('select', { onchange: (e) => (settings.speed = Number(e.target.value)) },
    h('option', { value: '1', selected: settings.speed === 1 }, 'обычная скорость'), h('option', { value: '0.75', selected: settings.speed === 0.75 }, 'замедленно 0,75×'));
  const rep = h('select', { onchange: (e) => (settings.repeat = e.target.value) },
    h('option', { value: '1', selected: settings.repeat === '1' }, 'повтор: 1 раз'), h('option', { value: '3', selected: settings.repeat === '3' }, 'повтор: 3 раза'), h('option', { value: 'loop', selected: settings.repeat === 'loop' }, 'повтор: без конца'));
  const available = ids.filter(hasAudio);
  const all = h('button.btn.sm', { type: 'button', disabled: !available.length, onclick: () => playSequence(available, (id) => {
    document.querySelectorAll('.tile.playing').forEach((t) => t.classList.remove('playing'));
    if (id) document.querySelector(`.tile[data-id="${id}"]`)?.classList.add('playing');
  }) }, '▶ Весь урок подряд');
  return h('div.card.playerbar', all, h('button.btn.sm.secondary', { type: 'button', onclick: stop }, '■ Стоп'), speed, rep,
    ids.filter((i) => !hasAudio(i) || isSynth(i)).length ? h('span.muted', `записей чтеца: ${ids.filter((i) => hasAudio(i) && !isSynth(i)).length} из ${ids.length}` + (ids.some(isSynth) ? ' · остальное — черновой синтез, не эталон' : '')) : null);
}

function ruleTile(e, showRule) {
  const t = h('div.tile.rule', { 'data-id': e.id, title: quranRef(e) }, arHl(e.ar, e.hl), showRule ? h('span.lbl', e.group) : null, h('span.ref', quranRef(e)));
  if (hasAudio(e.id)) { t.onclick = () => play(e.id); t.style.cursor = 'pointer'; } else t.style.cursor = 'default';
  return t;
}

function tile(e, showLabel) {
  if (e.kind === 'rule') return ruleTile(e, showLabel);
  const t = h('div.tile', { 'data-id': e.id, class: hasAudio(e.id) ? '' : 'noaudio', role: 'button', tabindex: 0, title: 'Нажмите, чтобы услышать' },
    ar(e.ar), h('span.lbl', showLabel ? e.label : (hasAudio(e.id) ? '▶' : '')), isSynth(e.id) ? h('span.badge.warn', { style: 'font-size:10px', title: 'Черновая синтезированная озвучка, не эталон чтеца' }, 'синтез') : null);
  const go = async () => { if (!hasAudio(e.id)) return toast('Запись чтеца ещё не загружена'); t.classList.add('playing'); await play(e.id); t.classList.remove('playing'); };
  t.onclick = go; t.onkeydown = (k) => (k.key === 'Enter' || k.key === ' ') && go();
  return t;
}

function baytBlock(b) {
  return h('div.bayt', h('span.bayt-n', String(b.n)),
    h('div.bayt-ar', { lang: 'ar' }, h('span', b.sadr), h('span.bayt-sep', '٭'), h('span', b.ajuz)),
    b.tr ? h('p.bayt-tr', b.tr) : null);
}

function renderMatn(body, lesson) {
  const lvl = course.data.modules.find((x) => x.id === lesson.module)?.level;
  if (lesson.matn.length) body.append(h('h2', 'Бейты'), h('div.card.stack', lesson.matn.map(baytBlock),
    h('p.muted.small', lvl === 3 ? 'Перевод смысловой. Текст матна — «аль-Мукаддима аль-Джазарийя», библиотека «Шамиля», книга № 1096.'
      : 'Перевод смысловой. Текст матна — «Тухфат аль-Атфаль», библиотека «Шамиля», книга № 9632.')));
  if (lesson.words?.length) body.append(h('h3', 'Пословно'), h('div.card', h('table.tbl.words', lesson.words.map((w) => h('tr', h('td.ar', { lang: 'ar' }, w.ar), h('td', w.ru))))));
  for (const sec of lesson.sections || []) body.append(h('div.card.stack', h('h3', { style: 'margin:0' }, sec.h), sec.p.map((x) => h('p', { style: 'margin:0' }, x))));
  if (lesson.mistakes?.length) body.append(h('div.card.notice', h('b', 'Частые ошибки русскоязычных'), h('ul', lesson.mistakes.map((x) => h('li', x)))));
  if (isStaff() && lesson.notes?.length) body.append(h('div.card', { style: 'border-color:var(--note-line);background:var(--note)' }, h('b', '⚠ Для преподавателя (ученики этого не видят)'), h('ul', lesson.notes.map((x) => h('li', x)))));
}

function renderExam(body, lesson) {
  const q = lesson.examRead, saved = state.progress[lesson.id]?.self;
  body.append(h('h2', 'Часть 1. Самопроверка чтения'));
  if (q) {
    const ay = h('div.ayat', { lang: 'ar' });
    for (const a of q.ayat) ay.append(a.ar, ' ', h('span.num', String(a.n)), ' ');
    body.append(h('div.sura', h('h3', { lang: 'ar', class: 'ar', style: 'font-size:30px' }, q.name_ar),
      h('p.muted.small', { style: 'text-align:center;margin:0' }, `сура ${q.name_ru} (${q.sura})`), ay, recorderWidget(el(q.id), lesson, { rate: false })),
      h('p.muted.small', 'Текст Корана — мединский мусхаф (проект quran-json, источник quranenc.com, CC BY-SA 4.0).'));
  }
  const answers = saved?.answers ? [...saved.answers] : lesson.selfCheck.map(() => null);
  const result = h('div');
  const form = h('div.card.stack', h('b', 'Прослушайте свою запись и честно отметьте по каждому пункту'));
  const labels = [['yes', 'да'], ['partly', 'не всегда'], ['unsure', 'не уверен(а)']];
  lesson.selfCheck.forEach((item, i) => {
    const row = h('div.row');
    const paint = () => [...row.children].forEach((b, k) => b.classList.toggle('secondary', answers[i] !== labels[k][0]));
    labels.forEach(([key, label]) => row.append(h('button.btn.sm.secondary', { type: 'button', onclick: () => { answers[i] = key; paint(); } }, label)));
    paint();
    form.append(h('div.spread', h('span', { style: 'flex:1;min-width:220px' }, item.q), row));
  });
  const showResult = (ans) => {
    result.innerHTML = '';
    const weak = lesson.selfCheck.filter((it, i) => ans[i] !== 'yes');
    result.append(h('div.card.' + (weak.length ? 'notice' : 'info'), weak.length ? [h('b', 'Самопроверка сохранена. Стоит повторить:'), h('ul', weak.map((it) => {
      const m = it.module && course.data.modules.find((x) => x.id === it.module);
      return h('li', it.q, m ? [' — ', h('a', { href: `#/lesson/${m.lessons[0].id}` }, m.title)] : null);
    }))] : 'Самопроверка сохранена: по вашей оценке всё получилось.'),
    h('div.row', { style: 'margin-top:12px' }, h('a.btn', { href: `#/lesson/${lesson.id}/practice` }, 'Часть 2: разминка и тест →')));
  };
  form.append(h('button.btn', { type: 'button', onclick: () => {
    if (answers.some((x) => !x)) return toast('Отметьте каждый пункт.');
    setLessonMeta(lesson.id, { self: { t: Date.now(), answers } });
    recordAnswer({ lesson: lesson.id, type: 'self-exam', el: null, ok: answers.every((x) => x === 'yes') });
    showResult(answers);
  } }, 'Сохранить самопроверку'));
  body.append(form, result);
  if (saved) showResult(saved.answers);
  body.append(h('h2', 'Часть 2. Тест'), h('p.muted.small', 'Тест откроется после самопроверки чтения и разминки.'));
}

// Пауза после нескольких неудач подряд (экзамен и входной тест)
function retryBlockedUntil(lesson) {
  if (isStaff() || !(lesson.exam || lesson.kind === 'entry')) return 0;
  const f = state.progress[lesson.id]?.fails || [];
  if (f.length < RETRY_AFTER_FAILS) return 0;
  const until = f[f.length - 1] + RETRY_HOURS * 3600e3;
  return until > Date.now() ? until : 0;
}

function renderLearn(body, lesson) {
  body.append(h('div.card.stack', (lesson.text || []).map((p) => h('p', { style: 'margin:0' }, p))));
  if (lesson.matn) renderMatn(body, lesson);
  if (lesson.kind === 'entry') {
    if (lessonStatus(lesson) === 'passed') body.append(h('div.card.info', 'Входной тест вам не нужен: предыдущий уровень уже пройден или зачтён.'));
    body.append(h('div.row', { style: 'margin-top:16px' }, h('a.btn', { href: `#/lesson/${lesson.id}/test` }, 'К тесту →')));
    return;
  }
  if (lesson.exam) return renderExam(body, lesson);
  if (lesson.matnAll) {
    const m = course.data.modules.find((x) => x.id === lesson.module);
    const all = m.lessons.flatMap((l) => l.matn || []);
    if (all.length) body.append(h('h2', 'Все бейты модуля'), h('div.card.stack', all.map(baytBlock)));
    body.append(h('div.row', { style: 'margin-top:16px' }, h('a.btn', { href: `#/lesson/${lesson.id}/practice` }, 'К упражнениям →')));
    return;
  }
  if (lesson.kind === 'intro') {
    const alpha = course.data.alphabet;
    body.append(playerBar(alpha.map((a) => a.id)));
    body.append(h('div.grid', alpha.map((a) => tile(a, true))));
    body.append(h('div.card.row', h('button.btn', { type: 'button', onclick: () => { markDone(lesson.id); toast('Вступление завершено'); location.hash = `#/lesson/${nextLesson(lesson.id).id}`; } }, 'Завершить вступление'),
      h('a.btn.secondary', { href: `#/lesson/${lesson.id}/test` }, 'Я знаю буквы — входной тест')));
    return;
  }
  const ids = [...(lesson.letters || []).map((l) => l.audio), ...(lesson.items || []).map((i) => i.id)];
  body.append(playerBar(ids));
  for (const L of lesson.letters || []) {
    body.append(h('div.card',
      h('div.big-letter', { lang: 'ar' }, L.ar),
      h('div.row', { style: 'justify-content:center' }, h('b', { style: 'font-size:22px' }, L.label), hasAudio(L.audio) ? h('button.btn.secondary', { type: 'button', onclick: () => play(L.audio) }, '▶ Название буквы') : h('span.notice', 'запись ожидается')),
      L.forms?.length > 1 ? [h('p.muted.small', { style: 'text-align:center;margin-top:12px' }, 'Формы буквы в слове:'), h('div.forms', L.forms.map((f) => h('span', { lang: 'ar' }, f)))] : null));
  }
  if (lesson.marks) body.append(h('div.card', h('h3', 'Огласовки'), h('div.grid', lesson.marks.map((m) => h('div.tile', { style: 'cursor:default' }, ar(m.ar), h('span.lbl', m.label))))));
  const items = (lesson.items || []).map((i) => el(i.id));
  if (lesson.kind === 'review') {
    if (lesson.contrast?.length) {
      body.append(h('h2', 'Обратите внимание: похожие звуки'), h('p.muted.small', 'Послушайте пары подряд и уловите разницу.'));
      for (const [a, b] of lesson.contrast) body.append(h('div.card.row', { style: 'justify-content:center;gap:24px' }, tile(el(a), true), h('span.muted', '—'), tile(el(b), true)));
    }
    const all = course.lessons.filter((l) => l.module === lesson.module && l.kind === 'lesson').flatMap(lessonElements).filter((e) => e.kind === 'word');
    body.append(h('h2', 'Слова модуля'), h('div.grid', all.map((e) => tile(e, settings.translit))));
  } else if (lesson.rules) {
    if (lesson.matn) body.append(h('h2', 'Примеры из Корана'));
    for (const r of lesson.rules) {
      const list = items.filter((e) => e.rule === r.key);
      if (!list.length) continue;
      body.append(h('h2', r.name), h('div.grid', { style: 'grid-template-columns:repeat(auto-fill,minmax(180px,1fr))' }, list.map((e) => ruleTile(e, false))));
    }
    body.append(h('p.muted.small', 'Красным выделено место, где действует правило. Под каждым примером — сура и аят. Текст — мединский мусхаф (проект quran-json, источник quranenc.com), примеры сверены с библиотекой «Шамиля».'));
  } else if (items.some((e) => e.kind !== 'bayt')) {
    const syl = items.filter((e) => e.kind !== 'word' && e.kind !== 'bayt'), words = items.filter((e) => e.kind === 'word');
    if (syl.length) body.append(h('h2', 'Слоги'), h('p.muted.small', 'Нажмите на элемент, чтобы услышать чтеца. Повторите вслух после него.'), h('div.grid', syl.map((e) => tile(e, settings.translit))));
    if (words.length) body.append(h('h2', 'Слова для чтения'), h('div.grid', words.map((e) => tile(e, settings.translit))));
  }
  const qs = items.filter((e) => e.quran && e.kind !== 'rule');
  if (qs.length) body.append(h('p.small.muted', 'Слова из Корана: ', qs.map((e, i) => [i ? '; ' : '', ar(e.ar), ' — ', quranRef(e)])));
  if (lesson.readToTeacher) {
    body.append(h('h2', 'Самопроверка чтения'), h('p.muted.small', 'Запишите каждое слово, прослушайте себя и честно оцените. То, что не получилось, вернётся на повторение.'));
    for (const id of lesson.readToTeacher) { const e = el(id); body.append(h('div.card', h('div.prompt', ar(e.ar)), recorderWidget(e, lesson))); }
  }
  body.append(h('div.row', { style: 'margin-top:16px' }, h('a.btn', { href: `#/lesson/${lesson.id}/practice` }, 'К упражнениям →')));
}

function renderSuraLesson(root, lesson, st) {
  root.append(h('div.spread', h('h1', lesson.title), h('div.row', h('span.badge.grey', 'книга, ' + lesson.page), h('span.badge.' + (STATUS[st][1] || 'x'), STATUS[st][0]))));
  root.append(h('div.card.stack', lesson.text.map((p) => h('p', { style: 'margin:0' }, p))));
  const basmala = course.lessons.flatMap((l) => l.suras || []).find((b) => b.sura === 1)?.ayat[0].ar;
  for (const b of lesson.suras) {
    const box = h('div.sura', h('h3', { lang: 'ar', class: 'ar', style: 'font-size:30px' }, b.name_ar), h('p.muted.small', { style: 'text-align:center;margin:0' }, `сура ${b.name_ru} (${b.sura})` + (b.from > 1 || b.sura === 2 ? `, аяты ${b.from}–${b.to}` : '')));
    if (b.sura !== 1 && b.sura !== 9 && b.from === 1 && basmala) box.append(h('div.basmala.ar', { lang: 'ar' }, basmala));
    const ay = h('div.ayat', { lang: 'ar' });
    for (const a of b.ayat) ay.append(a.ar, ' ', h('span.num', String(a.n)), ' ');
    box.append(ay, recorderWidget(el('sura-' + b.sura), lesson));
    root.append(box);
  }
  root.append(h('p.muted.small', 'Текст Корана — мединский мусхаф (проект quran-json, источник quranenc.com, CC BY-SA 4.0).'));
  const nx = nextLesson(lesson.id);
  root.append(h('div.card.row', state.progress[lesson.id]?.status === 'passed' ? h('span.badge.ok', 'отмечено как прочитанное') :
    h('button.btn', { type: 'button', onclick: () => { markDone(lesson.id, 'самопроверка'); toast('Отмечено'); location.hash = nx ? `#/lesson/${nx.id}` : '#/'; } }, 'Я прочитал(а) — дальше'),
    h('span.muted.small', 'Запишите чтение, прослушайте себя и сравните с образцом. Запись остаётся на вашем устройстве.')));
}

function renderTest(body, lesson, root) {
  const { questions, gated } = buildTest(lesson);
  body.append(h('div.card.info', `Тест: ${questions.length} вопросов. Чтобы пройти, нужно не меньше ${lesson.pass || PASS_PERCENT}% верных` + (gated.length ? ` и каждая новая буква или огласовка — минимум ${PER_GROUP_MIN} из ${PER_GROUP_QUESTIONS}.` : '.') + ' Подсказок во время теста нет.'),
    h('button.btn', { type: 'button', onclick: start }, 'Начать тест'));
  let ticket = null;
  async function start() {
    try { ticket = await testStart(lesson.id); }
    catch (e) { return toast('Тест проверяется на сервере: нужна сеть. ' + (e.message || '')); }
    body.innerHTML = '';
    runSequence(body, questions, { lesson, test: true, title: 'Тест', onDone: (res) => submit(res) });
  }
  async function submit(res) {
    body.innerHTML = '';
    body.append(h('div.card', 'Проверяем ответы…'));
    let server;
    try { server = await testSubmit(ticket, res); }
    catch (e) {
      body.innerHTML = '';
      body.append(h('div.card.notice', 'Не удалось отправить ответы на проверку: ' + (e.message || e)), h('button.btn', { type: 'button', onclick: () => submit(res) }, 'Отправить ещё раз'));
      return;
    }
    showResult(res, server);
  }
  function showResult(res, server) {
    // результат считает сервер; страница только показывает его
    const verdict = new Map(server.results.map((r, i) => [i, r.ok]));
    res.forEach((r, i) => { r.ok = verdict.get(i); });
    const okCount = server.correct;
    const score = server.score;
    const byGroup = {};
    for (const r of res) { (byGroup[r.group] ||= { ok: 0, n: 0, wrong: new Set() }).n++; if (r.ok) byGroup[r.group].ok++; else byGroup[r.group].wrong.add(r.el.id); }
    const failedGroups = server.failed_groups || [];
    const passed = server.passed;
    const wrongIds = [...new Set(res.filter((r) => !r.ok).map((r) => r.el.id))];

    if (lesson.kind === 'intro') {
      if (passed) {
        const m = course.data.modules.find((x) => x.id === lesson.module);
        for (const l of m.lessons) setLessonResult(l.id, l.id === lesson.id ? score : 0, true, l.id === lesson.id ? null : 'зачтено по входному тесту');
      }
    } else if (lesson.kind === 'entry') {
      setLessonResult(lesson.id, score, passed);
      setLessonMeta(lesson.id, { fails: passed ? [] : [...(state.progress[lesson.id]?.fails || []), Date.now()].slice(-RETRY_AFTER_FAILS) });
      // зачёт всех уроков предыдущих уровней
      if (passed) for (const l of course.lessons) if (levelOf(l) < levelOf(lesson) && state.progress[l.id]?.status !== 'passed') setLessonResult(l.id, 0, true, 'зачтено по входному тесту');
    } else {
      setLessonResult(lesson.id, score, passed);
      if (lesson.exam) setLessonMeta(lesson.id, { fails: passed ? [] : [...(state.progress[lesson.id]?.fails || []), Date.now()].slice(-RETRY_AFTER_FAILS) });
    }

    body.innerHTML = '';
    const card = h('div.card.stack', h('h2', passed ? 'Тест пройден' : 'Тест пока не пройден'), h('p', `Результат: ${okCount} из ${res.length} (${score}%).`),
      server.too_fast ? h('p.feedback.bad', 'Ответы даны слишком быстро — такой результат не засчитывается. Читайте вопросы внимательно.') : null,
      passed && score >= 90 && lesson.kind !== 'entry' ? h('p', h('span.badge.gold', '⭐ золотой урок'), ' результат от 90 % без подсказок') : null,
      passed && score < 90 && lesson.kind !== 'entry' ? h('p.muted.small', 'Урок засчитан. Пересдайте тест на 90 % и выше — он станет золотым.') : null,
      server.xp ? h('p.muted.small', `Очки: +${server.xp}`) : null);
    const tbl = h('table.tbl', h('tr', h('th', 'Тема'), h('th', 'Верно'), h('th', '')));
    for (const [g, v] of Object.entries(byGroup)) tbl.append(h('tr', h('td', g), h('td', `${v.ok} из ${v.n}`), h('td', failedGroups.includes(g) ? h('span.badge.bad', 'нужно повторить') : v.ok === v.n ? h('span.badge.ok', 'отлично') : '')));
    card.append(tbl);
    if (passed) {
      const nx = nextLesson(lesson.id);
      card.append(h('p.feedback.ok', lesson.kind === 'entry' ? 'Входной тест пройден. Уроки предыдущего уровня зачтены, уровень открыт.' : lesson.exam ? 'Экзамен сдан, уровень пройден. Продолжайте повторять бейты: приложение будет возвращать их по расписанию.' : lesson.kind === 'review' ? 'Модуль пройден. Продолжайте повторение: пройденное будет возвращаться по расписанию.' : 'Следующий урок открыт.'));
      if (wrongIds.length) card.append(h('p.small.muted', 'Ошибки попадут в повторение.'));
      card.append(h('div.row', nx ? h('a.btn', { href: `#/lesson/${nx.id}` }, 'Следующий урок →') : h('a.btn', { href: '#/' }, 'На главную'), h('a.btn.secondary', { href: '#/' }, 'К урокам')));
    } else {
      card.append(h('p.feedback.bad', 'Повторите темы с ошибками и пройдите тест ещё раз — вопросы будут другими.'));
      card.append(h('div.row',
        wrongIds.length ? h('a.btn', { href: `#/review/${wrongIds.join(',')}` }, 'Повторить мои ошибки') : null,
        h('a.btn.secondary', { href: `#/lesson/${lesson.id}/learn` }, 'Перечитать урок'),
        h('button.btn.secondary', { type: 'button', onclick: () => viewLesson(root, lesson.id, 'test') }, 'Пройти тест заново')));
    }
    body.append(card);
  }
}

// ---------- повторение ----------
export function viewReview(root, idsParam) {
  root.innerHTML = '';
  root.append(h('h1', 'Повторение'));
  const elements = idsParam ? idsParam.split(',').map(el).filter(Boolean) : dueElements(10);
  if (!elements.length) { root.append(h('div.card', 'Сейчас повторять нечего. Возвращайтесь завтра или продолжайте уроки.'), h('a.btn', { href: '#/' }, 'К урокам')); return; }
  const specs = buildReview(idsParam ? [...elements, ...elements] : elements);
  const body = h('div'); root.append(body);
  const lesson = { id: 'review' };
  runSequence(body, specs, { lesson, title: idsParam ? 'Работа над ошибками' : 'Повторение', onDone: (res) => {
    const ok = res.filter((r) => r.ok).length;
    body.innerHTML = '';
    body.append(h('div.card.stack', h('h2', 'Повторение завершено'), h('p', `Верно с первого раза: ${ok} из ${res.length}.`), h('a.btn', { href: '#/' }, 'К урокам')));
  } });
}

// ---------- история ----------
export function viewHistory(root) {
  root.innerHTML = '';
  root.append(h('h1', 'История обучения'));
  const passed = course.lessons.filter((l) => state.progress[l.id]?.status === 'passed');
  root.append(h('div.card', h('h3', 'Пройденные уроки'), passed.length ? h('table.tbl', h('tr', h('th', 'Урок'), h('th', 'Лучший тест'), h('th', 'Дата')),
    passed.map((l) => { const p = state.progress[l.id]; return h('tr', h('td', l.title), h('td', p.note || p.best + '%'), h('td', p.passedAt ? fmtDate(p.passedAt) : '')); })) : h('p.muted', 'Пока нет.')));
  const tests = state.history.filter((x) => x.test);
  const days = {};
  for (const x of state.history) { const d = new Date(x.t).toLocaleDateString('ru-RU'); (days[d] ||= { n: 0, ok: 0 }).n++; if (x.ok) days[d].ok++; }
  root.append(h('div.card', h('h3', 'Занятия по дням'), Object.keys(days).length ? h('table.tbl', h('tr', h('th', 'День'), h('th', 'Ответов'), h('th', 'Верно')),
    Object.entries(days).reverse().slice(0, 30).map(([d, v]) => h('tr', h('td', d), h('td', v.n), h('td', Math.round((v.ok / v.n) * 100) + '%')))) : h('p.muted', 'Пока нет занятий.')));
  const weak = courseElements().filter((e) => { const m = state.mastery[e.id]; return m && m.w > 0 && !isMastered(m); });
  root.append(h('div.card', h('h3', 'Трудные элементы'), weak.length ? h('div.row', weak.map((e) => { const m = state.mastery[e.id]; return h('span.badge', { style: 'font-size:15px;background:#fff;border:1px solid var(--line);color:var(--ink)' }, ar(e.ar), ` ${m.c}✓ ${m.w}✗`); })) : h('p.muted', 'Нет.'),
    weak.length ? h('a.btn.secondary', { href: `#/review/${weak.map((e) => e.id).join(',')}`, style: 'margin-top:10px' }, 'Повторить трудные') : null));
  root.append(h('p.muted.small', `Всего ответов: ${state.history.length}, из них в тестах: ${tests.length}.`));
}

// ---------- мои записи ----------
export async function viewMySubmissions(root) {
  root.innerHTML = '';
  root.append(h('h1', 'Мои записи'), h('p.muted', 'Записи, которые вы отправили преподавателю, и его оценки.'));
  const { data, error } = await sb.from('submissions').select('*').eq('student_id', session.user.id).order('created_at', { ascending: false });
  if (error) return root.append(h('p.feedback.bad', error.message));
  if (!data.length) return root.append(h('div.card', 'Вы ещё не отправляли записей. Это можно сделать в упражнении «Прочитать» или в уроке повторения.'));
  if (!(await myGroupCount())) root.append(h('div.notice', 'Вы не состоите ни в одной группе — преподаватель не увидит записи. Вступите в группу по коду в настройках.'));
  const verdict = { correct: ['верно', 'ok'], minor: ['мелкая неточность', 'warn'], error: ['ошибка', 'bad'] };
  for (const s of data) {
    const e = el(s.element_id);
    const v = verdict[s.verdict];
    root.append(h('div.card.spread', h('div', h('span', { style: 'font-size:30px' }, ar(e?.ar || s.element_id)), h('span.muted.small', ' ' + fmtDate(s.created_at))),
      h('div', s.status === 'pending' ? h('span.badge.grey', 'ждёт проверки') : h('span.badge.' + v[1], v[0]), s.error_type ? h('div.small', 'Тип: ' + s.error_type) : null, s.comment ? h('div.small', 'Комментарий: ' + s.comment) : null)));
  }
}

async function myGroupCount() {
  const { count } = await sb.from('group_members').select('*', { count: 'exact', head: true }).eq('student_id', session.user.id);
  return count || 0;
}

// ---------- настройки ----------
export async function viewSettings(root) {
  root.innerHTML = '';
  root.append(h('h1', 'Настройки'));
  const nameIn = h('input', { value: session.profile?.full_name || '' });
  root.append(h('div.card', h('label', 'Имя'), h('div.field-inline', nameIn, h('button.btn', { type: 'button', onclick: async () => {
    const { error } = await sb.from('profiles').update({ full_name: nameIn.value.trim() }).eq('id', session.user.id);
    if (error) return toast(error.message);
    await loadSession(); toast('Сохранено');
  } }, 'Сохранить')), h('p.muted.small', 'Почта: ' + esc(session.user.email))));

  const tr = h('input', { type: 'checkbox', style: 'width:auto', checked: settings.translit, onchange: (e) => (settings.translit = e.target.checked) });
  root.append(h('div.card', h('h3', 'Обучение'), h('label', { style: 'display:flex;gap:8px;align-items:center;color:var(--ink)' }, tr, 'Показывать русскую транслитерацию под слогами'),
    h('p.muted.small', 'По умолчанию выключено, чтобы ученик читал по арабским буквам, а не по русским.')));

  const theme = localStorage.getItem('ms:theme') || 'green', big = localStorage.getItem('ms:arsize') === 'large';
  const pick = (key, cur, opts) => h('div.row', opts.map(([v, label]) => h('button.btn.sm' + (v === cur ? '' : '.secondary'), { type: 'button', onclick: () => { localStorage.setItem(key, v); applyLook(); viewSettings(root); } }, label)));
  root.append(h('div.card', h('h3', 'Оформление'), h('label', 'Тема'), pick('ms:theme', theme, [['green', 'Зелёная'], ['night', 'Ночная'], ['sepia', 'Пергамент'], ['auto', 'Как на устройстве']]),
    h('label', 'Арабский текст'), pick('ms:arsize', big ? 'large' : 'normal', [['normal', 'Обычный'], ['large', 'Крупный']]),
    h('div.bayt-ar', { lang: 'ar', style: 'justify-content:center;margin-top:10px' }, 'بِسۡمِ ٱللَّهِ ٱلرَّحۡمَٰنِ ٱلرَّحِيمِ'),
    h('p.muted.small', 'Настройка хранится на этом устройстве. «Как на устройстве» включает ночную тему, когда телефон в тёмном режиме.')));

  const { data: langs } = await sb.from('languages').select('code,name,enabled').order('sort');
  const avail = (langs || []).filter((l) => l.enabled || isStaff());
  if (avail.length) {
    const sel = h('select', h('option', { value: 'ru' }, 'Русский'), avail.map((l) => h('option', { value: l.code, selected: currentLang() === l.code }, l.name + (l.enabled ? '' : ' (не опубликован)'))));
    sel.onchange = async () => {
      const v = sel.value;
      const { error } = await sb.from('profiles').update({ lang: v }).eq('id', session.user.id);
      if (error) return toast(error.message);
      setLang(v); localStorage.removeItem('ms:profile:' + session.user.id); location.reload();
    };
    root.append(h('div.card', h('h3', 'Язык объяснений'), sel, h('p.muted.small', 'Переводятся объяснения и подписи. Арабский текст — аяты, бейты, примеры — остаётся как есть. Чего в переводе ещё нет, показывается по-русски.')));
  }

  const code = h('input', { placeholder: 'Код группы, например A1B2C3' });
  const groups = h('div');
  root.append(h('div.card', h('h3', 'Моя группа'), groups, h('label', 'Вступить в группу по коду от преподавателя'), h('div.field-inline', code, h('button.btn', { type: 'button', onclick: async () => {
    const { error } = await sb.rpc('join_group', { code: code.value });
    if (error) return toast(error.message);
    toast('Вы вступили в группу'); viewSettings(root);
  } }, 'Вступить'))));
  const { data } = await sb.from('group_members').select('group_id, groups(name)').eq('student_id', session.user.id);
  groups.append(data?.length ? h('p', 'Вы в группах: ' + data.map((g) => g.groups?.name).join(', ')) : h('p.muted', 'Вы пока не в группе.'));

  root.append(h('div.card', h('button.btn.danger', { type: 'button', onclick: async () => { await sb.auth.signOut(); location.hash = '#/login'; location.reload(); } }, 'Выйти из аккаунта')));
  root.append(h('div.card.small.muted', 'Синхронизация: ', h('button.btn.sm.secondary', { type: 'button', onclick: async () => { await syncFromServer(); toast('Прогресс синхронизирован'); } }, 'Синхронизировать сейчас')));
}
