# ScholarLens

Evidence-locked AI literature review workspace. Upload the PDFs you actually cite; every answer is grounded in them with page-level citations, and missing citation support is flagged instead of faked.

Built with Next.js 16, Supabase (Postgres + pgvector + Auth + Storage), and NVIDIA Nemotron Ultra via the OpenAI-compatible `integrate.api.nvidia.com` endpoint. See `PLAN.md` for the full product plan.

## Features (MVP)

- Email/password auth, per-user data isolation (RLS everywhere)
- Research projects dashboard
- PDF upload → per-page extraction → chunking → NVIDIA embeddings → pgvector
- **Document Chat** — answers only from your PDFs, cited `[S1] filename, p. 4`, with a Supported / Partial / No-source-support badge on every answer
- **General Chat** — research assistant that refuses to fabricate citations
- **Claim Verifier + Evidence Meter** (Scite/Consensus-style) — state a claim; every paper in your library is classified supports / contradicts / mixed / not addressed with verbatim quotes and page numbers, aggregated into a stance meter
- **Literature Matrix** (SciSpace-style) — auto-extracted paper × (objective, methods, sample, findings, limitations) comparison table, cached per document, CSV export
- **Writing Studio** (Jenni-style) — autosaved draft editor with continue-writing (corpus-cited), academic paraphrase, clarity rewrite, suggest-citations-from-my-library, and a Paperpal-style **Language Check** (categorized copy-edits + submission readiness)
- **Literature Review Synthesizer** (AnswerThis-style) — themed mini literature review synthesized from your corpus: agreements, contradictions, honest coverage gaps, every claim cited
- **Tools** — Research Gap Finder (corpus-grounded), Abstract Improver, Methodology Advisor, Outline Generator, and supervisor-style Draft Feedback (Thesis-AI-style)
- **Journal Manuscript Studio** (premium) — 10-step thesis→manuscript pipeline: thesis upload (PDF/DOCX), journal guideline extraction (paste or URL), thesis structure detection, outline generation, RAG-drafted sections with per-claim evidence labels, journal compliance score, and an evidence-gated DOCX export
- Export any answer or draft to Word (.docx)

## Enterprise features (v2 — see ENTERPRISE.md)

- **Organizations** — owner/admin/member roles, email invites, shared org projects (team library, shared chats)
- **Plans & metering** — free/pro/enterprise limits, monthly quotas on chat/tools, `/usage` dashboard
- **Audit log** — project/document/member/export actions, visible to org admins in the org console
- **Hardening** — zod input validation, PDF magic-byte checks, per-user rate limits, security headers (CSP etc.), session-refresh proxy
- **SSO** — optional Google OAuth (`NEXT_PUBLIC_ENABLE_GOOGLE_AUTH=1`); SAML/OIDC via Supabase Pro
- **Ops** — Vitest unit tests (`npm test`), GitHub Actions CI, Dockerfile (standalone output) for self-hosting

## Setup

1. **Supabase**: create a free project at supabase.com. Open *SQL Editor* and run, in order: all of `supabase/schema.sql`, then `supabase/migrations/002_enterprise.sql`, `003_research_suite.sql`, `004_manuscript_studio.sql`, `005_tool_kinds.sql`, and `006_cover_letter.sql`. (Optional for local dev: *Authentication → Providers → Email → disable "Confirm email"* so sign-up logs in immediately.)
2. **NVIDIA key**: create a free API key at build.nvidia.com.
3. **Env**: `copy .env.example .env.local` and fill in the three values.
4. **Run**:

```bash
npm install
npm run dev
```

Open http://localhost:3000, sign up, create a project, upload a PDF.

## Environment variables

| Name | Purpose |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon (public) key — safe for the browser, RLS enforces access |
| `NVIDIA_NIM_API_KEY` | NVIDIA API key — server-side only (`NVIDIA_API_KEY` also accepted) |
| `NVIDIA_BASE_URL` | optional, default `https://integrate.api.nvidia.com/v1` |
| `NVIDIA_REASONING_MODEL` | optional, default `nvidia/llama-3.1-nemotron-ultra-253b-v1` (`NVIDIA_CHAT_MODEL` also accepted) |
| `NVIDIA_FAST_MODEL` | optional, default `nvidia/llama-3.3-nemotron-super-49b-v1` — titles/keywords/classification |
| `NVIDIA_EMBEDDING_MODEL` | optional, default `nvidia/nv-embedqa-e5-v5` (1024-dim — schema depends on this; `NVIDIA_EMBED_MODEL` also accepted) |
| `NVIDIA_RERANK_MODEL` / `NVIDIA_RERANK_URL` | optional reranker; on failure the app falls back to vector order |

## Notes

- Scanned/image-only PDFs are rejected with a clear error (no OCR in MVP).
- Upload limit 20 MB per PDF.
- Grounding contract: the model can only cite `[S#]` markers that map to retrieved chunks stored with page numbers — it cannot mint a citation that doesn't exist in your library.
