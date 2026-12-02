-- Применено 02.12.2026 (миграция daily_norm_srs_languages)
alter table public.mastery add column if not exists interval_days integer;
alter table public.mastery add column if not exists first_seen timestamptz;
alter table public.mastery add column if not exists lapses integer not null default 0;
alter table public.profiles add column if not exists norm text;
alter table public.profiles add column if not exists lang text not null default 'ru';
alter table public.groups add column if not exists board_enabled boolean not null default false;

create table if not exists public.daily_log (
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  day date not null, norm text, fresh_count integer not null default 0, review_count integer not null default 0,
  steps jsonb not null default '{}'::jsonb, done boolean not null default false, completed_at timestamptz,
  updated_at timestamptz not null default now(), primary key (user_id, day));
alter table public.daily_log enable row level security;
create policy "daily own" on public.daily_log for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "daily teacher read" on public.daily_log for select to authenticated using (private.teaches(user_id));

create table if not exists public.languages (code text primary key, name text not null, enabled boolean not null default false, sort integer not null default 0);
alter table public.languages enable row level security;
create policy "languages read" on public.languages for select to authenticated using (true);
create policy "languages staff write" on public.languages for all to authenticated using (private.is_staff()) with check (private.is_staff());

-- key: lesson:<id>:title, element:<id>:label, bayt:<n>:tr и т. п.; ученики видят только status = 'checked'
create table if not exists public.translations (
  lang text not null references public.languages(code) on delete cascade, key text not null, text text not null,
  status text not null default 'draft' check (status in ('draft','checked')), updated_at timestamptz not null default now(), primary key (lang, key));
alter table public.translations enable row level security;
create policy "translations read" on public.translations for select to authenticated using (status = 'checked' or private.is_staff());
create policy "translations staff write" on public.translations for all to authenticated using (private.is_staff()) with check (private.is_staff());
insert into public.languages (code, name, enabled, sort) values ('uz', 'Oʻzbekcha', false, 1), ('tt', 'Татарча', false, 2), ('tg', 'Тоҷикӣ', false, 3) on conflict (code) do nothing;
