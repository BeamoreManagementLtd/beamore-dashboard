-- Weekly clerk reviews (Ronan, 1 Dec 2026): instead of emailing clerks about each report, Andy K goes through each
-- clerk's week with them on a call. One row per clerk per week (Monday): the written summary of what's costing them
-- marks (kept so it isn't written again every time the page opens), and whether they've been called, by whom, and notes.
create table if not exists clerk_reviews (
  clerk_id uuid not null references clerks(id) on delete cascade,
  week_start date not null,
  summary jsonb,
  summary_at timestamptz,
  summary_reports text[] not null default '{}',
  called_at timestamptz,
  called_by uuid references profiles(id) on delete set null,
  notes text,
  updated_at timestamptz not null default now(),
  primary key (clerk_id, week_start)
);
create index if not exists clerk_reviews_week on clerk_reviews (week_start);
alter table clerk_reviews enable row level security;
create policy clerk_reviews_staff on clerk_reviews for all using (public.is_staff()) with check (public.is_staff());
