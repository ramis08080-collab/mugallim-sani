-- Сравнение синтезаторов речи. Приложение эти таблицы не использует; голос по умолчанию не меняется.
create table public.tts_samples (
  id bigint generated always as identity primary key,
  set_version text not null,
  engine text not null,          -- код варианта из тестового набора, например google-charon
  fragment_id text not null,
  text text not null,
  params jsonb not null,         -- провайдер, голос, модель, скорость: чтобы повторить генерацию
  path text not null,
  bytes int,
  created_at timestamptz not null default now(),
  unique (set_version, engine, fragment_id)
);
create table public.tts_reviews (
  id bigint generated always as identity primary key,
  set_version text not null,
  engine text not null,
  fragment_id text not null,
  reviewer_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  verdict text not null check (verdict in ('ok','minor','wrong')),
  makhraj_issue boolean not null default false,
  comment text,
  updated_at timestamptz not null default now(),
  unique (set_version, engine, fragment_id, reviewer_id)
);
alter table public.tts_samples enable row level security;
alter table public.tts_reviews enable row level security;
create policy "tts samples read" on public.tts_samples for select to anon, authenticated using (true);
create policy "tts reviews staff read" on public.tts_reviews for select to authenticated using (private.is_staff());
create policy "tts reviews own write" on public.tts_reviews for insert to authenticated with check (reviewer_id = (select auth.uid()) and private.is_staff());
create policy "tts reviews own update" on public.tts_reviews for update to authenticated using (reviewer_id = (select auth.uid())) with check (reviewer_id = (select auth.uid()));
