# ScholarLens — Product Plan

## 1. Product name and core idea
**ScholarLens** — an evidence-locked literature review workspace. Researchers create a project, upload the PDFs they are actually citing, and every AI answer is grounded in those PDFs with page-level citations. When the library does not support a claim, the tool says so explicitly instead of inventing a source.

**Why this idea won:** "Chat with PDF" alone is commoditized (ChatPDF, SciSpace). Pure writing assistants are commoditized (ChatGPT). The unmet need — validated by how researchers actually complain about AI — is **trust**: hallucinated citations and unsupported claims make AI output unusable in a thesis. A tool whose core contract is "nothing is asserted without a source from *your* corpus, and missing support is flagged" is differentiated, feasible on free NVIDIA APIs, and naturally upsells (more projects, more pages, bigger corpora).

## 2. Target users
Postgraduate students (thesis/dissertation), review-article authors, early-career researchers, supervisors screening literature, research assistants.

## 3. Main problem solved
Turning a folder of PDFs into a trustworthy working memory: grounded Q&A, research-gap discovery, methodology guidance, and abstract polishing — without fabricated citations.

## 4. Key features — Version 1 (this MVP)
- Email/password login (Supabase Auth)
- Project dashboard (one project = one research topic)
- PDF upload → text extraction → chunking → embeddings (NVIDIA) → pgvector
- **Document Chat**: answers only from uploaded PDFs, cited as [S1]/[S2] with filename + page; every answer carries a support badge (Supported / Partial / No source support)
- **General Chat**: honest research assistant that refuses to fabricate references
- **Research Gap Finder**: gaps grounded in the corpus, each labelled *evidence* vs *inference*
- **Abstract Improver**: structural + language critique and rewrite
- **Methodology Advisor**: suggestions, labelling what comes from the corpus vs general knowledge
- **Citation warning system**: SUPPORT flag parsed from every grounded answer
- Export any answer to Word (.docx)

## 5. Advanced features (later)
Semantic Scholar / Crossref metadata + DOI verification, BibTeX/Zotero import-export, literature matrix (paper × theme grid), multi-user projects, OCR for scanned PDFs, draft-chapter review, PDF export, streaming answers, per-paragraph "find me a source" search, plagiarism-adjacent similarity warnings.

## 6. Technology stack (decided)
- **Frontend + Backend:** Next.js 16 (App Router, API route handlers, Node runtime) — one deployable
- **DB / Auth / Storage / Vectors:** Supabase (Postgres + pgvector + Auth + Storage) — one free service instead of three
- **AI:** NVIDIA `integrate.api.nvidia.com` (OpenAI-compatible): `nvidia/llama-3.1-nemotron-ultra-253b-v1` for chat, `nvidia/nv-embedqa-e5-v5` (1024-dim) for embeddings — one API key for both
- **PDF extraction:** `unpdf` (serverless-safe, per-page text)
- **Export:** `docx`
- FastAPI/ChromaDB/FAISS were rejected: a second service and a second vector store add ops cost with zero MVP benefit over pgvector.

## 7. Frontend structure
`/login` → `/dashboard` (project grid) → `/projects/[id]` workspace: left sidebar = Library (upload + document status), main pane tabs = Document Chat / General Chat / Tools. Clean academic style: paper-white background, ink text, serif headings, no animations.

## 8. Backend structure (Next.js route handlers, all auth-checked)
- `POST /api/projects`, `DELETE /api/projects/[id]`
- `POST /api/documents` (upload→extract→chunk→embed→store), `DELETE /api/documents/[id]`
- `POST /api/chat` (docs mode = RAG, general mode = plain, both persisted)
- `POST /api/tools` (gap_finder | abstract_improver | methodology)
- `POST /api/export` (docx download)

## 9. Database structure
`projects`, `documents` (status machine: processing→ready|error), `chunks` (content + page range + vector(1024)), `conversations` (unique per project×mode), `messages` (citations jsonb + support level), `tool_runs`. All tables RLS: `user_id = auth.uid()`. Full SQL in `supabase/schema.sql`.

## 10. API integration plan (NVIDIA)
OpenAI-compatible REST via plain `fetch` (`src/lib/nvidia.ts`). Chat: `detailed thinking off` system directive, temperature 0.2–0.3 for grounded answers, `<think>` blocks stripped defensively. Embeddings: batched (32/call), `input_type: passage` for chunks, `query` for questions, `truncate: END`. Key only ever used server-side. Rate-limit resilience: batching + small corpora per call; upgradeable to paid NIM later without code change (env-driven base URL + model names).

## 11. RAG plan
Per-page extraction → sentence-aware chunks (~1200 chars, page-accurate) → 1024-dim embeddings → pgvector HNSW cosine index → `match_chunks(project_id, embedding, k)` RPC (security invoker, RLS applies) → top-8 excerpts injected as `[S1]..[S8]` blocks → model constrained to cite only those markers → server maps used markers back to filename+page and returns them as structured citations.

## 12. User flow
Sign up → create project (title + research question) → upload PDFs → watch them turn "ready" → ask questions in Document Chat (citations + support badge) → run Gap Finder / Abstract Improver / Methodology Advisor → export answers to Word.

## 13. Dashboard layout
Dashboard: header (brand, email, sign out), project cards (title, question, doc count, date), new-project form. Workspace: 3-zone layout (header / library sidebar / tabbed main pane).

## 14. File upload process
Client posts multipart PDF (≤20 MB) → server validates type/size → `documents` row (`processing`) → original stored in private `papers` bucket under `{user}/{project}/{doc}.pdf` → extract per-page text → reject unreadable/scanned PDFs with a clear error status → chunk → embed → bulk-insert chunks → mark `ready` with page/chunk counts. Client polls list until stable.

## 15. Chatbot behavior rules (enforced in system prompts, `src/lib/prompts.ts`)
- Docs mode: use ONLY provided excerpts; every claim cites [S#]; no outside knowledge presented as sourced fact; end with machine-readable `SUPPORT:` line; if excerpts are insufficient, say exactly that.
- General mode: never output a reference/DOI as if verified; direct users to upload PDFs for cited claims.
- Accuracy over length everywhere; temperature kept low.

## 16. Citation and source verification method
Citations exist only as [S#] markers resolvable to retrieved chunks — the model cannot mint a citation that doesn't map to stored text with a page number. Server parses the `SUPPORT: full|partial|none` line into a visible badge; "none/partial" renders an explicit warning. V2: DOI cross-check against Crossref.

## 17. Monetization model
Free: 2 projects, 10 PDFs, 50 questions/mo. Pro (~$8–12/mo): unlimited projects, large corpora, exports, methodology/gap tools unmetered. Later: lab/department seats, university licensing. Costs stay near zero at MVP stage (free NVIDIA tier + Supabase free tier).

## 18. Security and privacy plan
RLS on every table and on Storage paths; private bucket; API key server-side only; per-route auth checks; user-scoped vector search (invoker RPC); file type/size validation; no third party sees documents except the NVIDIA inference call (disclosed in ToS); delete cascades wipe chunks + files.

## 19. Development roadmap
- **Week 1 (this MVP):** auth, projects, ingestion pipeline, grounded chat, tools, export
- **Week 2:** streaming, background ingestion queue, PDF export, DOI verification
- **Week 3:** literature matrix, BibTeX import, usage metering + Stripe
- **Week 4:** polish, deploy (Vercel + Supabase), beta with 10 real postgrads

## 20. First coding steps (done in this repo, in order)
scaffold → schema.sql → NVIDIA client → PDF/chunk/RAG libs → auth pages → dashboard → upload route → chat route → tools route → export route → workspace UI.
