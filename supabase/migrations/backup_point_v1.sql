-- Точка восстановления v1.0 (30.11.2026): копии таблиц в закрытой схеме backup (через API сайта недоступна).
-- Уже применена в базе. Файл хранится для истории.
create schema if not exists backup;
revoke all on schema backup from public, anon, authenticated;
create table backup.v1_profiles as select * from public.profiles;
create table backup.v1_groups as select * from public.groups;
create table backup.v1_group_members as select * from public.group_members;
create table backup.v1_reference_audio as select * from public.reference_audio;
create table backup.v1_synth_audio as select * from public.synth_audio;
create table backup.v1_submissions as select * from public.submissions;
create table backup.v1_lesson_progress as select * from public.lesson_progress;
create table backup.v1_mastery as select * from public.mastery;

-- Как вернуть, например, таблицу synth_audio к состоянию v1.0:
--   truncate public.synth_audio;
--   insert into public.synth_audio select * from backup.v1_synth_audio;
