-- ScholarLens v3: research suite (claim verifier, literature matrix, writing studio)
-- Run AFTER 002_enterprise.sql. Idempotent.

-- Literature matrix: one cached structured row per document.
create table if not exists public.matrix_rows (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null unique references public.documents(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create index if not exists matrix_rows_project_idx on public.matrix_rows (project_id);

-- Writing studio: one draft per project (shared with the team on org projects).
create table if not exists public.drafts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null unique references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text,
  content text not null default '',
  updated_at timestamptz not null default now()
);

-- New tool kinds.
alter table public.tool_runs drop constraint if exists tool_runs_tool_check;
alter table public.tool_runs add constraint tool_runs_tool_check
  check (tool in ('gap_finder','abstract_improver','methodology','outline','feedback','claim_check'));

-- ---------------------------------------------------------------- RLS
alter table public.matrix_rows enable row level security;
alter table public.drafts      enable row level security;

drop policy if exists "matrix select" on public.matrix_rows;
create policy "matrix select" on public.matrix_rows for select
  using (public.has_project_access(project_id));

drop policy if exists "matrix insert" on public.matrix_rows;
create policy "matrix insert" on public.matrix_rows for insert
  with check (user_id = auth.uid() and public.has_project_access(project_id));

drop policy if exists "matrix update" on public.matrix_rows;
create policy "matrix update" on public.matrix_rows for update
  using (public.has_project_access(project_id))
  with check (public.has_project_access(project_id));

drop policy if exists "matrix delete" on public.matrix_rows;
create policy "matrix delete" on public.matrix_rows for delete
  using (user_id = auth.uid() or public.can_manage_project(project_id));

drop policy if exists "drafts select" on public.drafts;
create policy "drafts select" on public.drafts for select
  using (public.has_project_access(project_id));

drop policy if exists "drafts insert" on public.drafts;
create policy "drafts insert" on public.drafts for insert
  with check (user_id = auth.uid() and public.has_project_access(project_id));

drop policy if exists "drafts update" on public.drafts;
create policy "drafts update" on public.drafts for update
  using (public.has_project_access(project_id))
  with check (public.has_project_access(project_id));
