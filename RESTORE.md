# Точка восстановления v1.0 — 30.11.2026

## Что сохранено

| Часть | Где лежит копия |
|---|---|
| Сайт и учебный материал | ветка `backup-v1.0` в GitHub (коммит 6409ec5) — её не меняем |
| Схема базы: таблицы, правила доступа, хранилища | `supabase/migrations/` (совпадает с базой, проверено по контрольным суммам) |
| Серверная функция озвучки | `supabase/functions/synth-audio/index.ts` |
| Данные базы на 30.11.2026 | схема `backup` в самой базе Supabase: таблицы `backup.v1_*` |

Данные учеников в GitHub не выкладываются: репозиторий публичный.

Аудиофайлы в хранилище (529 файлов черновой озвучки) не копировались. При потере их можно создать заново кнопкой «Сгенерировать недостающее» в кабинете преподавателя.

Секреты Azure (`AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION`) хранятся только в Supabase → Edge Functions → Secrets.

## Как вернуться

**Сайт.** Попросите Claude: «верни сайт к версии v1.0». В `main` будет сделан новый коммит с содержимым ветки `backup-v1.0`; история не стирается.
Вручную: `git checkout backup-v1.0 -- . && git commit -m "Возврат к v1.0" && git push`.

**Данные таблицы**, например записи синтеза, в Supabase → SQL Editor:

```sql
truncate public.synth_audio;
insert into public.synth_audio select * from backup.v1_synth_audio;
```

Так же для `reference_audio`, `groups`, `group_members`, `lesson_progress`, `mastery`, `submissions`.
