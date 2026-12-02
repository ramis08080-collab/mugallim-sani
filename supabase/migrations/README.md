# Изменения базы

- `20261202_daily_norm_srs_languages.sql` — дневная норма, интервальное повторение, основа для языков.
- `server_side_tests_xp_board` (версия 20261202041609) и `import_course_key` (версия 20261202041651) применены прямо в проекте Supabase.
  Их полный текст хранится в самой базе: `select name, array_to_string(statements, E'\n') from supabase_migrations.schema_migrations`.

После каждой публикации, в которой менялся `content/course.json`, нужно обновить ключ ответов на сервере:

    select private.import_course('https://ramis08080-collab.github.io/mugallim-sani/content/course.json');
