// Генерация и показ упражнений. Сложность растёт: 2 варианта → 4 варианта → соединение → две записи → чтение.
import { h, ar, shuffle, toast } from './ui.js';
import { hasAudio, play, stop, settings, startRecording, playBlob } from './audio.js';
import { lessonElements, knownUpTo, quranRef, course } from './content.js';
import { recordAnswer } from './store.js';
import { PER_GROUP_QUESTIONS } from './config.js';
import { sendSubmission } from './submit.js';

const CONFUSABLE = { 'ра': ['зай'], 'зай': ['ра'], 'та': ['ба', 'са', 'нун'] };

function pickDistractors(target, pool, n) {
  const others = pool.filter((e) => e.id !== target.id && e.ar !== target.ar);
  const sameKind = others.filter((e) => e.kind === target.kind);
  const tier1 = sameKind.filter((e) => e.group === target.group || (CONFUSABLE[target.group] || []).includes(e.group));
  const tier2 = sameKind.filter((e) => !tier1.includes(e));
  const tier3 = others.filter((e) => !sameKind.includes(e) && e.kind !== 'name');
  const out = [];
  for (const tier of [shuffle(tier1), shuffle(tier2), shuffle(tier3)]) for (const e of tier) if (out.length < n) out.push(e);
  return out;
}

const modeFor = (e) => (hasAudio(e.id) ? 'audio' : 'label');

function chooseSpec(target, pool, nOptions) {
  const type = target.kind === 'letter' ? 'letter' : 'choose';
  const basePool = type === 'letter' ? pool.filter((e) => e.kind === 'letter') : pool.filter((e) => e.kind !== 'letter' && e.kind !== 'name');
  const options = shuffle([target, ...pickDistractors(target, basePool, nOptions - 1)]);
  if (options.length < 2) return null;
  return { type, target, options, mode: modeFor(target), group: target.group };
}

export function buildPractice(lesson) {
  const pool = knownUpTo(lesson.id);
  const fresh = lesson.kind === 'review' ? knownUpTo(lesson.id).filter((e) => e.kind !== 'name') : lessonElements(lesson);
  const specs = [];
  for (const e of shuffle(fresh)) { const s = chooseSpec(e, pool, 2); if (s) specs.push(s); }
  for (const e of shuffle(fresh)) { const s = chooseSpec(e, pool, 4); if (s) specs.push(s); }
  const matchable = shuffle(fresh.filter((e) => e.kind !== 'letter'));
  if (matchable.length >= 3) specs.push({ type: 'match', pairs: matchable.slice(0, 4) });
  const withAudio = fresh.filter((e) => e.kind !== 'letter' && hasAudio(e.id));
  for (const t of shuffle(withAudio).slice(0, 2)) {
    const other = pickDistractors(t, pool.filter((e) => hasAudio(e.id) && e.kind !== 'letter' && e.kind !== 'name'), 1)[0];
    if (other) specs.push({ type: 'which', target: t, other });
  }
  const readable = fresh.filter((e) => e.kind !== 'letter');
  for (const t of shuffle(readable).slice(0, 2)) specs.push({ type: 'read', target: t });
  if (lesson.kind !== 'review') return specs;
  const choose = specs.filter((s) => s.type === 'choose' || s.type === 'letter').slice(0, 12);
  return [...choose, ...specs.filter((s) => s.type !== 'choose' && s.type !== 'letter')];
}

// Тест урока: по PER_GROUP_QUESTIONS вопросов на каждую новую букву / огласовку, плюс сочетания
export function buildTest(lesson) {
  const pool = knownUpTo(lesson.id);
  if (lesson.kind !== 'lesson') return buildMixedTest(lesson.kind === 'intro' ? moduleElementsOf(lesson) : pool.filter((e) => e.kind !== 'name'), pool, lesson.kind === 'intro' ? 15 : 12);
  const fresh = lessonElements(lesson);
  const groups = [...new Set(fresh.map((e) => e.group))];
  const questions = [];
  const gated = [];
  for (const g of groups) {
    const items = fresh.filter((e) => e.group === g);
    const qs = [];
    let i = 0, guard = 0;
    const order = shuffle(items);
    while (qs.length < PER_GROUP_QUESTIONS && guard++ < 20) {
      const s = chooseSpec(order[i++ % order.length], pool, 4);
      if (s) qs.push(s);
    }
    if (qs.length) { questions.push(...qs); if (g !== 'сочетания') gated.push(g); }
  }
  return { questions: spreadOut(questions), gated };
}

function moduleElementsOf(lesson) {
  const m = course.data.modules.find((x) => x.id === lesson.module);
  return m.lessons.flatMap(lessonElements);
}

function buildMixedTest(candidates, pool, n) {
  const allPool = [...new Map([...pool, ...candidates].map((e) => [e.id, e])).values()];
  const questions = [];
  for (const e of shuffle(candidates)) { if (questions.length >= n) break; const s = chooseSpec(e, allPool, 4); if (s) questions.push(s); }
  return { questions, gated: [] };
}

export function buildReview(elements) {
  const pool = [...new Map(elements.flatMap((e) => knownUpTo(e.lesson)).map((e) => [e.id, e])).values()];
  return shuffle(elements).map((e) => chooseSpec(e, pool, 4)).filter(Boolean);
}

// вопросы одной группы не подряд
function spreadOut(qs) {
  const s = shuffle(qs);
  for (let i = 1; i < s.length; i++) if (s[i].target.id === s[i - 1].target.id) { const j = s.findIndex((x, k) => k > i && x.target.id !== s[i].target.id); if (j > 0) [s[i], s[j]] = [s[j], s[i]]; }
  return s;
}

// ---------- показ ----------
const playBtn = (id, label = '▶ Слушать', opts) => h('button.btn.secondary', { type: 'button', onclick: () => play(id, opts) }, label);
const audioMissing = () => h('p.notice', 'Запись чтеца для этого элемента ещё не загружена — задание дано по названию.');

export function runSequence(root, specs, { lesson, test = false, title = '', onDone }) {
  const results = [];
  const queue = [...specs];
  const total = specs.length;
  let answered = 0;
  const requeued = new Set();

  function next() {
    stop();
    root.innerHTML = '';
    const spec = queue.shift();
    if (!spec) return onDone(results);
    const head = h('div.ex-head', h('b', title), h('span.muted.small', `${Math.min(answered + 1, total)} из ${total}`));
    const box = h('div.card');
    root.append(head, box);
    const finish = (ok, el) => {
      if (el) {
        results.push({ el, group: spec.group || el.group, ok, type: spec.type });
        recordAnswer({ lesson: lesson.id, type: spec.type, el: el.id, ok, test });
      }
      if (!ok && !test && spec.type !== 'match' && !requeued.has(spec)) { requeued.add(spec); queue.push(spec); }
      else answered++;
    };
    const continueBtn = () => h('button.btn', { type: 'button', onclick: next, style: 'margin-top:14px' }, queue.length ? 'Дальше' : 'Завершить');
    ({ choose: renderChoose, letter: renderChoose, match: renderMatch, which: renderWhich, read: renderRead })[spec.type](box, spec, { finish, continueBtn, test, lesson });
  }
  next();
}

function renderChoose(box, spec, { finish, continueBtn, test }) {
  const t = spec.target;
  const isLetter = spec.type === 'letter';
  const prompt = h('div.prompt');
  if (spec.mode === 'audio') {
    prompt.append(h('p', isLetter ? 'Послушайте название буквы и найдите её' : 'Послушайте и выберите, что прозвучало'), playBtn(t.id, '▶ Ещё раз'));
    setTimeout(() => play(t.id, { times: 1 }), 250);
  } else {
    prompt.append(h('p', isLetter ? 'Найдите букву' : 'Найдите, что читается как'), h('div', { style: 'font-size:30px;font-weight:700' }, `«${t.label}»`));
    if (!isLetter) prompt.append(audioMissing());
  }
  const opts = h('div.options');
  let done = false;
  for (const o of spec.options) {
    const b = h('button.option', { type: 'button', lang: 'ar' }, o.ar);
    b.onclick = () => {
      if (done) return; done = true;
      const ok = o.id === t.id;
      b.classList.add(ok ? 'correct' : 'wrong');
      [...opts.children].forEach((c, i) => { if (spec.options[i].id === t.id) c.classList.add('correct'); else if (c !== b) c.classList.add('dim'); });
      finish(ok, t);
      const fb = test
        ? h('div.feedback', { class: 'grey' }, 'Ответ записан.')
        : h('div.feedback.' + (ok ? 'ok' : 'bad'), ok ? 'Верно!' : ['Неверно. Правильно: ', ar(t.ar), settings.translit ? ` (${t.label})` : '']);
      if (test) fb.className = 'feedback info';
      box.append(fb, continueBtn());
      if (!test && hasAudio(t.id)) play(t.id, { times: 1 });
    };
    opts.append(b);
  }
  box.append(prompt, opts);
}

function renderMatch(box, spec, { finish, continueBtn }) {
  const pairs = spec.pairs;
  const audioMode = pairs.every((e) => hasAudio(e.id));
  box.append(h('p', audioMode ? 'Соедините написание со звучанием: нажмите слева, затем справа.' : 'Соедините написание с чтением: нажмите слева, затем справа.'));
  if (!audioMode) box.append(audioMissing());
  const left = h('div.stack'), right = h('div.stack');
  let selected = null, left_done = 0;
  const mistakes = new Set();
  const lbtns = new Map();
  for (const e of shuffle(pairs)) {
    const b = h('button.option', { type: 'button', lang: 'ar' }, e.ar);
    b.onclick = () => { lbtns.forEach((x) => x.classList.remove('selected')); b.classList.add('selected'); selected = e; };
    lbtns.set(e.id, b); left.append(b);
  }
  for (const e of shuffle(pairs)) {
    const b = h('button.option.text', { type: 'button' }, audioMode ? '▶ звук' : e.label);
    b.onclick = () => {
      if (audioMode) play(e.id, { times: 1 });
      if (!selected) return;
      if (selected.id === e.id) {
        lbtns.get(e.id).classList.add('done'); b.classList.add('done', 'correct');
        finish(!mistakes.has(e.id), e);
        selected = null; left_done++;
        if (left_done === pairs.length) box.append(h('div.feedback.ok', 'Все пары соединены.'), continueBtn());
      } else {
        mistakes.add(selected.id);
        b.classList.add('wrong'); setTimeout(() => b.classList.remove('wrong'), 600);
      }
    };
    right.append(b);
  }
  box.append(h('div.match-cols', left, right));
}

function renderWhich(box, spec, { finish, continueBtn }) {
  const { target, other } = spec;
  const order = shuffle([target, other]);
  box.append(h('p', 'Какая запись соответствует написанному?'), h('div.prompt', ar(target.ar)));
  const row = h('div.row', { style: 'justify-content:center' });
  let done = false;
  order.forEach((e, i) => {
    const listen = h('button.btn.secondary', { type: 'button', onclick: () => play(e.id, { times: 1 }) }, `▶ Запись ${i + 1}`);
    const pick = h('button.btn', { type: 'button' }, `Выбрать ${i + 1}`);
    pick.onclick = () => {
      if (done) return; done = true;
      const ok = e.id === target.id;
      finish(ok, target);
      box.append(h('div.feedback.' + (ok ? 'ok' : 'bad'), ok ? 'Верно!' : `Неверно: правильная — запись ${order.indexOf(target) + 1}.`), continueBtn());
    };
    row.append(h('div.stack', { style: 'text-align:center' }, listen, pick));
  });
  box.append(row);
}

function renderRead(box, spec, { continueBtn, lesson }) {
  const t = spec.target;
  const ref = quranRef(t);
  box.append(h('p', 'Прочитайте вслух и сравните с чтецом.'), h('div.prompt', ar(t.ar), ref ? h('p.muted.small', 'Слово из Корана: ' + ref) : null));
  const controls = h('div.row', { style: 'justify-content:center' });
  if (hasAudio(t.id)) controls.append(playBtn(t.id, '▶ Чтец'), playBtn(t.id, '🐢 Медленно', { slow: true }));
  else controls.append(h('span.notice', 'Запись чтеца ещё не загружена.'));
  box.append(controls);
  box.append(recorderWidget(t, lesson));
  box.append(h('p.muted.small', 'Это упражнение не ставит оценку: правильность чтения подтверждает преподаватель.'), continueBtn());
}

// Виджет записи: записать → прослушать → сравнить → отправить преподавателю
export function recorderWidget(t, lesson) {
  const wrap = h('div.card', { style: 'background:#fafaf7' });
  const status = h('span.muted.small', 'Запись остаётся на вашем устройстве, пока вы сами не отправите её.');
  let blob = null, rec = null;
  const recBtn = h('button.btn', { type: 'button' }, '● Записать себя');
  const mine = h('button.btn.secondary', { type: 'button', disabled: true }, '▶ Моя запись');
  const compare = h('button.btn.secondary', { type: 'button', disabled: true }, '⇄ Чтец, затем я');
  const send = h('button.btn.secondary', { type: 'button', disabled: true }, '✉ Отправить преподавателю');
  recBtn.onclick = async () => {
    if (!rec) {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return toast('Браузер не поддерживает запись голоса.');
      try { rec = await startRecording(); } catch { return toast('Нет доступа к микрофону.'); }
      stop();
      recBtn.innerHTML = ''; recBtn.append(h('span.rec-dot'), ' Остановить');
      status.textContent = 'Идёт запись…';
    } else {
      blob = await rec.stop(); rec = null;
      recBtn.textContent = '● Записать заново';
      status.textContent = 'Записано. Прослушайте и сравните.';
      mine.disabled = false; compare.disabled = !hasAudio(t.id); send.disabled = false;
    }
  };
  mine.onclick = () => blob && playBlob(blob);
  compare.onclick = async () => { await play(t.id, { times: 1 }); await new Promise((r) => setTimeout(r, 400)); await playBlob(blob); };
  send.onclick = async () => {
    send.disabled = true; status.textContent = 'Отправка…';
    try { await sendSubmission(lesson.id, t.id, blob); status.textContent = 'Отправлено. Ответ преподавателя появится в разделе «Мои записи».'; }
    catch (e) { status.textContent = 'Не удалось отправить: ' + (e.message || e); send.disabled = false; }
  };
  wrap.append(h('div.row', recBtn, mine, compare, send), h('p', status));
  return wrap;
}
