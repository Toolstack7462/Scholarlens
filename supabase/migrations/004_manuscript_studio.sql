-- ScholarLens v4: Thesis -> Journal Manuscript Studio
-- Run AFTER 003_research_suite.sql. Idempotent.

create table if not exists public.manuscripts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  thesis_document_id uuid references public.documents(id) on delete set null,
  title text,
  journal_name text,
  guidelines_source text,          -- raw guideline text (pasted or fetched), capped by API
  journal_requirements jsonb,      -- extracted requirement structure
  thesis_structure jsonb,          -- detected thesis sections
  outline jsonb,                   -- manuscript plan (sections, title options, keywords)
  compliance jsonb,                -- last compliance check result
  status text not null default 'draft' check (status in ('draft','exported')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists manuscripts_project_idx on public.manuscripts (project_id);

create table if not exists public.manuscript_sections (
  id uuid primary key default gen_random_uuid(),
  manuscript_id uuid not null references public.manuscripts(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  key text not null,
  title text not null,
  position int not null default 0,
  content text not null default '',
  evidence jsonb,                  -- { claims: [...], sources: [...] }
  updated_at timestamptz not null default now(),
  unique (manuscript_id, key)
);

create index if not exists manuscript_sections_ms_idx on public.manuscript_sections (manuscript_id, position);

-- ---------------------------------------------------------------- RLS
alter table public.manuscripts         enable row level security;
alter table public.manuscript_sections enable row level security;

drop policy if exists "manuscripts select" on public.manuscripts;
create policy "manuscripts select" on public.manuscripts for select
  using (public.has_project_access(project_id));

drop policy if exists "manuscripts insert" on public.manuscripts;
create policy "manuscripts insert" on public.manuscripts for insert
  with check (user_id = auth.uid() and public.has_project_access(project_id));

drop policy if exists "manuscripts update" on public.manuscripts;
create policy "manuscripts update" on public.manuscripts for update
  using (public.has_project_access(project_id))
  with check (public.has_project_access(project_id));

drop policy if exists "manuscripts delete" on public.manuscripts;
create policy "manuscripts delete" on public.manuscripts for delete
  using (user_id = auth.uid() or public.can_manage_project(project_id));

drop policy if exists "ms sections select" on public.manuscript_sections;
create policy "ms sections select" on public.manuscript_sections for select
  using (public.has_project_access(project_id));

drop policy if exists "ms sections insert" on public.manuscript_sections;
create policy "ms sections insert" on public.manuscript_sections for insert
  with check (user_id = auth.uid() and public.has_project_access(project_id));

drop policy if exists "ms sections update" on public.manuscript_sections;
create policy "ms sections update" on public.manuscript_sections for update
  using (public.has_project_access(project_id))
  with check (public.has_project_access(project_id));

drop policy if exists "ms sections delete" on public.manuscript_sections;
create policy "ms sections delete" on public.manuscript_sections for delete
  using (user_id = auth.uid() or public.can_manage_project(project_id));
