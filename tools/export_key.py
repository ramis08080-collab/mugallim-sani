"""Ключ ответов и сведения об уроках для серверной проверки тестов.
Запускать после сборки курса; полученный SQL применить в базе (таблицы answer_key, lesson_meta)."""
import json, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
c = json.load(open(root / 'content' / 'course.json'))
q = lambda v: 'null' if v is None else "'" + str(v).replace("'", "''") + "'"
keys, metas = {}, []
for m in c['modules']:
    lv = m.get('level', 1)
    for l in m['lessons']:
        kind = 'exam' if l.get('exam') else l['kind']
        min_q = {'exam': 36, 'entry': 26, 'review': 6, 'intro': 6}.get(kind, 4)
        metas.append((l['id'], kind, lv, m['id'], l.get('pass', 85), min_q, len(metas)))
        for x in l.get('letters', []):
            keys[x['audio']] = (x['audio'], 'letter', x['label'], None, None, None, l['id'], lv)
        for it in l.get('items', []):
            keys[it['id']] = (it['id'], it.get('kind', 'syllable'), it.get('group'), it.get('rule'), it.get('sadr'), it.get('ajuz'), l['id'], lv)
out = ['insert into public.lesson_meta(lesson_id, kind, level, module_id, pass, min_q, ord) values\n' +
       ',\n'.join('(' + ', '.join(q(v) if isinstance(v, str) else str(v) for v in r) + ')' for r in metas) +
       '\non conflict (lesson_id) do update set kind = excluded.kind, level = excluded.level, module_id = excluded.module_id, pass = excluded.pass, min_q = excluded.min_q, ord = excluded.ord;']
rows = list(keys.values())
for i in range(0, len(rows), 400):
    out.append('insert into public.answer_key(element_id, kind, grp, rule, sadr, ajuz, lesson_id, level) values\n' +
               ',\n'.join('(' + ', '.join(str(v) if isinstance(v, int) else q(v) for v in r) + ')' for r in rows[i:i + 400]) +
               '\non conflict (element_id) do update set kind = excluded.kind, grp = excluded.grp, rule = excluded.rule, sadr = excluded.sadr, ajuz = excluded.ajuz, lesson_id = excluded.lesson_id, level = excluded.level;')
(root / 'supabase' / 'seed_answer_key.sql').write_text('\n\n'.join(out) + '\n')
print(len(metas), 'уроков,', len(rows), 'элементов')
