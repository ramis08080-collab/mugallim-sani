// Основа для переводов курса на другие языки.
// Перевод хранится в таблице translations: ключ = «<id урока>:<путь к строке>», текст, статус (draft/checked).
// Арабский текст (аяты, бейты, примеры) не переводится и не меняется.
import { sb } from './db.js';

const SKIP = new Set(['id', 'ar', 'hl', 'ayah_text', 'audio', 'key', 'rule', 'kind', 'module', 'sadr', 'ajuz', 'name_ar', 'status', 'answer', 'plain']);
const CYR = /[А-Яа-яЁё]/;

function walk(node, path, out) {
  if (typeof node === 'string') { if (CYR.test(node)) out.push([path, node]); return; }
  if (Array.isArray(node)) return node.forEach((v, i) => walk(v, path ? `${path}.${i}` : String(i), out));
  if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) if (!SKIP.has(k)) walk(v, path ? `${path}.${k}` : k, out);
}

// Все русские строки курса: [[ключ, текст], …]
export function courseStrings(data) {
  const out = [];
  for (const [i, lv] of (data.levels || []).entries()) walk({ title: lv.title, note: lv.note }, `level:${lv.n ?? i}`, out);
  for (const m of data.modules) {
    walk({ title: m.title, note: m.note, intro: m.intro }, `mod:${m.id}`, out);
    for (const l of m.lessons) { const one = []; walk(l, '', one); for (const [p, t] of one) out.push([`${l.id}:${p}`, t]); }
  }
  return out.map(([k, t]) => [k.replace(/^(level:\w+|mod:[^.]+)\./, '$1:'), t]);
}

function setPath(obj, path, text) {
  const parts = path.split('.');
  let cur = obj;
  for (const p of parts.slice(0, -1)) { cur = cur?.[p]; if (cur == null) return; }
  const last = parts.at(-1);
  if (typeof cur?.[last] === 'string') cur[last] = text;
}

// Возвращает копию курса с подставленным переводом. Непереведённое остаётся по-русски.
export function translateCourse(data, map) {
  if (!map || !Object.keys(map).length) return data;
  const copy = JSON.parse(JSON.stringify(data));
  const lessons = new Map(copy.modules.flatMap((m) => m.lessons.map((l) => [l.id, l])));
  const mods = new Map(copy.modules.map((m) => [m.id, m]));
  for (const [key, text] of Object.entries(map)) {
    const i = key.indexOf(':'), head = key.slice(0, i), rest = key.slice(i + 1);
    if (head === 'mod' || head === 'level') {
      const j = rest.indexOf(':'), id = rest.slice(0, j), path = rest.slice(j + 1);
      const target = head === 'mod' ? mods.get(id) : (copy.levels || []).find((lv, n) => String(lv.n ?? n) === id);
      if (target) setPath(target, path, text);
    } else if (lessons.has(head)) setPath(lessons.get(head), rest, text);
  }
  return copy;
}

export const currentLang = () => localStorage.getItem('ms:lang') || 'ru';
export function setLang(code) { if (!code || code === 'ru') localStorage.removeItem('ms:lang'); else localStorage.setItem('ms:lang', code); }

// Перевод для выбранного языка: из сети, при неудаче — сохранённая копия.
export async function loadTranslations(lang = currentLang()) {
  if (lang === 'ru') return null;
  const cacheKey = 'ms:tr:' + lang;
  try {
    const map = {};
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from('translations').select('key,text').eq('lang', lang).range(from, from + 999);
      if (error) throw error;
      for (const r of data) map[r.key] = r.text;
      if (data.length < 1000) break;
    }
    localStorage.setItem(cacheKey, JSON.stringify(map));
    return map;
  } catch (_) { return JSON.parse(localStorage.getItem(cacheKey) || 'null'); }
}
