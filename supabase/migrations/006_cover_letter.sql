-- ScholarLens v4.2: cover letter storage for the Manuscript Studio.
-- Run AFTER 005_tool_kinds.sql. Idempotent.

alter table public.manuscripts add column if not exists cover_letter text;
