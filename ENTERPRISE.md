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

## Upgrading an existing install

Run `supabase/migrations/002_enterprise.sql` in the Supabase SQL editor **after** the base `supabase/schema.sql`. It is idempotent and drops/recreates the RLS policies it replaces.
