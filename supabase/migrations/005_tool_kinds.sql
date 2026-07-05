-- ScholarLens v4.1: add the AnswerThis-style literature review tool kind.
-- Run AFTER 004_manuscript_studio.sql. Idempotent.

alter table public.tool_runs drop constraint if exists tool_runs_tool_check;
alter table public.tool_runs add constraint tool_runs_tool_check
  check (tool in (
    'gap_finder','abstract_improver','methodology',
    'outline','feedback','claim_check','lit_review'
  ));
