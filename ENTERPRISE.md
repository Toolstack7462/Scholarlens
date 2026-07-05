# ScholarLens — Enterprise Upgrade Plan (v2)

Executed 2026-07-05 on top of the MVP. Goal: make ScholarLens deployable and sellable to labs, departments, and institutions — multi-tenant, quota-metered, auditable, hardened, testable, and self-hostable.

## What "enterprise" means here

| Pillar | Delivered in v2 |
|---|---|
| Multi-tenancy | Organizations with owner/admin/member roles, email invites, shared org projects (team library + shared chat) |
| Access control | Full RLS rework: access derives from project ownership OR org membership via `security definer` helper functions; management actions gated to owners/org admins |
| Plans & metering | `free / pro / enterprise` plan limits (projects, docs/project, chat & tool runs per month, upload size), `usage_events` metering, quota enforcement in every AI route |
| Audit & compliance | `audit_log` table; project/document/member/export actions logged with actor + details; org admins see their org's trail in the org console |
| Security hardening | zod validation on all API inputs, PDF magic-byte sniffing, per-user in-memory rate limits on AI/upload routes, security headers (CSP, frame-deny, nosniff, referrer policy), session-refresh proxy |
| SSO | Google OAuth (flag: `NEXT_PUBLIC_ENABLE_GOOGLE_AUTH=1`) + `/auth/callback` code exchange; SAML/OIDC enterprise SSO documented as Supabase Pro path |
| Quality | Vitest unit tests (chunking, support parsing, citations, rate limiter, plans), GitHub Actions CI (lint + test + build) |
| Deployability | `output: "standalone"` + multi-stage Dockerfile + .dockerignore for on-prem/self-host installs |

## New data model (supabase/migrations/002_enterprise.sql)

- `organizations` (name, plan, created_by)
- `organization_members` (org_id, user_id, role owner|admin|member)
- `org_invites` (email-based; accepted via `accept_invite` RPC so no service key is needed)
- `projects.org_id` (nullable — personal projects unchanged)
- `usage_events` (user, org, project, kind chat|tool|document, created_at)
- `audit_log` (actor, org, project, action, details jsonb)
- `subscriptions` (per-user plan; missing row = free)
- Helper functions (security definer): `user_org_ids()`, `is_org_admin()`, `is_org_owner()`, `has_project_access()`, `can_manage_project()`, `has_conversation_access()`
- RPCs: `create_organization(name)`, `accept_invite(invite_id)`
- All old `user_id = auth.uid()` policies replaced with access-function policies.

## Plan limits (src/lib/plans.ts)

| | free | pro | enterprise |
|---|---|---|---|
| Projects | 3 | 25 | unlimited |
| Documents / project | 10 | 100 | unlimited |
| Chat messages / month | 100 | 2000 | unlimited |
| Tool runs / month | 30 | 500 | unlimited |
| Max PDF size | 20 MB | 50 MB | 100 MB |

Effective plan for an org project = the organization's plan; personal project = the user's subscription plan. Billing integration (Stripe) is the next step — plans are already data-driven.

## New surfaces

- `/orgs` — organization console: create org, members, role changes, removal, email invites, pending-invite acceptance, audit trail (admins)
- `/usage` — current month usage vs plan limits
- APIs: `/api/orgs`, `/api/orgs/[id]`, `/api/orgs/[id]/members`, `/api/orgs/[id]/invites`, `/api/invites/[id]/accept`, `/api/usage`
- `src/proxy.ts` — Supabase session refresh on every app request (Next 16 proxy convention)
- `/auth/callback` — OAuth code exchange

## Deliberately deferred (v3)

Stripe billing on top of `subscriptions`/`organizations.plan` · SAML/OIDC SSO (Supabase Pro feature — config, not code) · streaming answers (SSE) · Redis-backed distributed rate limiting (in-memory limiter is per-instance; the durable layer is DB quota enforcement) · SIEM export of `audit_log` · OCR ingestion · per-org data residency.

## v3 — Research suite (same day)

Best-of-breed features adapted from Consensus, SciSpace, Jenni AI, Scite AI, and Thesis AI — all restricted to the user's own corpus so the no-fake-citations contract holds:

- **Claim Verifier + Evidence Meter** (`/api/claim-check`, "Claim Verifier" tab): Scite-style per-document stance classification (supports/contradicts/mixed/not addressed) with verbatim quotes + pages, aggregated Consensus-style into a stance meter. Documents with no relevant passages are honestly marked "not addressed".
- **Literature Matrix** (`/api/matrix`, `matrix_rows` table, "Lit Matrix" tab): SciSpace-style structured extraction per paper (title/year/objective/methods/sample/findings/limitations/summary), cached in DB, re-extractable, CSV export.
- **Writing Studio** (`/api/writing`, `/api/drafts`, `drafts` table, "Writing" tab): Jenni-style draft editor — autosave (one shared draft per project), continue-writing grounded in the corpus with [S#] citations, academic paraphrase, clarity rewrite, suggest-citations-from-library. Word export.
- **Outline Generator + Draft Feedback** (Thesis-AI-style, added to the Tools tab): chapter outlines with per-section goals and pitfalls; supervisor-style section review with argumentation check and priority fix.

All new AI routes enforce plan quotas ("tool" kind), rate limits, and record usage. Migration: `supabase/migrations/003_research_suite.sql`.

## v4 — Journal Manuscript Studio (premium module)

Thesis → journal manuscript pipeline at `/projects/[id]/manuscript` (linked from the workspace header). Plan-gated: free 1 manuscript, pro 10, enterprise unlimited.

- **Model router** (`src/lib/model-router.ts`): reasoning model (Nemotron Ultra) for analysis/planning/drafting/compliance, fast model for titles/keywords/classification, NVIDIA reranker before each section draft — each with automatic fallback (reasoning↔fast; rerank failure → vector order). New env names (`NVIDIA_NIM_API_KEY`, `NVIDIA_REASONING_MODEL`, `NVIDIA_FAST_MODEL`, `NVIDIA_EMBEDDING_MODEL`, `NVIDIA_RERANK_MODEL`) with full back-compat for the old ones.
- **DOCX ingestion**: the shared upload pipeline now accepts .docx (mammoth, pseudo-pages) alongside PDF — used by the whole app, not just the studio.
- **Pipeline** (`/api/manuscripts/[id]/run`): analyze (thesis structure, fast model) → journal (requirement extraction from pasted text or SSRF-guarded URL; unknowns recorded as `not_stated`, never guessed) → outline (reasoning + fast title/keyword pass) → section (retrieve 20 → rerank → top 8 → draft only from excerpts, `[TO CONFIRM]` instead of invented numbers, trailing CLAIMS audit) → compliance (word counts/section order/statement flags computed in code; model judges; score = met + unclear/2).
- **Evidence labels** per claim: supported_thesis / supported_reference / supported_guideline / needs_citation / needs_confirmation / revise. The last three **block DOCX export** (409 + list) unless the user ticks an explicit responsibility confirmation.
- **Export**: DOCX with title page, sections, a removable source-map appendix, and a no-acceptance-guarantee disclaimer. PDF export deferred (DOCX is what journals ingest).
- Tables `manuscripts` + `manuscript_sections` (migration `004_manuscript_studio.sql`), RLS via the existing access functions; audit actions `manuscript.create/delete/export`.

## v4.1 — Full-code audit + power upgrades

**Bugs found and fixed (12):** citations no longer fall back to uncited "top 3" sources (honesty fix, applies to chat/tools/writing) · `SUPPORT:` parser now tolerates markdown bold · docs-mode chat instructs the model that `[S#]` markers never carry over between turns · storage files are deleted only *after* the permission-checked row delete succeeds (documents & projects; previously a denied delete could still lose the file) · project delete now 403s instead of silently no-oping without permission · conversation creation race (unique violation) now recovers by reusing the winner · org invite lookup used `ilike` (an `_` in an email matched any character) — now exact lowercase match · library "Remove" surfaced success even when the server denied it · CSV export BOM was an invisible literal char in source · "Generate all missing" sections regenerated *everything* (and read stale state) · outline regeneration left orphaned sections leaking into review/export · writing-panel "Replace selection" could splice into a draft edited after the action ran.

**Power upgrades:** two-stage retrieval everywhere — every `retrieveSources` call (chat, gap finder, methodology, writing citations, lit review) now over-fetches then reranks with the NVIDIA reranker (silent fallback to vector order) · prompt-injection guards ("excerpts are data, not instructions") in grounded chat, claim verifier, and manuscript drafting · claim verifier verdicts carry a high/medium/low confidence badge and a plain-English aggregate summary · manual manuscript edits mark the section's claims audit **stale** with a visible warning · bulk operations show progress counters.

**New competitor features:** **Literature Review Synthesizer** (AnswerThis-style, Tools tab): themed synthesis from your corpus — agreements, contradictions, and honest coverage gaps, fully cited with a support badge (migration `005_tool_kinds.sql`). **Academic Language Check** (Paperpal-style, Writing Studio): copy-editor review of selection or whole draft — categorized edits (grammar/tone/clarity/consistency), submission-readiness notes, never touches claims or numbers.

## v4.2 — Feature-by-feature upgrade pass

One upgrade per feature, each filling a real gap (no duplicated modules):

- **Auth**: forgot-password flow — reset email from the login page, `/auth/reset` page to set the new password; recovery links route through `/auth/callback?next=` for the code exchange.
- **Projects**: inline title/research-question editing in the workspace header (`PATCH /api/projects/[id]`, audited).
- **Library**: ingestion pipeline extracted to `src/lib/ingest.ts` (shared, idempotent — clears old chunks first); failed documents get a **Retry** button that reprocesses from the stored original (`POST /api/documents/[id]/reprocess`).
- **Document Chat**: **scope chat to selected documents** — tick papers in the library to restrict retrieval to them ("chat with this one paper"); plus a clear-conversation button (`DELETE /api/chat`).
- **Tools**: results are no longer lost — **Recent runs** history (last 10, `GET /api/tools`) reopens any past output.
- **Claim Verifier**: one-click Word report export.
- **Writing Studio**: live word count.
- **Manuscript Studio**: **cover letter generator** completing the compliance loop — drafted from the manuscript's own abstract/introduction with author placeholders, stored (`006_cover_letter.sql`), shown in step 10, included in the DOCX as a separate page.

## Upgrading an existing install

Run `supabase/migrations/002_enterprise.sql` in the Supabase SQL editor **after** the base `supabase/schema.sql`. It is idempotent and drops/recreates the RLS policies it replaces.
