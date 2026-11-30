// Стенд сравнения синтезаторов. Отдельная страница: приложение и голос по умолчанию не меняются.
import { SUPABASE_URL, SUPABASE_KEY, AUDIO_BUCKET } from '../js/config.js';
import { h, toast } from '../js/ui.js';

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
const app = document.getElementById('app');
const audio = new Audio();
const S = { set: null, samples: {}, reviews: {}, user: null, staff: false, blind: false, order: [], rate: 1 };
const url = (p) => `${SUPABASE_URL}/storage/v1/object/public/${AUDIO_BUCKET}/${p.split('/').map(encodeURIComponent).join('/')}`;
const key = (eng, frag) => eng + '|' + frag;

async function load() {
  S.set = await fetch('set.json', { cache: 'no-cache' }).then((r) => r.json());
  const { data: s } = await sb.auth.getSession();
  S.user = s.session?.user || null;
  if (S.user) {
    const { data: p } = await sb.from('profiles').select('role,full_name').eq('id', S.user.id).single();
    S.staff = ['teacher', 'admin'].includes(p?.role);
  }
  await refresh();
}

async function refresh() {
  const v = S.set.version;
  const { data } = await sb.from('tts_samples').select('engine,fragment_id,path,params,created_at').eq('set_version', v);
  S.samples = Object.fromEntries((data || []).map((r) => [key(r.engine, r.fragment_id), r]));
  if (S.staff) {
    const { data: rv } = await sb.from('tts_reviews').select('*').eq('set_version', v).eq('reviewer_id', S.user.id);
    S.reviews = Object.fromEntries((rv || []).map((r) => [key(r.engine, r.fragment_id), r]));
  }
  if (!S.order.length) S.order = S.set.engines.map((e) => e.id);
  render();
}

function engTitle(e, i) { return S.blind ? `Голос ${String.fromCharCode(65 + i)}` : e.title; }
const engines = () => S.order.map((id) => S.set.engines.find((e) => e.id === id));

async function playSrc(src, btn) {
  document.querySelectorAll('.play.playing').forEach((b) => b.classList.remove('playing'));
  btn?.classList.add('playing');
  audio.src = src; audio.playbackRate = S.rate; audio.preservesPitch = true;
  await audio.play().catch(() => toast('Не удалось воспроизвести'));
  audio.onended = () => btn?.classList.remove('playing');
}

function render() {
  app.innerHTML = '';
  app.append(h('h1', 'Сравнение озвучки букв и примеров'),
    h('div.card.stack',
      h('p', { style: 'margin:0' }, 'Один и тот же набор фрагментов озвучен разными синтезаторами. Слушайте и отмечайте для каждого голоса: ✓ верно, ~ неточность, ✗ ошибка. Галочка «махрадж» — если звук образуется не там, где нужно. Приложение по-прежнему использует Azure; голос меняется только после решения преподавателя.'),
      h('p.small.muted', { style: 'margin:0' }, `Набор ${S.set.version}: ${S.set.fragments.length} фрагментов. Параметры каждого голоса записаны в set.json и в каждой строке tts_samples, поэтому генерацию можно повторить.`)));
  if (!S.user) app.append(h('div.notice', 'Чтобы ставить оценки и создавать записи, войдите в приложение как преподаватель: ', h('a', { href: '../' }, 'вход'), '. Слушать и скачивать можно без входа.'));

  // панель
  const blind = h('input', { type: 'checkbox', style: 'width:auto', checked: S.blind, onchange: (e) => { S.blind = e.target.checked; if (S.blind) S.order = shuffle(S.order); else S.order = S.set.engines.map((x) => x.id); render(); } });
  const rate = h('select', { style: 'width:auto', onchange: (e) => (S.rate = Number(e.target.value)) }, h('option', { value: '1' }, 'скорость 1×'), h('option', { value: '0.75', selected: S.rate === 0.75 }, 'медленно 0,75×'));
  app.append(h('div.card.row', h('label', { style: 'display:flex;gap:6px;align-items:center;margin:0;color:var(--ink)' }, blind, 'слепое сравнение (имена скрыты, порядок перемешан)'), rate,
    h('button.btn.sm.secondary', { type: 'button', onclick: () => downloadZip(null) }, '⬇ ZIP: все MP3'),
    S.staff ? h('button.btn.sm.secondary', { type: 'button', onclick: exportCsv }, '⬇ Оценки (CSV)') : null));

  // генерация
  if (S.staff) {
    const box = h('div.card', h('h3', { style: 'margin-top:0' }, 'Создание записей'), h('p.small.muted', 'Ключи хранятся только в секретах Supabase. «Проверить» делает один короткий запрос без сохранения.'));
    const tbl = h('table.tbl');
    for (const e of S.set.engines) {
      const done = S.set.fragments.filter((f) => S.samples[key(e.id, f.id)]).length;
      const st = h('span.small.muted', `${done} из ${S.set.fragments.length}`);
      tbl.append(h('tr', h('td', e.title), h('td', st),
        h('td', h('button.btn.sm.ghost', { type: 'button', onclick: () => check(e, st) }, 'Проверить')),
        h('td', h('button.btn.sm' + (done ? '.secondary' : ''), { type: 'button', onclick: (ev) => generate(e, st, ev.target, false) }, done < S.set.fragments.length ? 'Создать недостающие' : 'Готово'),
          ' ', done ? h('button.btn.sm.ghost', { type: 'button', onclick: (ev) => generate(e, st, ev.target, true) }, 'пересоздать все') : null),
        h('td', h('button.btn.sm.ghost', { type: 'button', onclick: () => downloadZip(e.id) }, '⬇ ZIP'))));
    }
    box.append(tbl);
    app.append(box);
  }

  app.append(summary());

  // таблица сравнения
  const tbl = h('table.cmp');
  const eng = engines();
  tbl.append(h('tr', h('th', 'Фрагмент'), eng.map((e, i) => h('th', engTitle(e, i)))));
  let group = '';
  for (const f of S.set.fragments) {
    if (f.group !== group) { group = f.group; tbl.append(h('tr.grp', h('td', { colspan: eng.length + 1 }, group))); }
    const pair = f.pair ? S.set.fragments.find((x) => x.id === f.pair) : null;
    tbl.append(h('tr', h('td.frag', h('span.ar', { lang: 'ar', dir: 'rtl' }, f.ar), h('span.small.muted', f.note), pair ? h('div.small', 'пара: ', h('span.ar', { lang: 'ar', style: 'font-size:22px;display:inline' }, pair.ar)) : null),
      eng.map((e) => h('td', cell(e, f, pair)))));
  }
  app.append(h('div', { style: 'overflow-x:auto' }, tbl));
  app.append(h('p.small.muted', 'Текст фрагментов взят из курса (книга «Муаллим сани»). Пометки под фрагментами — подсказка, что слушать; решение за преподавателем.'));
}

function cell(e, f, pair) {
  const s = S.samples[key(e.id, f.id)];
  if (!s) return h('span.missing', 'нет записи');
  const btn = h('button.btn.sm.secondary.play', { type: 'button', onclick: () => playSrc(url(s.path), btn) }, '▶');
  const parts = [h('div.row', btn,
    pair && S.samples[key(e.id, pair.id)] ? h('button.btn.sm.ghost', { type: 'button', title: 'Сначала этот, потом пара', onclick: async () => { await playSrc(url(s.path), btn); await new Promise((r) => (audio.onended = r)); await new Promise((r) => setTimeout(r, 500)); playSrc(url(S.samples[key(e.id, pair.id)].path)); } }, '⇄') : null,
    h('a.btn.sm.ghost', { href: url(s.path), download: `${e.id}_${f.id}.mp3`, title: 'Скачать MP3' }, '⬇'))];
  if (S.staff) {
    const r = S.reviews[key(e.id, f.id)] || {};
    const save = async (patch) => {
      const row = { set_version: S.set.version, engine: e.id, fragment_id: f.id, reviewer_id: S.user.id, verdict: r.verdict || 'ok', makhraj_issue: !!r.makhraj_issue, comment: r.comment || null, ...patch, updated_at: new Date().toISOString() };
      if (!row.verdict) return;
      const { error } = await sb.from('tts_reviews').upsert(row, { onConflict: 'set_version,engine,fragment_id,reviewer_id' });
      if (error) return toast(error.message);
      S.reviews[key(e.id, f.id)] = row; Object.assign(r, row);
      const sum = document.getElementById('summary'); if (sum) sum.replaceWith(summary());
    };
    const vb = h('div.row');
    for (const [v, label] of [['ok', '✓'], ['minor', '~'], ['wrong', '✗']]) {
      const b = h('button.v.' + v, { type: 'button', class: r.verdict === v ? 'on' : '' }, label);
      b.onclick = async () => { await save({ verdict: v }); [...vb.children].forEach((x) => x.classList.remove('on')); b.classList.add('on'); };
      vb.append(b);
    }
    const mk = h('input', { type: 'checkbox', style: 'width:auto', checked: !!r.makhraj_issue, onchange: (ev) => save({ makhraj_issue: ev.target.checked, verdict: r.verdict || 'wrong' }) });
    const cm = h('input', { type: 'text', placeholder: 'комментарий', value: r.comment || '', onchange: (ev) => save({ comment: ev.target.value.trim() || null, verdict: r.verdict || 'minor' }) });
    parts.push(vb, h('label', { style: 'display:flex;gap:4px;align-items:center;margin:0;font-size:12px;color:var(--ink)' }, mk, 'махрадж'), cm);
  }
  return h('div.cell', parts);
}

function summary() {
  const eng = engines();
  const box = h('div.card', { id: 'summary' }, h('h3', { style: 'margin-top:0' }, 'Итог оценок'));
  if (!S.staff) { box.append(h('p.small.muted', 'Итоги видит преподаватель после входа.')); return box; }
  const t = h('table.tbl.sum', h('tr', h('th', 'Голос'), h('th', 'оценено'), h('th', '✓'), h('th', '~'), h('th', '✗'), h('th', 'махрадж')));
  eng.forEach((e, i) => {
    const rs = S.set.fragments.map((f) => S.reviews[key(e.id, f.id)]).filter(Boolean);
    const c = (v) => rs.filter((r) => r.verdict === v).length;
    t.append(h('tr', h('td', engTitle(e, i)), h('td', `${rs.length} из ${S.set.fragments.length}`), h('td', String(c('ok'))), h('td', String(c('minor'))), h('td', String(c('wrong'))), h('td', String(rs.filter((r) => r.makhraj_issue).length))));
  });
  box.append(t);
  // фрагменты, где все оценённые голоса ошиблись: кандидаты на запись преподавателя
  const bad = S.set.fragments.filter((f) => {
    const rs = S.set.engines.map((e) => S.reviews[key(e.id, f.id)]).filter(Boolean);
    return rs.length >= 2 && rs.every((r) => r.verdict === 'wrong' || r.makhraj_issue);
  });
  if (bad.length) box.append(h('p', { style: 'margin-bottom:0' }, h('b', 'Ни один синтезатор не справился — нужна короткая запись преподавателя: '), bad.map((f) => h('span.ar', { lang: 'ar', style: 'font-size:24px;display:inline;margin:0 6px' }, f.ar))));
  return box;
}

async function check(e, st) {
  st.textContent = 'проверяю…';
  const r = await call({ set_version: S.set.version, engine: e, check: true });
  st.textContent = r.ok ? 'ключ работает' : 'ошибка: ' + (r.error || r._status);
}

async function generate(e, st, btn, all) {
  const todo = S.set.fragments.filter((f) => all || !S.samples[key(e.id, f.id)]);
  if (!todo.length) return;
  if (!confirm(`Создать ${todo.length} записей голосом «${e.title}»?`)) return;
  btn.disabled = true;
  const errors = [];
  for (let i = 0; i < todo.length; i += 8) {
    st.textContent = `создаю ${i} из ${todo.length}…`;
    const r = await call({ set_version: S.set.version, engine: e, items: todo.slice(i, i + 8).map((f) => ({ id: f.id, ar: f.ar })) });
    if (r.error || !r.results) { errors.push(r.error || r._status); break; }
    for (const [id, v] of Object.entries(r.results)) if (v !== 'ok') errors.push(`${id}: ${v}`);
    if (errors.length > 5) break;
  }
  btn.disabled = false;
  await refresh();
  if (errors.length) toast('Ошибки: ' + errors.slice(0, 2).join('; '), 8000);
}

async function call(body) {
  const { data: { session } } = await sb.auth.getSession();
  try {
    const r = await fetch(`${SUPABASE_URL}/functions/v1/tts-compare`, { method: 'POST', headers: { Authorization: `Bearer ${session?.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    return r.ok ? j : { ...j, _status: r.status, error: j.error || `HTTP ${r.status}` };
  } catch (err) { return { error: String(err) }; }
}

function shuffle(a) { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; }

function exportCsv() {
  const rows = [['набор', 'голос', 'фрагмент', 'текст', 'оценка', 'махрадж', 'комментарий']];
  for (const r of Object.values(S.reviews)) {
    const f = S.set.fragments.find((x) => x.id === r.fragment_id);
    rows.push([r.set_version, S.set.engines.find((e) => e.id === r.engine)?.title || r.engine, r.fragment_id, f?.ar || '', r.verdict, r.makhraj_issue ? 'да' : '', r.comment || '']);
  }
  const csv = '﻿' + rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\n');
  saveBlob(new Blob([csv], { type: 'text/csv' }), `оценки-озвучки-${S.set.version}.csv`);
}

// ---------- ZIP без сжатия (MP3 и так сжат) ----------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) {
  const enc = new TextEncoder(), chunks = [], central = [];
  let off = 0;
  for (const f of files) {
    const name = enc.encode(f.name), data = f.data, crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(lh.buffer), name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true); ch.setUint32(42, off, true);
    central.push(new Uint8Array(ch.buffer), name);
    off += 30 + name.length + data.length;
  }
  const csize = central.reduce((s, c) => s + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, csize, true); end.setUint32(16, off, true);
  return new Blob([...chunks, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}

async function downloadZip(engineId) {
  const eng = S.set.engines.filter((e) => !engineId || e.id === engineId);
  const files = [];
  let lines = [`Сравнение озвучки «Мугаллим сани», набор ${S.set.version}`, ''];
  toast('Собираю архив…', 20000);
  let n = 0;
  for (const e of eng) {
    lines.push(`== ${e.title} (${e.id})`);
    for (const [i, f] of S.set.fragments.entries()) {
      const s = S.samples[key(e.id, f.id)];
      if (!s) continue;
      const data = new Uint8Array(await fetch(url(s.path)).then((r) => r.arrayBuffer()));
      const name = `${e.id}/${String(i + 1).padStart(2, '0')}_${f.id}.mp3`;
      files.push({ name, data }); n++;
      lines.push(`${name}\t${f.ar}\t${f.group}\t${JSON.stringify(s.params)}`);
    }
    lines.push('');
  }
  if (!n) return toast('Записей пока нет');
  files.push({ name: 'список.txt', data: new TextEncoder().encode('﻿' + lines.join('\n')) });
  saveBlob(zip(files), `озвучка-${S.set.version}${engineId ? '-' + engineId : ''}.zip`);
  toast(`Архив готов: ${n} MP3`);
}

function saveBlob(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

load().catch((e) => { app.innerHTML = ''; app.append(h('p.feedback.bad', 'Ошибка: ' + e.message)); });
