# OmniContext AI — Multi-Tenant Enterprise RAG Platform

OmniContext AI is a full-stack, multi-tenant Retrieval-Augmented Generation (RAG) and Document Intelligence platform built with **Next.js 16 (App Router)**, **TypeScript**, **PostgreSQL (`pgvector` + Row Level Security)**, **Redis Stack**, and **Google Gemini / OpenAI** models.

## Key Capabilities

- **Authenticated Multi-Tenant Access Control:** Signed HMAC-SHA256 HTTP-only session cookies (`/login`, `/api/auth/*`) backed by `scrypt` password hashing and per-tenant membership verification (`app_users` & `tenant_memberships`). Unauthenticated requests fail closed with `401` / `/login` redirect, and cross-tenant access fails closed with `403`.
- **PostgreSQL Row Level Security (RLS):** Every tenant-scoped DB query executes inside `withTenantContext()` under the non-superuser `app_user` role with `FORCE ROW LEVEL SECURITY` and transaction-local `app.current_tenant_id`.
- **Validated Multi-Format Document Processing:** Magic-byte signature validation and text extraction for **PDF** (`unpdf` with per-page numbering + Gemini multimodal OCR fallback for scanned PDFs), **DOCX** (`mammoth`), **Markdown**, **CSV**, and **TXT**, plus page-aware recursive chunking (`workers/chunker.ts`).
- **Hybrid RAG Retrieval:** Combines `pgvector` HNSW cosine similarity (`1,536` dimensions) with PostgreSQL `GIN` full-text search (`ts_rank_cd`) and lexical reranking over `READY` / `COMPLETED` documents (`lib/ai/retrieval.ts`).
- **KB-Versioned Redis Semantic Caching & Rate Limiting:** Non-blocking `SCAN`-based semantic vector cache isolated by tenant ID, permission role, KB version, and active model (`lib/redis/semantic-cache.ts`), paired with an atomic Lua sliding-window rate limiter (`lib/redis/rate-limiter.ts`).
- **Streaming Chat with Markdown & Page Citations:** Real-time streaming responses rendered with `react-markdown` + `remark-gfm`, conversation history support, stop/retry controls, active provider/model telemetry, and a slide-over `CitationDrawer` showing document title, page reference, chunk index, and cosine similarity.
- **Document Management & Real Telemetry:** Upload, list, filter (`ALL`, `READY`, `PROCESSING`, `FAILED`), preview extracted chunks, reprocess stored files, delete with cache invalidation, and monitor live DB/Redis/Storage/AI health via `/api/health`.

## Tech Stack

- **Frontend / API:** Next.js `16.4.6` (Turbopack, standalone output), React `19.3.0`, TypeScript, Tailwind CSS v4, `react-markdown`, `remark-gfm`, `lucide-react`
- **AI Providers:** Google Gemini (`gemini-3-flash-preview` + `gemini-embedding-001` at `1536` dims) and optional OpenAI (`gpt-4o-mini` + `text-embedding-3-small`)
- **Database & Cache:** PostgreSQL 16 (`pgvector` HNSW + `GIN` FTS + `FORCE RLS`), Redis Stack (`ioredis`)
- **Document Parsers:** `unpdf` `1.4.0`, `mammoth` `^1.13.0`
- **Infrastructure:** Docker Compose (local PG16 + Redis Stack + optional LocalStack) and AWS Terraform modules (`infra/`)

## Local Installation & Startup

### Prerequisites
- **Node.js** `20.x` (verified on `v20.20.2`) and `npm`
- **Docker** & **Docker Compose**
- A valid **Google Gemini API key** (or OpenAI API key)

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment Variables
Create `.env.local` from `.env.example` (never commit `.env` or `.env.local`):
```bash
cp .env.example .env.local
```
Populate the required values in `.env.local`:
- `DATABASE_URL=postgresql://postgres:postgres@localhost:5433/knowledge_db`
- `REDIS_URL=redis://localhost:6380`
- `AI_PROVIDER=gemini`
- `GEMINI_API_KEY=<your-gemini-api-key>`
- `LLM_MODEL=gemini-3-flash-preview`
- `EMBEDDING_MODEL=gemini-embedding-001`
- `EMBEDDING_DIMENSIONS=1536`
- `SESSION_SECRET=<random-64-hex-char-secret>`
- `SEED_DEMO_PASSWORD=<local-demo-user-password>` (used only by `npm run db:seed-users`)

### 3. Start PostgreSQL & Redis Stack
```bash
docker compose up -d postgres redis
```

### 4. Initialize Schema & Seed Workspace Accounts
```bash
npm run db:init
npm run db:seed-users
```
This applies `lib/db/schema.sql` (non-destructively), configures `app_user` and RLS policies, seeds tenants (`acme-corp`, `globex`, `soylent-corp`), and creates workspace accounts (`acme@omnicontext.local`, `globex@omnicontext.local`, `soylent@omnicontext.local`, `auditor@omnicontext.local`) using `SEED_DEMO_PASSWORD` from `.env.local`.

### 5. Run Development or Production Server
```bash
# Development
npm run dev

# Or Production Build + Start
npm run build
npm run start
```
Sign in at `http://localhost:3000/login` to access your authorized workspace.

## Verification & Quality Checks

```bash
npx tsc --noEmit     # TypeScript strict check
npm run lint         # ESLint check
npm run build        # Production Next.js Turbopack build
npm audit            # Dependency vulnerability audit
npm test             # Comprehensive unit, RLS, AuthZ, PDF, RAG & cache test suite (against running server)
```

## Known Limitations

- **Single-Node Ingestion Execution:** Document ingestion runs synchronously inside Next.js API requests (`lib/ai/ingestion.ts`); the standalone SQS worker (`workers/index.ts`) requires AWS/LocalStack SQS to run asynchronously.
- **No Self-Service User Registration or Password Reset UI:** Tenant users and memberships are provisioned via database/CLI (`scripts/seed-users.ts`) or admin APIs rather than a public signup flow.
- **Session Secret & Server Restart Requirement:** When updating `.env.local` (such as `SESSION_SECRET` or API keys), any running `next dev` / `next start` server must be restarted to pick up environment changes.
- **Scanned PDF OCR Size Bound:** Gemini multimodal OCR fallback applies to scanned PDFs up to `12 MB` when using the `gemini` provider.
- **Legacy Destructive RLS Script (`npm run db:test`):** `lib/db/test-rls.ts` executes `DELETE FROM documents` for a clean fixture run; use `npm test` (`scripts/verify-all.ts`) for non-destructive verification.

See [PROJECT_DOCUMENTATION.md](./PROJECT_DOCUMENTATION.md) for the complete architecture, security, and benchmark report.
