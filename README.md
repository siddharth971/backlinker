# LinkPilot — Autonomous Backlink & SEO Intelligence Platform

LinkPilot is a self-hosted, multi-tenant SaaS platform for domain ownership verification, technical SEO crawling, observed backlink discovery, human-approved directory/publication submissions, scheduled monitoring, and deterministic scoring.

**Strict Design Guarantees:**
- Zero external AI APIs (no OpenAI, Gemini, or remote inference APIs).
- Zero commercial SEO/backlink APIs (no Ahrefs, Semrush, Moz, Serper, or DataForSEO).
- Zero fabricated backlinks, Domain Authority/Rating claims, or simulated sample analytics.
- Complete multi-tenant isolation via `organization_id` checks, RBAC roles, and PostgreSQL Row-Level Security (RLS).

---

## Current Status: First Milestone Complete (Core SaaS + Crawler + Discovery/Verification + Scoring)

Implemented across Phase 1 and the First Milestone:
- **Multi-Tenant Auth & RBAC**: Registration, Argon2id password hashing, JWT access tokens, rotating refresh tokens with reuse-detection family revocation, email verification, password reset, organization creation, team invitations, and role management (`super_admin`, `organization_owner`, `organization_admin`, `seo_manager`, `contributor`, `viewer`).
- **PostgreSQL Schema, Shared Discovery Index & RLS**: Alembic migrations `0001_initial_schema_and_rls` and `0002_shared_discovery_index` defining 26 UUID-keyed tables with JSONB metadata, foreign key constraints, indexes, enforced RLS policies on all 19 organization-scoped tables, plus the independent shared public-source discovery index (`public_source_pages`, `public_source_links`).
- **Website Projects & Domain Ownership Verification**: Add domains, industries, business metadata, target keywords, competitor domains, and configurable crawl limits; pause/resume monitoring; delete projects; verify ownership via **DNS TXT record**, **HTML verification file**, or **HTML meta tag** with SSRF-protected HTTP fetching.
- **SSRF-Safe SEO Crawler & Technical Audit**: Domain ownership check, `robots.txt` & `Crawl-delay` enforcement, XXE-safe `sitemap.xml` / `<sitemapindex>` recursive parsing, BeautifulSoup/lxml extraction, technical SEO issue detection (missing/duplicate tags, broken internal/external links, redirect chains, canonical/noindex), NetworkX internal link graph stats, and `/api/v1/crawl` + `/api/v1/audit`.
- **Independent Backlink Discovery & Verification Engine**: Shared public-source index reusable across projects without re-crawling customer sites, manual backlink import, canonical URL normalization & deduplication, live source/target/redirect/anchor/rel verification, and append-only `backlink_history` retention.
- **Deterministic Scoring Engine & Analytics Dashboard**: Weighted Backlink Quality Score, Backlink Profile Score, Opportunity Score helper, and SEO Health Score with explicit `"unknown"` handling for missing data; Recharts growth, anchor, follow/nofollow, and status visualizations in the Next.js 16+ dashboard.
- **Next.js 16+ Dashboard**: App Router frontend with Next.js 16 `proxy.ts` route protection, React Hook Form + Zod validation, TanStack Query, light/dark themes, and the 11-item navigation shell.
- **Containerized Stack**: Docker Compose configuration for `postgres`, `redis`, `migrator`, `backend`, `celery_worker`, `celery_beat`, `frontend`, and `nginx`, plus backup/restore scripts.

---

## Quick Start (Docker Compose)

1. Copy environment template and update secrets:
   ```bash
   cp .env.example .env
   ```
2. Start all services and run Alembic migrations automatically:
   ```bash
   docker compose up --build -d
   ```
3. Verify health endpoints:
   ```bash
   curl http://localhost/health
   curl http://localhost/ready
   ```
4. Open LinkPilot at `http://localhost` (via Nginx) or `http://localhost:3000`.

---

## Local Development (Without Docker)

Ensure PostgreSQL 16 and Redis 7 are running locally and `.env` points to them.

### Backend
```bash
cd backend
python3.11 -m venv .venv
.venv/bin/pip install -e ".[dev]"
.venv/bin/alembic upgrade head
.venv/bin/uvicorn app.main:app --reload --port 8000
```

### Frontend
```bash
cd frontend
npm install
npm run dev
```

---

## Verification & Testing

- **Backend**: `cd backend && .venv/bin/pytest -v`
- **Frontend**: `cd frontend && npm run typecheck && npm run lint && npm run build`
- **Database Backup / Restore**:
  - `./scripts/backup.sh ./backups`
  - `./scripts/restore.sh ./backups/linkpilot_<timestamp>.sql.gz`

See [docs/architecture.md](docs/architecture.md) and [docs/deployment.md](docs/deployment.md) for full architecture, schema, and production deployment instructions.
