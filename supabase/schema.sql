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
