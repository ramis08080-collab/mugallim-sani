// Генерация и показ упражнений. Сложность растёт: 2 варианта → 4 варианта → соединение → две записи → чтение.
import { h, ar, arHl, shuffle, toast } from './ui.js';
import { hasAudio, isSynth, play, stop, settings, startRecording, playBlob } from './audio.js';
import { SELF_CHECK_LEVELS } from './config.js';
import { lessonElements, knownUpTo, quranRef, course, el, lessonRules, levelElements, levelOf } from './content.js';
import { recordAnswer, state, isMastered } from './store.js';
import { PER_GROUP_QUESTIONS } from './config.js';
import { sendSubmission } from './submit.js';

// Похожие звуки и написания (по разделам «Обратите внимание» в книге)
const CONFUSABLE = {
  'ра': ['зэй'], 'зэй': ['ра', 'зэль', 'за'], 'тэ': ['та', 'бэ', 'сэ', 'нун'], 'та': ['тэ', 'за'], 'бэ': ['тэ', 'нун', 'йэ'],
  'нун': ['бэ', 'тэ'], 'йэ': ['бэ'], 'син': ['сад', 'сэ', 'шин'], 'сад': ['син', 'дад'], 'сэ': ['син', 'тэ'], 'шин': ['син'],
  'ха': ['хэ', 'hэ', 'джим'], 'хэ': ['ха', 'джим'], 'hэ': ['ха', 'хэмзэ'], 'джим': ['ха', 'хэ'], 'эйн': ['гайн', 'хэмзэ'],
  'гайн': ['эйн'], 'хэмзэ': ['эйн', 'hэ'], 'дэль': ['дад', 'зэль'], 'дад': ['дэль', 'сад'], 'зэль': ['зэй', 'за', 'дэль'],
  'за': ['зэль', 'та'], 'кэф': ['каф'], 'каф': ['кэф', 'фэ'], 'фэ': ['каф'], 'лэм': ['кэф'], 'мим': ['бэ'], 'уау': ['фэ'],
};
const UNGATED = new Set(['слова', 'сравнение', 'сочетания', 'матн']);

function pickDistractors(target, pool, n, byLabel = false) {
  const labels = new Set([target.label]);
  let others = pool.filter((e) => e.id !== target.id && e.ar !== target.ar);
  // когда записи нет и вопрос задаётся по чтению, варианты с той же транслитерацией недопустимы
  if (byLabel) others = others.filter((e) => !labels.has(e.label));
  const sameKind = others.filter((e) => e.kind === target.kind);
  const tier1 = sameKind.filter((e) => e.group === target.group || (CONFUSABLE[target.group] || []).includes(e.group));
  const tier2 = sameKind.filter((e) => !tier1.includes(e));
  const tier3 = others.filter((e) => !sameKind.includes(e) && e.kind !== 'name');
  const out = [];
  for (const tier of [shuffle(tier1), shuffle(tier2), shuffle(tier3)]) for (const e of tier) {
    if (out.length >= n) break;
    if (byLabel && out.some((x) => x.label === e.label)) continue;
    out.push(e);
  }
  return out;
}

const modeFor = (e) => (hasAudio(e.id) ? 'audio' : 'label');

function ruleSpec(target, nOptions) {
  const rules = lessonRules(target);
  const right = rules.find((r) => r.key === target.rule);
  const others = shuffle(rules.filter((r) => r.key !== target.rule)).slice(0, Math.max(1, nOptions - 1));
  return { type: 'rule', target, options: shuffle([right, ...others]), group: target.group };
}

// Бейты матна: «выбери второе полустишие» или «вставь пропущенное слово»
const allBayts = () => course.lessons.flatMap((l) => (l.items || []).filter((i) => i.kind === 'bayt')).map((i) => el(i.id));
const baytWords = (t) => t.split(/\s+/).filter((w) => w.replace(/[\u064B-\u0652\u0670]/g, '').length > 1);

export const selfMode = (lesson, t) => SELF_CHECK_LEVELS.includes(levelOf((t && course.lessonById.get(t.lesson)) || lesson));

function baytSpec(target, mode) {
  const others = allBayts().filter((b) => b.id !== target.id);
  mode = mode || ['next', 'gap', 'build'][Math.floor(Math.random() * 3)];
  if (mode === 'build') {
    const words = (target.sadr + ' ' + target.ajuz).split(/\s+/).filter(Boolean);
    return { type: 'bayt', mode: 'build', target, words, tiles: shuffle(words.map((w, i) => ({ w, i }))), group: target.group };
  }
  if (mode === 'next' && others.length >= 3) {
    const opts = shuffle([target.ajuz, ...shuffle(others.map((b) => b.ajuz)).slice(0, 3)]);
    return { type: 'bayt', mode: 'next', target, options: opts, answer: target.ajuz, group: target.group };
  }
  const words = baytWords(target.ajuz);
  const word = shuffle(words)[0];
  const pool = [...new Set(others.flatMap((b) => baytWords(b.sadr + ' ' + b.ajuz)))].filter((w) => w !== word);
  if (!word || pool.length < 3) return null;
  return { type: 'bayt', mode: 'gap', target, word, options: shuffle([word, ...shuffle(pool).slice(0, 3)]), answer: word, group: target.group };
}

export function chooseSpec(target, pool, nOptions) {
  if (target.kind === 'bayt') return baytSpec(target);
  if (target.kind === 'rule') return ruleSpec(target, nOptions);
  const type = target.kind === 'letter' ? 'letter' : 'choose';
  const basePool = type === 'letter' ? pool.filter((e) => e.kind === 'letter') : pool.filter((e) => e.kind !== 'letter' && e.kind !== 'name');
  const mode = modeFor(target);
  const options = shuffle([target, ...pickDistractors(target, basePool, nOptions - 1, mode !== 'audio')]);
  if (options.length < 2) return null;
  return { type, target, options, mode, group: target.group };
}

export function buildPractice(lesson) {
  const pool = knownUpTo(lesson.id);
  const fresh = lesson.exam ? shuffle(levelElements(levelOf(lesson))) : lesson.kind === 'review' ? moduleElementsOf(lesson).filter((e) => e.kind !== 'name') : lessonElements(lesson);
  const specs = [];
  // не больше 10 заданий каждого вида, чтобы занятие укладывалось в 10–15 минут
  const letters = fresh.filter((e) => e.kind === 'letter');
  const rest = shuffle(fresh.filter((e) => e.kind !== 'letter'));
  for (const e of [...letters, ...rest].slice(0, 10)) { const s = chooseSpec(e, pool, 2); if (s) specs.push(s); }
  for (const e of [...letters, ...shuffle(rest)].slice(0, 10)) { const s = chooseSpec(e, pool, 4); if (s) specs.push(s); }
  const matchable = shuffle(fresh.filter((e) => e.kind !== 'letter' && e.kind !== 'rule' && e.kind !== 'bayt'));
  if (matchable.length >= 3) specs.push({ type: 'match', pairs: matchable.slice(0, 4) });
  const withAudio = fresh.filter((e) => e.kind !== 'letter' && hasAudio(e.id));
  for (const t of shuffle(withAudio).slice(0, 2)) {
    const other = pickDistractors(t, pool.filter((e) => hasAudio(e.id) && e.kind !== 'letter' && e.kind !== 'name'), 1)[0];
    if (other) specs.push({ type: 'which', target: t, other });
  }
  // пары для сравнения из урока повторения
  for (const [a, b] of lesson.contrast || []) {
    const ea = el(a), eb = el(b);
    if (!ea || !eb) continue;
    if (hasAudio(a) && hasAudio(b)) specs.push({ type: 'which', target: shuffle([ea, eb])[0], other: null, pair: [ea, eb] });
    else specs.push({ type: 'choose', target: ea, options: shuffle([ea, eb]), mode: 'label', group: 'сравнение' });
  }
  const readable = fresh.filter((e) => e.kind !== 'letter');
  for (const t of shuffle(readable).slice(0, 2)) specs.push({ type: 'read', target: t });
  if (lesson.kind !== 'review') return specs;
  const choose = specs.filter((s) => s.type === 'choose' || s.type === 'letter').slice(0, 12);
  return [...choose, ...specs.filter((s) => s.type !== 'choose' && s.type !== 'letter')];
}

// Тест урока: по PER_GROUP_QUESTIONS вопросов на каждую новую букву / огласовку, плюс сочетания
// Отбор с весом: чаще попадается то, где были ошибки и что ещё не освоено
export function weighted(list, n) {
  const pool = list.map((e) => { const m = state.mastery[e.id]; return { e, w: 1 + 2 * (m?.w || 0) + (isMastered(m) ? 0 : 1) }; });
  const out = [];
  while (out.length < n && pool.length) {
    let r = Math.random() * pool.reduce((s, x) => s + x.w, 0), i = 0;
    while (i < pool.length - 1 && (r -= pool[i].w) > 0) i++;
    out.push(pool.splice(i, 1)[0].e);
  }
  return out;
}

export function buildTest(lesson) {
  const pool = knownUpTo(lesson.id);
  if (lesson.kind === 'entry') {
    // входной тест: материал всех предыдущих уровней — буквы, слоги, слова, правила
    const all = Array.from({ length: levelOf(lesson) - 1 }, (_, k) => levelElements(k + 1)).flat();
    const n = lesson.questions || 30;
    const pick = (kinds, k) => weighted(all.filter((e) => kinds.includes(e.kind)), k).map((e) => chooseSpec(e, all, 4)).filter(Boolean);
    const qs = [...pick(['letter'], Math.round(n * 0.2)), ...pick(['syllable'], Math.round(n * 0.2)), ...pick(['word'], Math.round(n * 0.3))];
    qs.push(...pick(['rule'], n - qs.length));
    return { questions: shuffle(qs), gated: [] };
  }
  if (lesson.exam) {
    // экзамен уровня: поровну правила и бейты из всех модулей уровня
    const all = levelElements(levelOf(lesson));
    const pick = (kind, n) => weighted(all.filter((e) => e.kind === kind), n).map((e) => chooseSpec(e, pool, 4)).filter(Boolean);
    const half = Math.round((lesson.questions || 40) / 2);
    const bayts = weighted(all.filter((e) => e.kind === 'bayt'), half).map((e, i) => baytSpec(e, ['build', 'next', 'build', 'gap'][i % 4])).filter(Boolean);
    return { questions: shuffle([...pick('rule', half), ...bayts]), gated: [] };
  }
  if (lesson.kind !== 'lesson') return buildMixedTest(moduleElementsOf(lesson).filter((e) => e.kind !== 'name'), pool, lesson.kind === 'intro' ? 15 : 14);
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
    if (qs.length) { questions.push(...qs); if (!UNGATED.has(g)) gated.push(g); }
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
  for (const e of weighted(candidates, candidates.length)) { if (questions.length >= n) break; const s = chooseSpec(e, allPool, 4); if (s) questions.push(s); }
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

export function runSequence(root, specs, { lesson, test = false, title = '', onDone, srs = true, rate = false }) {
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
    let pending = null;
    const finish = (ok, el, ans) => {
      if (el) {
        results.push({ el, group: spec.group || el.group, ok, type: spec.type, ans });
        // в режиме оценки верный ответ записывается после выбора «трудно / нормально / легко»
        if (rate && ok && !requeued.has(spec)) pending = el;
        else recordAnswer({ lesson: lesson.id, type: spec.type, el: el.id, ok, test, srs: srs && !requeued.has(spec), r: ok ? 2 : 0 });
      }
      if (!ok && !test && spec.type !== 'match' && !requeued.has(spec)) { requeued.add(spec); queue.push(spec); }
      else answered++;
    };
    const continueBtn = () => {
      if (!pending) return h('button.btn', { type: 'button', onclick: next, style: 'margin-top:14px' }, queue.length ? 'Дальше' : 'Завершить');
      const el = pending; pending = null;
      const go = (r) => () => { recordAnswer({ lesson: lesson.id, type: spec.type, el: el.id, ok: true, test, r }); next(); };
      return h('div', { style: 'margin-top:14px' }, h('p.muted.small', { style: 'margin:0 0 6px' }, 'Насколько легко вспомнили?'),
        h('div.row', h('button.btn.secondary', { type: 'button', onclick: go(1) }, 'Трудно'), h('button.btn', { type: 'button', onclick: go(2) }, 'Нормально'), h('button.btn.secondary', { type: 'button', onclick: go(3) }, 'Легко')));
    };
    ({ choose: renderChoose, letter: renderChoose, match: renderMatch, which: renderWhich, read: renderRead, rule: renderRule, bayt: renderBayt })[spec.type](box, spec, { finish, continueBtn, test, lesson });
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
      finish(ok, t, { k: 'pick', p: o.id });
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

function renderRule(box, spec, { finish, continueBtn, test }) {
  const t = spec.target;
  box.append(h('p', course.lessonById.get(t.lesson)?.ruleQ || 'Какое правило в выделенном месте?'), h('div.prompt.rule-q', arHl(t.ar, t.hl), h('p.muted.small', quranRef(t))));
  const opts = h('div.options');
  let done = false;
  for (const o of spec.options) {
    const b = h('button.option.rulebtn', { type: 'button' }, o.name);
    b.onclick = () => {
      if (done) return; done = true;
      const ok = o.key === t.rule;
      b.classList.add(ok ? 'correct' : 'wrong');
      [...opts.children].forEach((c, i) => { if (spec.options[i].key === t.rule) c.classList.add('correct'); else if (c !== b) c.classList.add('dim'); });
      finish(ok, t, { k: 'rule', p: o.key });
      box.append(test ? h('div.feedback.info', 'Ответ записан.') : h('div.feedback.' + (ok ? 'ok' : 'bad'), ok ? 'Верно!' : `Неверно. Здесь: ${t.group}.`), continueBtn());
    };
    opts.append(b);
  }
  box.append(opts);
}

// Собрать бейт из слов: нажимайте слова по порядку; нажатие на поставленное слово возвращает его обратно
function renderBuild(box, spec, { finish, continueBtn, test }) {
  const t = spec.target;
  const line = h('div.build-line', { lang: 'ar' }), bank = h('div.build-bank', { lang: 'ar' });
  const placed = [];
  let done = false;
  const check = h('button.btn', { type: 'button', disabled: true, style: 'margin-top:12px' }, 'Проверить');
  const paint = () => {
    line.innerHTML = ''; bank.innerHTML = '';
    if (!placed.length) line.append(h('span.muted.small', { lang: 'ru' }, 'Здесь появится бейт'));
    placed.forEach((x, k) => line.append(h('button.tile', { type: 'button', onclick: () => { if (done) return; placed.splice(k, 1); paint(); } }, x.w)));
    spec.tiles.filter((x) => !placed.includes(x)).forEach((x) => bank.append(h('button.tile', { type: 'button', onclick: () => { if (done) return; placed.push(x); paint(); } }, x.w)));
    check.disabled = placed.length !== spec.tiles.length;
  };
  check.onclick = () => {
    if (done) return; done = true;
    const ok = placed.every((x, k) => x.w === spec.words[k]);
    line.classList.add(ok ? 'correct' : 'wrong'); check.remove();
    finish(ok, t, { k: 'build', p: placed.map((x) => x.w) });
    box.append(test ? h('div.feedback.info', 'Ответ записан.') : h('div.feedback.' + (ok ? 'ok' : 'bad'), ok ? 'Верно!' : ['Неверно. Бейт целиком: ', h('span', { lang: 'ar', class: 'ar' }, `${t.sadr} ٭ ${t.ajuz}`)]),
      !test && t.tr ? h('p.muted.small', 'Смысл: ' + t.tr) : null, continueBtn());
  };
  box.append(h('p', `Бейт ${t.n}: соберите его из слов по порядку`), line, bank, check);
  paint();
}

function renderBayt(box, spec, ctx) {
  if (spec.mode === 'build') return renderBuild(box, spec, ctx);
  const { finish, continueBtn, test } = ctx;
  const t = spec.target;
  const gapped = spec.mode === 'gap' ? t.ajuz.replace(spec.word, ' ____ ') : '…';
  box.append(h('p', spec.mode === 'next' ? `Бейт ${t.n}: выберите второе полустишие` : `Бейт ${t.n}: какое слово пропущено?`),
    h('div.prompt.bayt-ar', { lang: 'ar' }, h('span', t.sadr), h('span.bayt-sep', '٭'), h('span', gapped)));
  const opts = h('div.options' + (spec.mode === 'next' ? '.wide' : ''));
  let done = false;
  for (const o of spec.options) {
    const b = h('button.option', { type: 'button', lang: 'ar', style: spec.mode === 'next' ? 'font-size:24px;line-height:1.8' : 'font-size:30px' }, o);
    b.onclick = () => {
      if (done) return; done = true;
      const ok = o === spec.answer;
      b.classList.add(ok ? 'correct' : 'wrong');
      [...opts.children].forEach((c, i) => { if (spec.options[i] === spec.answer) c.classList.add('correct'); else if (c !== b) c.classList.add('dim'); });
      finish(ok, t, spec.mode === 'gap' ? { k: 'gap', w: spec.word, p: o } : { k: 'next', p: o });
      box.append(test ? h('div.feedback.info', 'Ответ записан.') : h('div.feedback.' + (ok ? 'ok' : 'bad'), ok ? 'Верно!' : ['Неверно. Бейт целиком: ', h('span', { lang: 'ar', class: 'ar' }, `${t.sadr} ٭ ${t.ajuz}`)]),
        !test && t.tr ? h('p.muted.small', 'Смысл: ' + t.tr) : null, continueBtn());
    };
    opts.append(b);
  }
  box.append(opts);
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
  const { target } = spec;
  const other = spec.other || spec.pair.find((x) => x.id !== target.id);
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
  box.append(h('p', 'Прочитайте вслух и сравните с чтецом.'), h('div.prompt' + (t.kind === 'rule' ? '.rule-q' : ''), t.kind === 'rule' ? arHl(t.ar, t.hl) : t.kind === 'bayt' ? h('div.bayt-ar', { lang: 'ar' }, h('span', t.sadr), h('span.bayt-sep', '٭'), h('span', t.ajuz)) : ar(t.ar), ref ? h('p.muted.small', 'Из Корана: ' + ref) : null));
  const controls = h('div.row', { style: 'justify-content:center' });
  if (hasAudio(t.id)) controls.append(playBtn(t.id, '▶ Чтец'), playBtn(t.id, '🐢 Медленно', { slow: true }));
  else controls.append(h('span.notice', 'Запись чтеца ещё не загружена.'));
  if (isSynth(t.id)) box.append(h('p.notice', 'Сейчас звучит черновой синтез, а не чтец.'));
  box.append(controls);
  box.append(recorderWidget(t, lesson, { srs: spec.srs !== false }));
  box.append(h('p.muted.small', selfMode(lesson, t) ? 'Это самопроверка: запишите себя, прослушайте и честно оцените. То, что не получилось, вернётся на повторение.' : 'Это упражнение не ставит оценку: правильность чтения подтверждает преподаватель.'), continueBtn());
}

// Виджет записи: записать → прослушать → сравнить → отправить преподавателю
export function recorderWidget(t, lesson, { rate = true, srs = true } = {}) {
  const self = selfMode(lesson, t);
  const wrap = h('div.card', { style: 'background:var(--chip)' });
  const status = h('span.muted.small', self ? 'Запись остаётся только на вашем устройстве и никуда не отправляется.' : 'Запись остаётся на вашем устройстве, пока вы сами не отправите её.');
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
  if (!self) { wrap.append(h('div.row', recBtn, mine, compare, send), h('p', status)); return wrap; }
  // самостоятельная аттестация: вместо отправки — честная самооценка
  wrap.append(h('div.row', recBtn, mine, compare), h('p', status));
  if (rate) {
    const row = h('div.row');
    const opts = [['ok', 'Получилось', true], ['bad', 'Есть ошибки', false], ['unsure', 'Не уверен(а)', false]];
    let rated = false;
    for (const [key, label, ok] of opts) row.append(h('button.btn.sm.secondary', { type: 'button', onclick: (ev) => {
      if (rated) return; rated = true;
      [...row.children].forEach((b) => (b.disabled = true)); ev.target.classList.remove('secondary');
      recordAnswer({ lesson: lesson.id, type: 'self-' + key, el: t.id, ok, srs: srs && !ok });
      status.textContent = ok ? 'Отмечено: получилось.' : 'Отмечено. Этот пример вернётся на повторение.';
    } }, label));
    wrap.append(h('p.small', { style: 'margin:8px 0 4px' }, 'Сравните себя с образцом и оцените:'), row);
  }
  return wrap;
}
