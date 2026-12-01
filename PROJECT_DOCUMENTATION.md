# OmniContext AI — Technical Project Documentation

**OmniContext AI** is a multi-tenant Enterprise Retrieval-Augmented Generation (RAG) and Document Intelligence platform built with **Next.js 16 (App Router)**, **TypeScript**, **PostgreSQL (`pgvector` + Row Level Security)**, **Redis Stack**, and **Google Gemini / OpenAI** models, alongside **Terraform** infrastructure definitions for AWS deployment.

> **Document Scope & Integrity Notice:** Every architecture detail, file path, symbol name, security mechanism, test output, and metric in this document was verified directly against the repository source files and live local runtime checks. No credentials, API keys, or secrets are included.

---

## 1. Project Overview and Purpose

Enterprise organizations operating across multiple business units or client workspaces face three recurring problems when adopting generative AI over internal documents:

1. **Tenant Data Isolation:** Mixing embeddings or documents from multiple organizations in a shared vector store introduces cross-tenant data leakage risks if an application developer omits a `WHERE tenant_id = ...` filter or lacks strict API authorization.
2. **Document Parsing Fidelity:** Naive text extraction over binary PDF or DOCX files corrupts retrieval quality by indexing compressed streams or XML/binary artifacts instead of clean, page-attributed text.
3. **LLM Latency & Cost:** Repeatedly embedding queries, scanning vector tables, and streaming LLM completions for recurring questions creates multi-second latency and unnecessary API spend.

**OmniContext AI** addresses these challenges by combining:
- **Authenticated tenant authorization** (`app_users`, `tenant_memberships`, HMAC-SHA256 HTTP-only sessions) layered on top of **PostgreSQL `FORCE ROW LEVEL SECURITY`** (`SET LOCAL ROLE app_user` + transaction-local `app.current_tenant_id`).
- **Validated multi-format document extraction** (`PDF`, `DOCX`, `TXT`, `MD`, `CSV`) with page-aware recursive chunking and multimodal OCR fallback for scanned PDFs.
- **Hybrid RAG retrieval** combining `pgvector` HNSW cosine similarity with PostgreSQL full-text search (`GIN` index + `ts_rank_cd`) and lexical coverage reranking.
- **KB-versioned Redis semantic caching** and **atomic Lua sliding-window rate limiting** scoped per tenant, permission role, active AI model, and knowledge-base version.

---

## 2. Complete Technology Stack

Verified from `package.json`, `workers/package.json`, `docker-compose.yml`, `Dockerfile`, and `infra/*.tf`:

| Layer | Technology / Library | Version / Spec | Purpose in Codebase |
| :--- | :--- | :--- | :--- |
| **Framework & Runtime** | Next.js (App Router, Turbopack, Standalone output) | `16.4.6` | Full-stack SSR/RSC dashboard, auth gates, and REST/streaming API routes |
| **Language & UI** | TypeScript, React, React DOM | TS `^5`, React `19.3.0` | Strict typed full-stack application (`strict: true`) |
| **Styling & Markdown** | Tailwind CSS v4, `react-markdown`, `remark-gfm`, `lucide-react`, `clsx`, `tailwind-merge` | Tailwind `^4`, `react-markdown` `^10.1.0`, `remark-gfm` `^4.0.1` | Dark glassmorphic UI, GFM table/code rendering, and interactive citation pills |
| **Authentication** | Node `crypto` (`scryptSync`, `timingSafeEqual`, HMAC-SHA256) | Built-in Node `20.x` | Password hashing, signed HTTP-only `omnicontext_session` cookies, Bearer auth |
| **AI Provider (Primary)** | Google Gemini REST API (`generativelanguage.googleapis.com`) | `gemini-3-flash-preview` (LLM) + `gemini-embedding-001` (`1536` dims) | Streaming RAG answers (`streamGenerateContent?alt=sse`), batch embeddings (`batchEmbedContents`), scanned PDF OCR |
| **AI Provider (Secondary)** | OpenAI REST API (`api.openai.com`) | `gpt-4o-mini` / `text-embedding-3-small` (`1536` dims) | Configurable alternative provider via `AI_PROVIDER=openai` |
| **Primary Database** | PostgreSQL + `pgvector`, `uuid-ossp`, `pgcrypto` | PG 16 (`pgvector/pgvector:pg16`), `pg` `^8.23.1`, pgvector `0.8.7` | Multi-tenant metadata, users/memberships, HNSW cosine vector index, GIN FTS index, strict RLS |
| **Cache & Rate Limiter** | Redis Stack (`redis/redis-stack-server:latest`) + `ioredis` | `ioredis` `^6.0.0` | Semantic vector cache, KB version tracking, atomic Lua rate limiter, query telemetry |
| **Document Parsing** | `unpdf`, `mammoth` | `unpdf` `1.4.0`, `mammoth` `^1.13.0` | Server-side PDF text extraction per page (`pdfjs`), DOCX XML extraction |
| **Cloud Storage & Queue SDKs** | `@supabase/supabase-js`, `@aws-sdk/client-s3`, `@aws-sdk/client-sqs`, `@aws-sdk/s3-request-presigner` | Supabase `^2.109.0`, AWS SDK `^3.1156.0` | Optional Supabase Storage bucket integration, S3/SQS worker compatibility, local `.storage/` persistence |
| **Containers & IaC** | Docker, Docker Compose, Terraform (`hashicorp/aws ~> 5.0`) | Node `22-alpine` (Dockerfiles), TF `>= 1.5.0` | Local PG16/Redis Stack/LocalStack emulation; AWS VPC, ALB, ECS Fargate, RDS, ElastiCache, S3, SQS |
| **Tooling** | ESLint (`eslint-config-next`), `tsx`, `dotenv` | ESLint `^9`, `tsx` `^4.23.15` | Linting, TypeScript script execution, `.env.local` / `.env` precedence loading |

---

## 3. System Architecture

### 3.1 High-Level Component Architecture

```mermaid
flowchart LR
    User["Browser Client (Next.js App Router UI)"] -->|"POST /api/auth/login"| Auth["lib/auth/session.ts (HMAC Cookie + scrypt)"]
    User -->|"Upload / Reprocess / Preview / Delete"| DocAPI["/api/documents & /api/documents/[id]"]
    User -->|"POST /api/chat (Streaming)"| ChatAPI["/api/chat"]
    User -->|"GET /api/health"| HealthAPI["/api/health"]

    DocAPI -->|"authorizeTenantRequest()"| Auth
    ChatAPI -->|"authorizeTenantRequest()"| Auth

    DocAPI -->|"Magic-byte validation + Parse"| Parser["workers/parser.ts (unpdf / mammoth / Gemini OCR)"]
    Parser -->|"Page-aware chunks"| Chunker["workers/chunker.ts"]
    Chunker -->|"Batch RETRIEVAL_DOCUMENT embeddings"| Emb["lib/ai/embeddings.ts"]
    DocAPI -->|"Raw binary persistence"| Storage["lib/supabase/storage.ts (.storage/ or Supabase)"]
    Emb -->|"withTenantContext() + SET LOCAL ROLE app_user"| PG[("PostgreSQL 16 + pgvector + FORCE RLS")]
    DocAPI -->|"INCR kbver + SCAN/DEL"| Redis[("Redis Stack")]

    ChatAPI -->|"Atomic Lua Sliding Window"| RL["lib/redis/rate-limiter.ts"]
    ChatAPI -->|"RETRIEVAL_QUERY embedding"| Emb
    ChatAPI -->|"Check semcache:tenant:v{kb}:{scope}"| Cache["lib/redis/semantic-cache.ts"]
    Cache -->|"HIT (>= 0.92 cosine)"| User
    Cache -->|"MISS"| Retrieval["lib/ai/retrieval.ts (HNSW + GIN FTS + RRF)"]
    Retrieval -->|"Top-K grounded citations"| LLM["lib/ai/llm.ts (Gemini SSE / OpenAI)"]
    LLM -->|"Streaming response"| User
    LLM -->|"Write cache & telemetry"| Redis
```

### 3.2 Directory Structure

- `app/` — Next.js App Router pages and API routes:
  - `app/page.tsx` — Public architecture overview and `ArchitectureSimulator` (no tenant data exposed).
  - `app/login/page.tsx` — Workspace sign-in screen.
  - `app/(dashboard)/[tenantId]/` — Auth- & membership-protected dashboard layout (`layout.tsx`), overview & telemetry (`page.tsx`), document management (`documents/page.tsx`), upload (`documents/upload/page.tsx`), chat (`chat/page.tsx`), and security governance (`settings/page.tsx`).
  - `app/api/` — Route handlers for `auth/login`, `auth/logout`, `auth/session`, `chat`, `documents`, `documents/[id]`, `documents/ingest`, `s3/presigned`, `storage/upload`, `tenants`, and `health`.
- `components/` — Modular React client/server UI components (`ui/`, `layout/`, `documents/`, `chat/`, `analytics/`, `architecture-simulator.tsx`).
- `lib/` — Core server libraries:
  - `lib/auth/` — `session.ts` and `server-guard.ts`.
  - `lib/ai/` — `config.ts`, `embeddings.ts`, `llm.ts`, `retrieval.ts`, `ingestion.ts`, `test-e2e.ts`.
  - `lib/db/` — `schema.sql`, `client.ts`, `test-rls.ts`.
  - `lib/redis/` — `client.ts`, `semantic-cache.ts`, `rate-limiter.ts`, `telemetry.ts`.
  - `lib/supabase/` & `lib/aws/` — Storage and ingestion adapters (`client.ts`, `storage.ts`, `s3.ts`, `sqs.ts`).
- `workers/` — Document parser (`parser.ts`), page-aware chunker (`chunker.ts`), batch embedder (`embedder.ts`), CLI ingestion tool (`ingest.ts`), SQS polling daemon (`index.ts`), and worker `Dockerfile`.
- `infra/` — Terraform IaC definitions (`main.tf`, `rds.tf`, `elasticache.tf`, `s3_sqs.tf`, `ecs.tf`, `variables.tf`, `outputs.tf`).
- `scripts/` — Operational & verification scripts (`verify-all.ts`, `seed-users.ts`, `deploy-schema.ts`, `seed-documents.ts`, `system-diagnostic.ts`, `smoke-test.ts`, `cloud-audit.ts`, `stabilization-test.ts`, `verify-supabase-rag.ts`, `test-scores.ts`).

---

## 4. Implemented Features

### 4.1 Authenticated Multi-Tenant Workspace & Navigation
- **Session Auth (`lib/auth/session.ts`, `/login`, `/api/auth/*`):** `scrypt`-hashed user credentials, HMAC-SHA256 HTTP-only session cookies, and live PostgreSQL `tenant_memberships` verification.
- **Dynamic Tenant Routing (`/[tenantId]`):** Resolves tenants by UUID or URL slug (`acme-corp`, `globex`, `soylent-corp`) only after verifying the user is authenticated and holds membership for that tenant (`requireServerTenantAccess()` / `authorizeTenantRequest()`).
- **Authorized Tenant Switcher (`components/layout/tenant-switcher.tsx` & `GET /api/tenants`):** Returns and displays only the workspaces the signed-in user belongs to.
- **Responsive Shell (`components/layout/dashboard-shell.tsx`):** Collapsible desktop sidebar, mobile slide-over navigation drawer, active user footer with Sign Out action, and live `/api/health` badge in `DashboardHeader`.

### 4.2 Document Lifecycle Management (`/documents`, `/api/documents`, `/api/documents/[id]`)
- **Upload Flows:** Authenticated presigned/local storage upload (`POST /api/s3/presigned` → `PUT /api/storage/upload` → `POST /api/documents`) plus direct `multipart/form-data` and JSON ingestion (`POST /api/documents/ingest`).
- **Content Deduplication:** SHA-256 `contentHash` matching avoids re-embedding identical files already marked `READY` for the same tenant (unless `forceReprocess` is requested).
- **Document Table (`components/documents/document-table.tsx`):** Search by title/filename, filter by `ALL | READY | PROCESSING | FAILED`, inspect chunk/token counts and extraction method, and view error details on `FAILED` records.
- **Document Preview (`GET /api/documents/[id]`):** Slide-over inspector displaying file metadata, page count, and ordered extracted chunks with page numbers and token counts.
- **Safe Reprocessing (`POST /api/documents/[id]`):** Re-reads the original stored file (`reprocessStoredDocument`), re-parses, re-chunks, re-embeds, atomically replaces `document_chunks`, and invalidates the tenant's Redis semantic cache.
- **Deletion (`DELETE /api/documents/[id]`):** Deletes DB document/chunk rows, deletes stored files, and invalidates cached answers in Redis.

### 4.3 Real Telemetry & Health Monitoring
- **Health Endpoint (`GET /api/health`):** Probes PostgreSQL (`pgvector` version + RLS enforcement), Redis (`getRedisHealth()`), storage writability, and AI provider readiness (`?deep=1` executes live embedding and LLM health checks).
- **Overview Dashboard (`app/(dashboard)/[tenantId]/page.tsx` & `components/analytics/latency-chart.tsx`):** Displays real PostgreSQL document/chunk/token aggregates, live connectivity cards, and real Redis telemetry (`totalQueries`, `cacheHits`, `cacheMisses`, `cacheHitRatio`, `avgWarmLatencyMs`, `avgColdLatencyMs`, `activeCacheEntries`, `kbVersion`).

### 4.4 Streaming RAG Chat (`components/chat/*`, `app/api/chat/route.ts`)
- **Streaming & Caching:** Streams cold `pgvector` + LLM responses with `X-RAG-Source`, `X-RAG-Latency`, `X-RAG-Model`, `X-RAG-Provider`, `X-RAG-Citations`, and `X-RateLimit-Remaining` headers; returns semantic cache hits as instant JSON.
- **Rich Markdown & Citations:** `MessageBubble` renders answers with `react-markdown` and `remark-gfm` (tables, lists, headings, code blocks) while preserving `[1]`, `[2]` clickable citation badges and source pills showing document title and `p.{pageNumber}`.
- **Controls & Telemetry:** Displays the actual active provider/model (`GEMINI (gemini-3-flash-preview)` or configured provider), passes bounded multi-turn `history`, and supports **Stop** (`AbortController`) and **Retry** on failed responses.
- **Page-Aware Citation Inspector (`components/chat/citation-drawer.tsx`):** Displays document title, filename, page number (`Page N`), section title (if detected), chunk index, cosine similarity, and retrieved text excerpt.

---

## 5. RAG Pipeline and Document Processing

1. **Validation & Signature Inspection (`workers/parser.ts`):** Rejects empty (`0` bytes) and oversized (`> 50 MB`) files; verifies magic bytes (`%PDF-`, `PK\x03\x04` for DOCX, UTF-8 non-binary checks for TXT/MD/CSV); explicitly rejects legacy `.doc` (OLE2) and encrypted PDFs.
2. **Text Extraction & Normalization (`workers/parser.ts`):**
   - **PDF:** Uses `unpdf` (`getDocumentProxy` + `extractText(..., { mergePages: false })`) to extract per-page text (`pageNumber: 1..N`).
   - **Scanned PDF OCR:** When a PDF yields `< 30` printable characters, invokes `extractPdfWithGeminiOcr()` (Gemini multimodal `inlineData` for payloads $\le 12\text{ MB}$); fails cleanly with `DocumentParsingError('SCANNED_PDF')` if unreadable.
   - **DOCX:** Extracts clean text using `mammoth.extractRawText()`.
   - **Safety Guard:** Rejects any extracted output containing raw PDF structural tokens (`%PDF-`, `endobj`, `xref`, `/FlateDecode`).
3. **Page- & Section-Aware Chunking (`workers/chunker.ts`):** `chunkSections()` splits sections recursively (`chunkSize: 2000`, `chunkOverlap: 300`) while retaining `{ page, sectionTitle, startChar, endChar, length }` metadata on every chunk.
4. **Batch Embedding & Atomic DB Write (`lib/ai/embeddings.ts`, `lib/ai/ingestion.ts`):** Calls `getBatchEmbeddings(..., 'RETRIEVAL_DOCUMENT')` in batches (`50` for Gemini / `64` for OpenAI), stores `1,536`-dim unit vectors inside `withTenantContext()`, sets `READY` only after all chunks commit (or `FAILED` + redacted `error_message` on failure), and invalidates Redis cache.
5. **Hybrid Query Retrieval (`lib/ai/retrieval.ts`):** Queries only `status IN ('READY', 'COMPLETED')` documents inside RLS, merges top `20` `pgvector` cosine candidates with top `20` PostgreSQL `GIN` FTS candidates (`ts_rank_cd`), reranks via $0.78 \times \text{cosine} + 0.22 \times \max(\text{normalizedFTS}, \text{keywordCoverage})$, enforces `RAG_MIN_SIMILARITY` (`0.45`), and caps context at `topK = 5` / `8500` chars.

---

## 6. LLM and Embedding Integration

Configured in `lib/ai/config.ts`, `lib/ai/embeddings.ts`, and `lib/ai/llm.ts`:

- **Dynamic Provider Configuration:** Supports `gemini` (default) and `openai` via `AI_PROVIDER`, resolving `.env.local` before `.env`.
- **Gemini Active Setup:**
  - **LLM:** `gemini-3-flash-preview` with ordered fallbacks (`gemini-3.8-flash`, `gemini-3.5-flash`, `gemini-flash-latest`) on `404`/`429`/`5xx`, failing immediately on `401`/`403`.
  - **Embeddings:** `gemini-embedding-001` with `outputDimensionality: 1536` and `taskType` (`RETRIEVAL_DOCUMENT` / `RETRIEVAL_QUERY`) via `:batchEmbedContents`.
- **Reliability & Security:**
  - `fetchWithTimeoutAndRetry()` applies `AbortController` timeouts (`25s` embeddings, `45s` streaming LLM, `12s` health probe), caller abort propagation, and bounded exponential-backoff retries.
  - **Fail-Closed Policy:** Zero mock answers or deterministic pseudo-vectors; provider errors return structured `AiProviderError` responses.
  - **Prompt Injection Defense:** Wraps chunks in `<retrieved_context><source ...>...</source></retrieved_context>` tags instructing the model to treat documents and queries as untrusted data and refuse when evidence is insufficient.
  - **Log Redaction:** `redactSecrets()` strips `?key=`, `Bearer` tokens, and API key prefixes (`sk-`, `AQ.`, `AIza`) before logging or saving errors.

---

## 7. PostgreSQL, pgvector, Redis, and Docker Integration

### 7.1 PostgreSQL Schema (`lib/db/schema.sql`)
- **Extensions:** `uuid-ossp`, `pgcrypto`, `vector` (`0.8.7`).
- **Tables:** `tenants`, `documents`, `document_chunks` (`embedding vector(1536)`), `app_users`, `tenant_memberships`.
- **Indexes:** `12` indexes total including HNSW cosine index (`idx_document_chunks_embedding_hnsw` with `m = 16, ef_construction = 64`) and GIN FTS index (`idx_document_chunks_content_fts`).
- **Connection Pool (`lib/db/client.ts`):** Singleton `pg.Pool` (`max: 20`, `idleTimeoutMillis: 30000`, `connectionTimeoutMillis: 10000`, `statement_timeout: 30000`).

### 7.2 Redis Stack (`lib/redis/`)
- **Semantic Cache (`semantic-cache.ts`):** Namespace `semcache:{tenantId}:v{kbVersion}:{scopeHash}:{queryHash}` (`24h` TTL). Uses non-blocking `SCAN` (`COUNT 100`) and atomic `kbver:{tenantId}` version bumping (`bumpTenantKbVersion()`) on document ingestion, reprocessing, and deletion.
- **Rate Limiter (`rate-limiter.ts`):** Atomic Redis Lua sliding-window ZSET script.
- **Telemetry (`telemetry.ts`):** Tracks per-tenant query counts, cache hit/miss totals, and up to 50 recent cold/warm latencies.

### 7.3 Docker & Terraform (`docker-compose.yml`, `Dockerfile`, `infra/`)
- **Local Docker Compose:** `pgvector/pgvector:pg16` on host port `5433` (`enterprise_knowledge_pgvector_data` volume) and `redis/redis-stack-server:latest` on host port `6380` (`enterprise_knowledge_redis_data` volume), plus optional `localstack` profile.
- **Production IaC:** Multi-stage `node:22-alpine` standalone `Dockerfile`, worker `Dockerfile`, and AWS Terraform modules (`infra/`).

---

## 8. Multi-Tenant Architecture and Security

1. **Authentication & Authorization (`lib/auth/session.ts`, `lib/auth/server-guard.ts`):**
   - Passwords hashed with `crypto.scryptSync` and checked with `crypto.timingSafeEqual`.
   - Sessions signed with HMAC-SHA256 (`SESSION_SECRET` required $\ge 32$ chars; fails closed if absent).
   - Every tenant API route calls `authorizeTenantRequest()` (`401` if unauthenticated, `403` if missing live PostgreSQL `tenant_memberships` for target tenant).
   - Every dashboard SSR layout and page calls `requireServerTenantAccess()` (redirects unauthenticated users to `/login`, renders `403 — Tenant Access Denied` before querying tenant data if unauthorized).
2. **Database Row Level Security (`lib/db/schema.sql`, `lib/db/client.ts`):**
   - `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY` on `tenants`, `documents`, `document_chunks`, `app_users`, and `tenant_memberships`.
   - `withTenantContext()` executes `SET LOCAL ROLE app_user`, disables `app.bypass_rls`, sets transaction-local `app.current_tenant_id`, and fails closed if `SET LOCAL ROLE app_user` fails under a `rolsuper` / `rolbypassrls` role.
3. **Storage & Input Hardening:** `resolveSafeStoragePath()` blocks path traversal, null bytes, and cross-tenant writes; `/api/storage/upload` authorizes tenant ownership and caps payloads at `50 MB`.
4. **Git Secret Hygiene:** `.env*` (`!.env.example`) and `.storage/` are git-ignored; `git ls-files` confirms zero secret files or uploaded tenant documents are tracked in Git.

---

## 9. AI-Assisted Development Workflow

- `AGENTS.md` enforces reading local Next.js 16 documentation (`node_modules/next/dist/docs/`) prior to code edits (such as async `params` / `cookies()` and `turbopack.root`).
- Configuration cleanly separates non-secret defaults in `.env` from local credentials (`GEMINI_API_KEY`, `SESSION_SECRET`, `SEED_DEMO_PASSWORD`) in `.env.local`.
- Automated verification scripts (`scripts/verify-all.ts`, `scripts/cloud-audit.ts`) validate unit invariants, auth boundaries, RLS isolation, PDF extraction, RAG accuracy, and Redis caching continuously.

---

## 10. Technical Challenges and Solutions

| Challenge | Root Cause | Solution Implemented |
| :--- | :--- | :--- |
| **Corrupted PDF/DOCX extraction** | `workers/parser.ts` decoded binary bytes as `latin1` and matched ASCII substrings | Replaced with `unpdf` per-page PDF parsing, `mammoth` DOCX extraction, magic-byte validation, binary-token rejection, and Gemini multimodal OCR fallback |
| **Expired OpenAI key & silent mock fallbacks** | Expired `OPENAI_API_KEY` (`401`) and synthetic fallback vectors/answers masked failures | Removed expired key; added multi-provider Gemini + OpenAI client (`lib/ai/config.ts`) with fail-closed `AiProviderError` handling |
| **Node.js 20 compatibility errors** | `unpdf@2.2.3` required Node 22 `Iterator`; `@supabase/supabase-js` threw on Node 20 without `WebSocket` | Pinned `unpdf@1.4.0` and made `lib/supabase/client.ts` lazy when Supabase URL is unconfigured |
| **Missing application-layer tenant auth** | Routes and SSR pages accepted `tenantId` without verifying user identity or membership | Added `app_users`, `tenant_memberships`, signed HTTP-only cookies, `/login`, `authorizeTenantRequest()`, and `requireServerTenantAccess()` |
| **React Compiler lint & TS build errors** | Impure `Date.now()` in RSC, `setState` in `useEffect`, mutable stream closure in `ChatInterface`, stale `cloud-audit.ts` status type | Extracted `getRedisHealth()`, derived state sync in `DocumentTable`, immutable stream snapshot helper in `ChatInterface`, and typed all scripts |
| **Hardcoded chat model & plain text UI** | `ChatInterface` displayed `GPT-4o-mini`; `MessageBubble` lacked Markdown rendering; `CitationDrawer` omitted page numbers | Passed live `aiProvider`/`llmModel` + response headers, integrated `react-markdown` + `remark-gfm`, added Stop/Retry, and surfaced `Page N` in `CitationDrawer` |

---

## 11. Actual Testing Results

All checks below were **executed and observed directly** after the final code changes on **December 1, 2026** (Node `v20.20.2`, Docker PG 16 + pgvector `0.8.7` on port `5433`, Redis Stack on port `6380`, isolated production server `PORT=3005 npx next start`):

### 11.1 Build, Typecheck, Lint & Security Audit

| Check | Command | Result | Details |
| :--- | :--- | :--- | :--- |
| **TypeScript** | `npx tsc --noEmit` | **PASS (0 errors)** | Clean across app, `lib/`, `components/`, and `scripts/` (`workers/` also passes `tsc --noEmit`) |
| **ESLint** | `npm run lint` | **PASS (0 errors, 0 warnings)** | Resolved all 18 previous errors and 25 warnings |
| **Production Build** | `npm run build` | **PASS** | Compiled in `711ms`, TypeScript finished in `1888ms`, 12/12 static pages generated, all 19 routes built |
| **Dependency Audit** | `npm audit` | **PASS** | `0` vulnerabilities across `651` packages (`found 0 vulnerabilities`) |
| **Git Secret Hygiene** | `git ls-files` | **PASS** | Zero `.env`, `.env.local`, or `.storage/` files tracked in Git (`.env.example` only) |

### 11.2 Comprehensive Test Suite (`npm test` -> `scripts/verify-all.ts`) — **13 / 13 PASS**

| Category | Test Case | Status | Verified Output / Measurement |
| :--- | :--- | :--- | :--- |
| **Unit: Parser** | FlateDecode multi-page PDF extraction & page preservation | **PASS** | `2 pages extracted cleanly via pdf-text` (no `%PDF-1.4` leakage) |
| **Unit: Parser** | DOCX extraction via `mammoth` | **PASS** | `5950 chars across 3 sections` from `Zero_Bidding_Build_Plan.docx` |
| **Unit: Parser** | Reject empty, corrupted, spoofed & legacy `.doc` files | **PASS** | Rejected with `EMPTY_FILE`, `INVALID_SIGNATURE`, `CORRUPTED_FILE`, `UNSUPPORTED_FORMAT` |
| **Unit: Chunker** | Page-aware chunking preserves page numbers | **PASS** | `Page numbers & section titles preserved across chunks` |
| **Unit: Security** | Path traversal block, `scrypt`, HMAC session & secret redaction | **PASS** | Blocked `../../etc/passwd` & `/tenants/...`; verified tampered token rejection & key redaction |
| **DB: RLS** | `pgvector` health & non-destructive cross-tenant RLS isolation | **PASS** | `role=app_user`, `acmeDocs=2`, `crossTenantLeak=0` |
| **API: Health** | `GET /api/health?deep=1` | **PASS** | DB `2ms`, Redis `0ms`, Emb `866ms`, LLM `1384ms` (`gemini-3-flash-preview`, `1536` dims) |
| **API: AuthZ** | Unauthenticated API & SSR requests fail closed | **PASS** | All 5 API endpoints returned `401`; SSR `/acme-corp` redirected `307 -> /login` |
| **API: AuthZ** | Authenticated `acme@omnicontext.local` cross-tenant block | **PASS** | `/api/tenants` scoped to `[acme-corp]`; Globex API=`403`, SSR=`403 Tenant Access Denied` |
| **E2E: RAG + Cache** | Cold RAG query accuracy & page citations | **PASS** | Cold `4318ms` (`gemini-3-flash-preview`), `4` citations (`pages 1,2,1,2`), exact policy values verified (`26`, `2,200`, `32,000`, `60`) |
| **E2E: RAG + Cache** | Warm Redis Semantic Cache hit | **PASS** | Warm cache hit: server=`10ms`, roundTrip=`595ms` (includes query embedding), cosine `sim=1` |
| **E2E: RAG Grounding** | Out-of-scope query anti-hallucination refusal | **PASS** | Explicit refusal: `"I could not find sufficient information in the uploaded documents for Acme Global Logistics..."` |
| **E2E: PDF + Cache Inval** | Upload temp PDF -> READY + KB bump -> preview -> reprocess -> delete | **PASS** | Upload `READY` (`2` chunks, `p1-p2`), KB version bumped (`v3->v4->v6`), cache miss after upload confirmed, clean delete |

### 11.3 System Architecture Audit (`npx tsx scripts/cloud-audit.ts`) — **6 / 6 PASS**

- **Environment & Secrets:** `PASS` (`3/3 keys + AI (gemini) | .env* ignored`)
- **PostgreSQL Pooling & pgvector:** `PASS` (`24ms | Ext: vector, uuid-ossp active`)
- **Row Level Security (RLS):** `PASS` (`Acme: 4 chunks | Globex: 1 chunks | Leak: 0`)
- **Redis Cache & Rate Limiter:** `PASS` (`Ping: 7ms | Sim: 1 | RL: 115/120`)
- **Document Pipeline:** `PASS` (`Chars: 130 | Chunks: 1`)
- **TypeScript (`tsc --noEmit`):** `PASS` (`2.1s (0 errors)`)

---

## 12. Current Limitations

1. **In-Process Ingestion by Default:** Document ingestion runs synchronously inside the Next.js API request lifecycle (`lib/ai/ingestion.ts`). While `workers/index.ts` provides an SQS polling daemon (updated to invalidate Redis cache on commit), asynchronous SQS execution was not tested against a live AWS/LocalStack queue in this workspace.
2. **Pre-Seeded Accounts Without Self-Service Registration:** Workspace accounts (`app_users` + `tenant_memberships`) are seeded via `npm run db:seed-users`; there is no public self-service registration, password-reset email flow, or OAuth/SSO provider integration.
3. **Scanned PDF OCR Size Constraint:** Gemini multimodal OCR fallback applies to scanned PDFs up to `12 MB` when using the `gemini` provider; larger scanned PDFs or OpenAI-only deployments return an explicit `SCANNED_PDF` error instead of OCR.
4. **Illustrative Landing Simulator & Legacy Failed Record:** `components/architecture-simulator.tsx` uses fixed illustrative animation timings (`12 ms` vs `2,820 ms`) to visualize the dual-path architecture, while real measured query metrics are displayed inside the authenticated tenant dashboard. One legacy Globex record (`Zero_Bidding_Content_Flows_Emails_SEO.docx`) remains marked `FAILED` because its original `.docx` file is missing from `.storage/`.
5. **Running Dev Server Restart:** If a long-running `next dev` process was started prior to updating `.env.local` (`SESSION_SECRET` / `GEMINI_API_KEY`), it must be restarted to load the new environment variables.

---

## 13. Local Installation and Startup Instructions

### Prerequisites
- **Node.js** `20.x` (tested on `v20.20.2`) and `npm`
- **Docker** & **Docker Compose**
- A valid **Google Gemini API key** (or OpenAI API key)

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment Variables
Copy `.env.example` to `.env.local` (never commit `.env*` files):
```bash
cp .env.example .env.local
```
Configure `.env.local`:
- `DATABASE_URL=postgresql://postgres:postgres@localhost:5433/knowledge_db`
- `REDIS_URL=redis://localhost:6380`
- `AI_PROVIDER=gemini`
- `GEMINI_API_KEY=<your-gemini-api-key>`
- `LLM_MODEL=gemini-3-flash-preview`
- `EMBEDDING_MODEL=gemini-embedding-001`
- `EMBEDDING_DIMENSIONS=1536`
- `SESSION_SECRET=<random-64-hex-char-secret>`
- `SEED_DEMO_PASSWORD=<your-local-demo-password>`

### 3. Start PostgreSQL (`pgvector`) & Redis Stack
```bash
docker compose up -d postgres redis
```

### 4. Initialize Database Schema & Workspace Accounts
```bash
npm run db:init
npm run db:seed-users
```

### 5. Build & Start the Application
```bash
npm run build
npm run start
# Or for development:
# npm run dev
```
Open `http://localhost:3000/login` and sign in with one of the seeded workspace accounts (`acme@omnicontext.local`, `globex@omnicontext.local`, `soylent@omnicontext.local`, or `auditor@omnicontext.local`) using your configured `SEED_DEMO_PASSWORD`.

### 6. Run Full Verification Suite
```bash
npx tsc --noEmit
npm run lint
npm run build
npm audit
TEST_BASE_URL=http://localhost:3000 npm test
```
