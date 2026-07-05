-- ============================================================================
-- FILE: supabase\schema.sql
-- ============================================================================
-- ScholarLens database schema
-- Run this whole file once in the Supabase SQL editor (Database > SQL Editor).

create extension if not exists vector with schema extensions;

-- ---------------------------------------------------------------- projects
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  research_question text,
  created_at timestamptz not null default now()
);

-- --------------------------------------------------------------- documents
create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  filename text not null,
  storage_path text,
  status text not null default 'processing' check (status in ('processing','ready','error')),
  error_message text,
  page_count int,
  chunk_count int,
  created_at timestamptz not null default now()
);

create index if not exists documents_project_idx on public.documents (project_id);

-- ------------------------------------------------------------------ chunks
create table if not exists public.chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  chunk_index int not null,
  page_from int not null,
  page_to int not null,
  content text not null,
  embedding extensions.vector(1024) not null
);

create index if not exists chunks_project_idx on public.chunks (project_id);
create index if not exists chunks_embedding_idx
  on public.chunks using hnsw (embedding extensions.vector_cosine_ops);

-- ------------------------------------------------------------ conversations
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  mode text not null check (mode in ('docs','general')),
  created_at timestamptz not null default now(),
  unique (project_id, mode)
);

-- ---------------------------------------------------------------- messages
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  content text not null,
  citations jsonb,
  support text,
  created_at timestamptz not null default now()
);

create index if not exists messages_conversation_idx on public.messages (conversation_id, created_at);

-- --------------------------------------------------------------- tool runs
create table if not exists public.tool_runs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  tool text not null check (tool in ('gap_finder','abstract_improver','methodology')),
  input text,
  output text,
  sources jsonb,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------- row level security
alter table public.projects      enable row level security;
alter table public.documents     enable row level security;
alter table public.chunks        enable row level security;
alter table public.conversations enable row level security;
alter table public.messages      enable row level security;
alter table public.tool_runs     enable row level security;

create policy "own projects"      on public.projects      for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own documents"     on public.documents     for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own chunks"        on public.chunks        for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own conversations" on public.conversations for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own messages"      on public.messages      for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own tool_runs"     on public.tool_runs     for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ------------------------------------------------- project-scoped vector search
-- security invoker: RLS on chunks/documents applies, so users only search their own data.
create or replace function public.match_chunks(
  p_project_id uuid,
  p_query_embedding extensions.vector(1024),
  p_match_count int default 8
)
returns table (
  id uuid,
  document_id uuid,
  filename text,
  chunk_index int,
  page_from int,
  page_to int,
  content text,
  similarity double precision
)
language sql stable security invoker
set search_path = public, extensions
as $$
  select
    c.id, c.document_id, d.filename, c.chunk_index, c.page_from, c.page_to, c.content,
    1 - (c.embedding <=> p_query_embedding) as similarity
  from public.chunks c
  join public.documents d on d.id = c.document_id
  where c.project_id = p_project_id
  order by c.embedding <=> p_query_embedding
  limit p_match_count;
$$;

-- ------------------------------------------------------------------ storage
insert into storage.buckets (id, name, public)
values ('papers', 'papers', false)
on conflict (id) do nothing;

create policy "papers select own" on storage.objects for select to authenticated
  using (bucket_id = 'papers' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "papers insert own" on storage.objects for insert to authenticated
  with check (bucket_id = 'papers' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "papers delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'papers' and (storage.foldername(name))[1] = auth.uid()::text);


-- ============================================================================
-- FILE: supabase\migrations\002_enterprise.sql
-- ============================================================================
-- ScholarLens enterprise migration (v2)
-- Run AFTER the base supabase/schema.sql. Idempotent.
-- Adds: organizations, roles, invites, shared projects, usage metering,
-- audit log, subscriptions, and a full RLS rework for team access.

-- ============================================================ organizations
create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  plan text not null default 'free' check (plan in ('free','pro','enterprise')),
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.organization_members (
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner','admin','member')),
  email text,
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);

create index if not exists org_members_user_idx on public.organization_members (user_id);

create table if not exists public.org_invites (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  email text not null,
  role text not null default 'member' check (role in ('admin','member')),
  invited_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  unique (org_id, email)
);

alter table public.projects
  add column if not exists org_id uuid references public.organizations(id) on delete set null;

create index if not exists projects_org_idx on public.projects (org_id);

-- ============================================================ metering & audit
create table if not exists public.usage_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  org_id uuid references public.organizations(id) on delete set null,
  project_id uuid references public.projects(id) on delete set null,
  kind text not null check (kind in ('chat','tool','document')),
  created_at timestamptz not null default now()
);

create index if not exists usage_events_user_month_idx
  on public.usage_events (user_id, kind, created_at);

create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  actor_email text,
  org_id uuid references public.organizations(id) on delete cascade,
  project_id uuid,
  action text not null,
  details jsonb,
  created_at timestamptz not null default now()
);

create index if not exists audit_log_org_idx on public.audit_log (org_id, created_at desc);
create index if not exists audit_log_user_idx on public.audit_log (user_id, created_at desc);

create table if not exists public.subscriptions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  plan text not null default 'free' check (plan in ('free','pro','enterprise')),
  updated_at timestamptz not null default now()
);

-- ============================================================ helper functions
-- security definer: these bypass RLS internally so policies can call them
-- without recursion. They only ever expose booleans / the caller's own org ids.

create or replace function public.user_org_ids()
returns setof uuid
language sql stable security definer set search_path = public
as $$
  select org_id from public.organization_members where user_id = auth.uid();
$$;

create or replace function public.is_org_admin(p_org uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.organization_members
    where org_id = p_org and user_id = auth.uid() and role in ('owner','admin')
  );
$$;

create or replace function public.is_org_owner(p_org uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.organization_members
    where org_id = p_org and user_id = auth.uid() and role = 'owner'
  );
$$;

create or replace function public.has_project_access(p_project uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.projects p
    where p.id = p_project
      and (
        p.user_id = auth.uid()
        or (p.org_id is not null and exists (
          select 1 from public.organization_members m
          where m.org_id = p.org_id and m.user_id = auth.uid()
        ))
      )
  );
$$;

create or replace function public.can_manage_project(p_project uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.projects p
    where p.id = p_project
      and (
        p.user_id = auth.uid()
        or (p.org_id is not null and exists (
          select 1 from public.organization_members m
          where m.org_id = p.org_id and m.user_id = auth.uid()
            and m.role in ('owner','admin')
        ))
      )
  );
$$;

create or replace function public.has_conversation_access(p_conv uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.conversations c
    join public.projects p on p.id = c.project_id
    where c.id = p_conv
      and (
        p.user_id = auth.uid()
        or (p.org_id is not null and exists (
          select 1 from public.organization_members m
          where m.org_id = p.org_id and m.user_id = auth.uid()
        ))
      )
  );
$$;

-- ============================================================ RPCs
-- Org creation and invite acceptance run as definer so no direct-insert
-- policies are needed on organizations / organization_members.

create or replace function public.create_organization(p_name text)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_org uuid;
  v_name text := trim(coalesce(p_name, ''));
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if length(v_name) < 2 or length(v_name) > 120 then
    raise exception 'Organization name must be 2-120 characters';
  end if;

  insert into public.organizations (name, created_by)
  values (v_name, auth.uid())
  returning id into v_org;

  insert into public.organization_members (org_id, user_id, role, email)
  values (v_org, auth.uid(), 'owner', auth.jwt() ->> 'email');

  return v_org;
end;
$$;

create or replace function public.accept_invite(p_invite uuid)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_invite record;
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_invite
  from public.org_invites
  where id = p_invite and accepted_at is null and lower(email) = v_email;

  if not found then
    raise exception 'Invite not found or not addressed to this account';
  end if;

  insert into public.organization_members (org_id, user_id, role, email)
  values (v_invite.org_id, auth.uid(), v_invite.role, v_email)
  on conflict (org_id, user_id) do nothing;

  update public.org_invites set accepted_at = now() where id = p_invite;

  return v_invite.org_id;
end;
$$;

-- ============================================================ RLS
alter table public.organizations        enable row level security;
alter table public.organization_members enable row level security;
alter table public.org_invites          enable row level security;
alter table public.usage_events         enable row level security;
alter table public.audit_log            enable row level security;
alter table public.subscriptions       enable row level security;

-- organizations: members can see; admins update; owners delete.
drop policy if exists "org select" on public.organizations;
create policy "org select" on public.organizations for select
  using (created_by = auth.uid() or id in (select public.user_org_ids()));

drop policy if exists "org update" on public.organizations;
create policy "org update" on public.organizations for update
  using (public.is_org_admin(id)) with check (public.is_org_admin(id));

drop policy if exists "org delete" on public.organizations;
create policy "org delete" on public.organizations for delete
  using (public.is_org_owner(id));

-- organization_members: visible to fellow members; admins manage
-- (but never the owner row); anyone may remove themselves (leave).
drop policy if exists "members select" on public.organization_members;
create policy "members select" on public.organization_members for select
  using (user_id = auth.uid() or org_id in (select public.user_org_ids()));

drop policy if exists "members update" on public.organization_members;
create policy "members update" on public.organization_members for update
  using (public.is_org_admin(org_id) and role <> 'owner')
  with check (role in ('admin','member'));

drop policy if exists "members delete" on public.organization_members;
create policy "members delete" on public.organization_members for delete
  using (
    (user_id = auth.uid() and role <> 'owner')
    or (public.is_org_admin(org_id) and role <> 'owner')
  );

-- org_invites: admins manage; invitee sees invites addressed to their email.
drop policy if exists "invites select" on public.org_invites;
create policy "invites select" on public.org_invites for select
  using (
    public.is_org_admin(org_id)
    or lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );

drop policy if exists "invites insert" on public.org_invites;
create policy "invites insert" on public.org_invites for insert
  with check (public.is_org_admin(org_id) and invited_by = auth.uid());

drop policy if exists "invites delete" on public.org_invites;
create policy "invites delete" on public.org_invites for delete
  using (public.is_org_admin(org_id));

-- usage_events: own rows only.
drop policy if exists "usage select" on public.usage_events;
create policy "usage select" on public.usage_events for select
  using (user_id = auth.uid());

drop policy if exists "usage insert" on public.usage_events;
create policy "usage insert" on public.usage_events for insert
  with check (user_id = auth.uid());

-- audit_log: actors see their own entries; org admins see their org's.
drop policy if exists "audit select" on public.audit_log;
create policy "audit select" on public.audit_log for select
  using (user_id = auth.uid() or (org_id is not null and public.is_org_admin(org_id)));

drop policy if exists "audit insert" on public.audit_log;
create policy "audit insert" on public.audit_log for insert
  with check (user_id = auth.uid());

-- subscriptions: read own; writes happen via billing backend (service role).
drop policy if exists "subscription select" on public.subscriptions;
create policy "subscription select" on public.subscriptions for select
  using (user_id = auth.uid());

-- ============================================================ RLS rework on core tables
-- Replace owner-only policies with team-aware access.

drop policy if exists "own projects" on public.projects;
drop policy if exists "projects select" on public.projects;
create policy "projects select" on public.projects for select
  using (user_id = auth.uid() or (org_id is not null and org_id in (select public.user_org_ids())));

drop policy if exists "projects insert" on public.projects;
create policy "projects insert" on public.projects for insert
  with check (
    user_id = auth.uid()
    and (org_id is null or org_id in (select public.user_org_ids()))
  );

drop policy if exists "projects update" on public.projects;
create policy "projects update" on public.projects for update
  using (user_id = auth.uid() or (org_id is not null and public.is_org_admin(org_id)));

drop policy if exists "projects delete" on public.projects;
create policy "projects delete" on public.projects for delete
  using (user_id = auth.uid() or (org_id is not null and public.is_org_admin(org_id)));

drop policy if exists "own documents" on public.documents;
drop policy if exists "documents select" on public.documents;
create policy "documents select" on public.documents for select
  using (public.has_project_access(project_id));

drop policy if exists "documents insert" on public.documents;
create policy "documents insert" on public.documents for insert
  with check (user_id = auth.uid() and public.has_project_access(project_id));

drop policy if exists "documents update" on public.documents;
create policy "documents update" on public.documents for update
  using (user_id = auth.uid() or public.can_manage_project(project_id));

drop policy if exists "documents delete" on public.documents;
create policy "documents delete" on public.documents for delete
  using (user_id = auth.uid() or public.can_manage_project(project_id));

drop policy if exists "own chunks" on public.chunks;
drop policy if exists "chunks select" on public.chunks;
create policy "chunks select" on public.chunks for select
  using (public.has_project_access(project_id));

drop policy if exists "chunks insert" on public.chunks;
create policy "chunks insert" on public.chunks for insert
  with check (user_id = auth.uid() and public.has_project_access(project_id));

drop policy if exists "chunks delete" on public.chunks;
create policy "chunks delete" on public.chunks for delete
  using (user_id = auth.uid() or public.can_manage_project(project_id));

drop policy if exists "own conversations" on public.conversations;
drop policy if exists "conversations select" on public.conversations;
create policy "conversations select" on public.conversations for select
  using (public.has_project_access(project_id));

drop policy if exists "conversations insert" on public.conversations;
create policy "conversations insert" on public.conversations for insert
  with check (user_id = auth.uid() and public.has_project_access(project_id));

drop policy if exists "conversations delete" on public.conversations;
create policy "conversations delete" on public.conversations for delete
  using (user_id = auth.uid() or public.can_manage_project(project_id));

drop policy if exists "own messages" on public.messages;
drop policy if exists "messages select" on public.messages;
create policy "messages select" on public.messages for select
  using (public.has_conversation_access(conversation_id));

drop policy if exists "messages insert" on public.messages;
create policy "messages insert" on public.messages for insert
  with check (user_id = auth.uid() and public.has_conversation_access(conversation_id));

drop policy if exists "own tool_runs" on public.tool_runs;
drop policy if exists "tool_runs select" on public.tool_runs;
create policy "tool_runs select" on public.tool_runs for select
  using (public.has_project_access(project_id));

drop policy if exists "tool_runs insert" on public.tool_runs;
create policy "tool_runs insert" on public.tool_runs for insert
  with check (user_id = auth.uid() and public.has_project_access(project_id));


-- ============================================================================
-- FILE: supabase\migrations\003_research_suite.sql
-- ============================================================================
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


-- ============================================================================
-- FILE: supabase\migrations\004_manuscript_studio.sql
-- ============================================================================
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


-- ============================================================================
-- FILE: supabase\migrations\005_tool_kinds.sql
-- ============================================================================
-- ScholarLens v4.1: add the AnswerThis-style literature review tool kind.
-- Run AFTER 004_manuscript_studio.sql. Idempotent.

alter table public.tool_runs drop constraint if exists tool_runs_tool_check;
alter table public.tool_runs add constraint tool_runs_tool_check
  check (tool in (
    'gap_finder','abstract_improver','methodology',
    'outline','feedback','claim_check','lit_review'
  ));


-- ============================================================================
-- FILE: supabase\migrations\006_cover_letter.sql
-- ============================================================================
-- ScholarLens v4.2: cover letter storage for the Manuscript Studio.
-- Run AFTER 005_tool_kinds.sql. Idempotent.

alter table public.manuscripts add column if not exists cover_letter text;


