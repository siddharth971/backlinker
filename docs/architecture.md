# LinkPilot — Architecture, Schema, API Specification & Roadmap

> **Phase 0 Deliverable** — Produced after inspecting `/home/twelight/Documents/backlinker` and the local host environment before modifying repository files.

---

## 1. Environment & Repository Inspection Findings

### 1.1 Existing Repository State (`/home/twelight/Documents/backlinker`)
- **Current codebase**: A single-tenant Next.js `16.5.3` + Prisma (`6.19.3`) + SQLite (`prisma/dev.db`) prototype named `backlinker`.
- **Uncommitted working tree changes** (on `main` at `b834813`):
  - Modified: `prisma/schema.prisma`, `src/app/api/projects/[projectId]/route.ts`, `src/components/DashboardClient.tsx`, `src/components/types.ts`, `src/lib/__tests__/csv-parser.test.ts`, `src/lib/csv-parser.ts`, `src/lib/prisma.ts`, `src/lib/url-utils.ts`
  - Untracked: `src/app/api/projects/[projectId]/scout/`, `src/components/SiteScoutView.tsx`, `src/lib/__tests__/site-scout.test.ts`, `src/lib/site-scout.ts`
  - Live process observed: `next-server (v16.5.3)` listening on port `3000`.
- **Conflicts with LinkPilot non-negotiable requirements in existing prototype**:
  - Uses SQLite + Prisma instead of PostgreSQL + SQLAlchemy + Alembic + RLS.
  - Contains `AppSetting` fields for `serperApiKey`, `dataforseoLogin`, `dataforseoPassword`, `googleCseApiKey`, and `src/lib/sample-data.ts` (all third-party SEO APIs and sample/fake metrics must be eliminated in LinkPilot).
  - Single-tenant without auth, organizations, RBAC, Celery, or Python crawler/analytics stack.

### 1.2 Host Runtime & Dependency Availability
- **Available locally**:
  - Node.js `v22.23.2` (`npm`, `pnpm`)
  - Python `3.11.16` (`/home/twelight/.local/bin/python3.11` with `pip 26.2.1` and `venv`) and Python `3.14.4` (`/usr/bin/python3`)
  - Cached Playwright Chromium binaries under `~/.cache/ms-playwright` (`chromium-1243`, `chromium_headless_shell-1243`, `ffmpeg-1011`)
- **Missing locally (and `sudo` is not passwordless)**:
  - `postgresql` (`postgres`, `psql`, `pg_ctl`, `initdb`) — not installed
  - `redis-server` / `redis-cli` — not installed
  - `docker` / `docker compose` — not installed
  - `nginx` — not installed

> [!IMPORTANT]
> Running real Alembic migrations, testing PostgreSQL Row-Level Security (RLS), and running live Celery/Redis tasks locally requires either installing PostgreSQL/Redis/Docker on the host or connecting `.env` to reachable PostgreSQL and Redis instances.

---

## 2. System Architecture

LinkPilot is structured as a containerized, multi-tenant platform with strict separation between the web UI, REST API, distributed background workers, crawling/automation engines, and PostgreSQL/Redis state stores.

```mermaid
flowchart TB
    Client["Browser / User"]
    Nginx["Nginx Reverse Proxy\n(TLS, Rate Limits, Routing)"]
    Frontend["Next.js 16+ App Router\n(TypeScript, Tailwind, shadcn/ui, TanStack Query, Recharts)"]
    API["FastAPI Application\n(/api/v1/*, Pydantic v2, JWT + RBAC, Structlog)"]
    AuthLayer["Auth & Tenant Context\n(Argon2/bcrypt, Refresh Rotation, RLS SET LOCAL)"]
    PG[("PostgreSQL 16\nUUID PKs, JSONB, RLS Policies,\nImmutable History & Audit Logs")]
    Redis[("Redis 7\nCelery Broker, Result Backend,\nTask Locks, API Rate Limiter")]
    Beat["Celery Beat\n(Weekly Crawl/Audit/Discovery,\n3-Day Monitor, Monthly Reports)"]
    WorkerCrawl["Celery Worker: Crawl & Audit\n(HTTPX, Scrapy, BeautifulSoup, lxml,\nSSRF Guard, robots.txt)"]
    WorkerSub["Celery Worker: Submissions\n(Playwright Assisted Forms —\nHuman-Approved & Permitted Only)"]
    WorkerAnalytics["Celery Worker: Scoring & Reports\n(Pandas, NetworkX, Local TF-IDF,\nWeasyPrint/ReportLab PDF & CSV)"]
    PublicWeb["Public Internet Targets\n(Validated Public DNS/IPs Only)"]

    Client --> Nginx
    Nginx -->|"/"| Frontend
    Nginx -->|"/api/v1/*"| API
    Frontend -->|"Server & Client Fetch"| API
    API --> AuthLayer
    AuthLayer --> PG
    API --> Redis
    Beat --> Redis
    Redis --> WorkerCrawl
    Redis --> WorkerSub
    Redis --> WorkerAnalytics
    WorkerCrawl --> PG
    WorkerSub --> PG
    WorkerAnalytics --> PG
    WorkerCrawl -->|"Safe HTTPX / Scrapy"| PublicWeb
    WorkerSub -->|"Permitted Playwright"| PublicWeb
```

### 2.2 Independent Shared Discovery Index vs. Customer Website Crawler
- **Customer Site Crawler (`crawl_jobs`, `crawled_pages`, `page_links`)**: Strictly isolated per `organization_id` + `project_id` with PostgreSQL RLS. Crawls only verified customer domains (or explicitly permitted workflows) to audit technical SEO health and internal link graphs.
- **Shared Public-Source Discovery Index (`public_source_pages`, `public_source_links`)**: Independent, platform-wide shared index of crawled public pages (curated sources, public web pages, user-submitted source pages, permitted competitor outbound pages). When a project runs backlink discovery, it queries `public_source_links` by `target_domain` and reuses recent public crawl results instead of re-crawling every customer site. Discovered links are copied into the project's isolated `backlinks`, `referring_domains`, and `backlink_history` tables. During monitoring, only the relevant referring `source_url` pages are rechecked.

### 2.1 Core Architectural Boundaries
1. **Reverse Proxy (`Nginx`)**:
   - Routes `/` and static assets to Next.js (`3000`) and `/api/v1/*` + `/health` to FastAPI (`8000`).
   - Enforces request body size limits, security headers (`CSP`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`), and edge connection limits.
2. **Frontend (`Next.js 16+` App Router)**:
   - Uses `src/proxy.ts` (Next.js 16 replacement for deprecated `middleware.ts`) to enforce protected route redirects when session cookies are absent.
   - Server/Client boundary: HttpOnly `SameSite=Lax` refresh cookie or BFF cookie proxy + in-memory short-lived access token (or secure cookie-based session proxy) so database credentials never touch the browser.
   - TanStack Query manages paginated tables, polling/SSE job progress, optimistic UI updates only after server confirmation, and clear empty/skeleton/error states.
   - React Hook Form + Zod validate all forms identically to backend Pydantic contracts.
3. **Backend API (`FastAPI` + `SQLAlchemy 2.x async` + `Alembic`)**:
   - Stateless REST API under `/api/v1/*`.
   - Every tenant-scoped DB session begins a transaction and executes:
     - `SELECT set_config('app.current_organization_id', :org_id, true)`
     - `SELECT set_config('app.current_user_id', :user_id, true)`
     - `SELECT set_config('app.is_super_admin', :is_super, true)`
   - Enforces both **application-level RBAC dependencies** (`require_org_role(...)`) and **PostgreSQL RLS policies** as defense-in-depth.
4. **Crawler & SSRF Defense Layer**:
   - Pre-flight URL & DNS validator resolves A/AAAA records and rejects loopback (`127.0.0.0/8`, `::1`), RFC1918 (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local / cloud metadata (`169.254.0.0/16`, `fe80::/10`), CGNAT (`100.64.0.0/10`), multicast, and reserved ranges.
   - Pins resolved IP / re-validates **every HTTP redirect hop** (never follows blind redirects via `follow_redirects=True`).
   - Enforces configurable max response size (streamed byte cap), request timeout, per-host concurrency, crawl delay, and `robots.txt` directives via an identifiable `User-Agent`.
   - Never bypasses login walls, CAPTCHAs, Cloudflare/anti-bot challenges, or rate-limit blocks.
5. **Deterministic Local Analytics & Scoring Engine (Zero External APIs)**:
   - **NetworkX**: Builds internal link graph (crawl depth, orphan pages, hub pages, broken edge paths) and referring-domain/competitor bipartite overlap graph.
   - **Pandas**: Computes historical backlink velocity, anchor text diversity ratios, follow/nofollow/sponsored/UGC distributions, and competitor gap matrices.
   - **Local NLP (`scikit-learn` TF-IDF cosine similarity + keyword overlap)**: Scores topical relevance between source pages, target pages, and business profiles completely offline.
   - **Transparent Score Formulas**: Outputs normalized component scores, explicit weights, explanation strings, and an `unknown_factors` list whenever source metrics are unavailable—never defaulting missing data to a false zero-quality verdict and never labeling scores as DA/DR/Google scores.
6. **Human-in-the-Loop Submission Manager**:
   - Separates discovery (`opportunities`), form inspection (`submissions.detected_fields_json`), preview generation (`submissions.prepared_payload_json`), explicit approval (`approval_requests`), and execution (`Playwright` or manual submission guidance).
   - Automatic execution is hard-blocked unless: (a) an `approval_requests` row is `approved` by an authorized user, (b) `robots.txt` / target page permits form access, (c) no CAPTCHA/anti-bot/login gate is detected (if detected, status transitions immediately to `needs_manual_action`), and (d) deduplication confirms no existing active/published submission for `(project_id, opportunity_id)`.

---

## 3. Multi-Tenant RBAC & PostgreSQL Row-Level Security (RLS)

### 3.1 Role Matrix

| Capability | Super Admin | Org Owner | Org Admin | SEO Manager | Contributor | Viewer |
|---|:---:|:---:|:---:|:---:|:---:|:---:|
| Platform admin & curated source approval | Yes | - | - | - | - | - |
| Delete org / transfer ownership / billing | Yes | Yes | - | - | - | - |
| Manage org members & roles | Yes | Yes | Yes | - | - | - |
| Create/delete projects & domain verification | Yes | Yes | Yes | Yes | - | - |
| Configure crawl/automation rules & trigger crawls | Yes | Yes | Yes | Yes | - | - |
| Submit manual backlinks & prepare submissions | Yes | Yes | Yes | Yes | Yes | - |
| Approve/reject submission execution | Yes | Yes | Yes | Yes | - | - |
| Export PDF/CSV reports | Yes | Yes | Yes | Yes | Yes | Yes |
| Read-only dashboards & audit views | Yes | Yes | Yes | Yes | Yes | Yes |

### 3.2 RLS Isolation Pattern
- Application connects as a non-superuser role (`linkpilot_app`) with `NOBYPASSRLS` so RLS is strictly enforced even on application bugs.
- Migrations run under a migration owner role (`linkpilot_migrator`) and execute `ALTER TABLE ... ENABLE ROW LEVEL SECURITY; ALTER TABLE ... FORCE ROW LEVEL SECURITY;`.
- Standard policy on every tenant-owned table:
  ```sql
  CREATE POLICY org_isolation_policy ON projects
      USING (
          current_setting('app.is_super_admin', true) = 'true'
          OR organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
      )
      WITH CHECK (
          current_setting('app.is_super_admin', true) = 'true'
          OR organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
      );
  ```

---

## 4. Database ER Diagram & Schema Specification

All 20 required tables from Section 15 (plus `curated_sources`, `refresh_tokens`, `auth_tokens`, and `organization_invitations` to support authentication, token rotation, team invites, and curated source administration without polluting other models) use **UUID primary keys**, **foreign key constraints**, **JSONB extensible metadata**, **explicit indexes** on `organization_id`, `project_id`, `domain`, `source_url`, `target_url`, `status`, and `created_at`, and **uniqueness constraints**.

```mermaid
erDiagram
    users ||--o{ organization_members : belongs_to
    users ||--o{ refresh_tokens : holds
    users ||--o{ auth_tokens : uses
    organizations ||--o{ organization_members : has
    organizations ||--o{ organization_invitations : sends
    organizations ||--o{ projects : owns
    organizations ||--o{ audit_logs : records

    projects ||--o{ project_verifications : verifies
    projects ||--o{ competitors : tracks
    projects ||--o{ crawl_jobs : schedules
    projects ||--o{ crawled_pages : stores
    projects ||--o{ page_links : extracts
    projects ||--o{ referring_domains : aggregates
    projects ||--o{ backlinks : monitors
    projects ||--o{ backlink_history : preserves
    projects ||--o{ opportunities : discovers
    projects ||--o{ submissions : manages
    projects ||--o{ approval_requests : requires
    projects ||--o{ automation_rules : configures
    projects ||--o{ automation_runs : executes
    projects ||--o{ score_snapshots : snapshots
    projects ||--o{ reports : generates

    crawl_jobs ||--o{ crawled_pages : produces
    crawled_pages ||--o{ page_links : contains
    referring_domains ||--o{ backlinks : groups
    backlinks ||--o{ backlink_history : tracks
    curated_sources ||--o{ opportunities : seeds
    opportunities ||--o{ submissions : targets
    submissions ||--o{ approval_requests : gates
    automation_rules ||--o{ automation_runs : triggers

    users {
        uuid id PK
        string email UK
        string password_hash
        string full_name
        boolean is_active
        boolean is_verified
        boolean is_super_admin
        timestamptz last_login_at
        timestamptz created_at
        timestamptz updated_at
    }

    organizations {
        uuid id PK
        string name
        string slug UK
        string plan_tier
        jsonb settings_json
        timestamptz created_at
        timestamptz updated_at
    }

    organization_members {
        uuid id PK
        uuid organization_id FK
        uuid user_id FK
        string role
        timestamptz created_at
    }

    organization_invitations {
        uuid id PK
        uuid organization_id FK
        uuid invited_by_user_id FK
        string email
        string role
        string token_hash UK
        string status
        timestamptz expires_at
        timestamptz accepted_at
        timestamptz created_at
    }

    refresh_tokens {
        uuid id PK
        uuid user_id FK
        uuid token_family_id
        string token_hash UK
        timestamptz expires_at
        timestamptz revoked_at
        string replaced_by_hash
        string user_agent
        string ip_address
        timestamptz created_at
    }

    auth_tokens {
        uuid id PK
        uuid user_id FK
        string token_type
        string token_hash UK
        timestamptz expires_at
        timestamptz used_at
        timestamptz created_at
    }

    projects {
        uuid id PK
        uuid organization_id FK
        uuid created_by_user_id FK
        string name
        string domain
        string normalized_root_url
        string industry
        jsonb business_info_json
        jsonb target_keywords_json
        string verification_status
        boolean monitoring_paused
        jsonb crawl_config_json
        timestamptz last_crawled_at
        timestamptz created_at
        timestamptz updated_at
    }

    project_verifications {
        uuid id PK
        uuid organization_id FK
        uuid project_id FK
        string method
        string token
        string expected_target
        string status
        text failure_reason
        timestamptz last_checked_at
        timestamptz verified_at
        timestamptz created_at
    }

    competitors {
        uuid id PK
        uuid organization_id FK
        uuid project_id FK
        string domain
        string name
        string status
        jsonb metadata_json
        timestamptz last_crawled_at
        timestamptz created_at
    }

    crawl_jobs {
        uuid id PK
        uuid organization_id FK
        uuid project_id FK
        uuid triggered_by_user_id FK
        string job_type
        string status
        string celery_task_id
        int pages_queued
        int pages_crawled
        int issues_found
        jsonb config_json
        jsonb summary_json
        text error_message
        timestamptz started_at
        timestamptz completed_at
        timestamptz created_at
    }

    crawled_pages {
        uuid id PK
        uuid organization_id FK
        uuid project_id FK
        uuid crawl_job_id FK
        text url
        text canonical_url
        int http_status
        jsonb redirect_chain_json
        string title
        text meta_description
        string h1
        jsonb h2_list_json
        jsonb images_missing_alt_json
        string robots_directive
        jsonb structured_data_json
        jsonb issues_json
        int word_count
        int crawl_depth
        jsonb metadata_json
        timestamptz crawled_at
        timestamptz created_at
    }

    page_links {
        uuid id PK
        uuid organization_id FK
        uuid project_id FK
        uuid crawled_page_id FK
        text source_url
        text target_url
        string target_domain
        boolean is_internal
        text anchor_text
        string rel_attributes
        boolean is_nofollow
        boolean is_sponsored
        boolean is_ugc
        int target_http_status
        boolean is_broken
        timestamptz created_at
    }

    referring_domains {
        uuid id PK
        uuid organization_id FK
        uuid project_id FK
        string domain
        int live_links_count
        int broken_links_count
        float relevance_score
        string verification_coverage
        jsonb metadata_json
        timestamptz first_seen_at
        timestamptz last_seen_at
        timestamptz created_at
    }

    backlinks {
        uuid id PK
        uuid organization_id FK
        uuid project_id FK
        uuid referring_domain_id FK
        string source_domain
        text source_url
        text target_url
        text canonical_source_url
        text canonical_target_url
        text anchor_text
        boolean is_follow
        boolean is_sponsored
        boolean is_ugc
        string link_placement
        string discovery_method
        string status
        int source_http_status
        int target_http_status
        text redirect_destination
        float source_relevance
        float quality_score
        jsonb score_breakdown_json
        timestamptz discovered_at
        timestamptz verified_at
        timestamptz last_checked_at
        timestamptz created_at
        timestamptz updated_at
    }

    backlink_history {
        uuid id PK
        uuid organization_id FK
        uuid project_id FK
        uuid backlink_id FK
        string event_type
        string status
        int source_http_status
        int target_http_status
        text anchor_text
        boolean is_follow
        boolean is_sponsored
        boolean is_ugc
        text redirect_destination
        text canonical_url
        jsonb diff_json
        timestamptz checked_at
        timestamptz created_at
    }

    curated_sources {
        uuid id PK
        string domain UK
        text website_url
        string category
        string industry
        text submission_url
        text description
        boolean submission_available
        string verification_status
        decimal estimated_cost
        string cost_currency
        boolean automation_permitted
        jsonb form_hints_json
        boolean is_active
        uuid created_by_user_id FK
        timestamptz last_checked_at
        timestamptz created_at
        timestamptz updated_at
    }

    opportunities {
        uuid id PK
        uuid organization_id FK
        uuid project_id FK
        uuid curated_source_id FK
        string domain
        text website_url
        string category
        string industry
        text submission_url
        text description
        float relevance_score
        float opportunity_score
        jsonb score_breakdown_json
        boolean submission_available
        string verification_status
        decimal estimated_cost
        string discovery_source
        jsonb metadata_json
        timestamptz last_checked_at
        timestamptz created_at
        timestamptz updated_at
    }

    submissions {
        uuid id PK
        uuid organization_id FK
        uuid project_id FK
        uuid opportunity_id FK
        uuid created_by_user_id FK
        string submission_mode
        string status
        text submission_url
        jsonb detected_fields_json
        jsonb prepared_payload_json
        jsonb execution_log_json
        text published_listing_url
        int retry_count
        text error_message
        timestamptz submitted_at
        timestamptz published_at
        timestamptz created_at
        timestamptz updated_at
    }

    approval_requests {
        uuid id PK
        uuid organization_id FK
        uuid project_id FK
        uuid submission_id FK
        uuid requested_by_user_id FK
        uuid reviewed_by_user_id FK
        string status
        text reviewer_notes
        jsonb preview_snapshot_json
        timestamptz reviewed_at
        timestamptz created_at
    }

    automation_rules {
        uuid id PK
        uuid organization_id FK
        uuid project_id FK
        string rule_type
        string schedule_cron
        int interval_hours
        boolean is_enabled
        jsonb config_json
        timestamptz last_run_at
        timestamptz next_run_at
        timestamptz created_at
        timestamptz updated_at
    }

    automation_runs {
        uuid id PK
        uuid organization_id FK
        uuid project_id FK
        uuid automation_rule_id FK
        string celery_task_id
        string lock_key
        string status
        int progress_percent
        jsonb metrics_json
        text error_message
        timestamptz started_at
        timestamptz completed_at
        timestamptz created_at
    }

    score_snapshots {
        uuid id PK
        uuid organization_id FK
        uuid project_id FK
        float seo_health_score
        float backlink_profile_score
        float avg_backlink_quality_score
        float avg_opportunity_score
        int total_backlinks
        int live_backlinks
        int broken_backlinks
        int lost_backlinks
        int referring_domains_count
        jsonb breakdown_json
        jsonb unknown_factors_json
        timestamptz calculated_at
        timestamptz created_at
    }

    reports {
        uuid id PK
        uuid organization_id FK
        uuid project_id FK
        uuid generated_by_user_id FK
        string report_type
        string format
        string status
        text file_path
        jsonb coverage_json
        jsonb summary_json
        timestamptz generated_at
        timestamptz created_at
    }

    audit_logs {
        uuid id PK
        uuid organization_id FK
        uuid project_id FK
        uuid actor_user_id FK
        string action
        string resource_type
        uuid resource_id
        string ip_address
        string user_agent
        jsonb details_json
        timestamptz created_at
    }
```

### 4.1 Key Uniqueness & Indexing Guarantees
- `organization_members`: `UNIQUE(organization_id, user_id)`
- `projects`: `UNIQUE(organization_id, domain)`
- `competitors`: `UNIQUE(project_id, domain)`
- `referring_domains`: `UNIQUE(project_id, domain)`
- `backlinks`: `UNIQUE(project_id, canonical_source_url, canonical_target_url)`
- `opportunities`: `UNIQUE(project_id, domain, submission_url)`
- `submissions`: partial unique index preventing duplicate active/published submissions for `(project_id, opportunity_id)` where `status NOT IN ('rejected', 'failed')`.
- `automation_rules`: `UNIQUE(project_id, rule_type)`
- Explicit B-Tree indexes across `organization_id`, `project_id`, `domain`, `source_url`, `target_url`, `status`, and `created_at` on all relevant tables.

---

## 5. Project Folder Structure

Clean monorepo separating the Python backend, Next.js 16+ frontend, Nginx/Docker infrastructure, and backup/verification scripts:

```text
linkpilot/
├── README.md
├── .env.example
├── docker-compose.yml
├── docker-compose.dev.yml
├── Makefile
├── docs/
│   ├── architecture.md
│   ├── api.md
│   ├── deployment.md
│   └── scoring-methodology.md
├── infra/
│   ├── nginx/
│   │   ├── nginx.conf
│   │   └── conf.d/
│   │       └── linkpilot.conf
│   └── postgres/
│       └── init-roles.sql
├── scripts/
│   ├── backup.sh
│   ├── restore.sh
│   ├── migrate.sh
│   └── seed_curated_sources.py
├── backend/
│   ├── pyproject.toml
│   ├── Dockerfile
│   ├── alembic.ini
│   ├── alembic/
│   │   ├── env.py
│   │   ├── script.py.mako
│   │   └── versions/
│   ├── app/
│   │   ├── __init__.py
│   │   ├── main.py
│   │   ├── core/
│   │   │   ├── config.py
│   │   │   ├── logging.py
│   │   │   ├── security.py          # Argon2/bcrypt, JWT, token hashing
│   │   │   ├── rate_limit.py        # Redis sliding-window rate limiter
│   │   │   └── ssrf.py              # URL/DNS/IP/redirect SSRF defense
│   │   ├── db/
│   │   │   ├── base.py
│   │   │   ├── session.py           # Async & sync SQLAlchemy + RLS context
│   │   │   └── models/
│   │   │       ├── __init__.py
│   │   │       ├── auth.py          # users, refresh_tokens, auth_tokens
│   │   │       ├── tenant.py        # organizations, members, invitations, audit_logs
│   │   │       ├── project.py       # projects, project_verifications, competitors
│   │   │       ├── crawl.py         # crawl_jobs, crawled_pages, page_links
│   │   │       ├── backlink.py      # referring_domains, backlinks, backlink_history
│   │   │       ├── opportunity.py   # curated_sources, opportunities
│   │   │       ├── submission.py    # submissions, approval_requests
│   │   │       ├── automation.py    # automation_rules, automation_runs
│   │   │       └── reporting.py     # score_snapshots, reports
│   │   ├── schemas/                 # Pydantic v2 request/response schemas
│   │   ├── api/
│   │   │   ├── deps.py              # Auth, org context, RBAC, RLS session deps
│   │   │   └── v1/
│   │   │       ├── router.py
│   │   │       ├── auth.py
│   │   │       ├── organizations.py
│   │   │       ├── projects.py
│   │   │       ├── crawl.py
│   │   │       ├── audit.py
│   │   │       ├── backlinks.py
│   │   │       ├── discovery.py
│   │   │       ├── opportunities.py
│   │   │       ├── submissions.py
│   │   │       ├── monitoring.py
│   │   │       ├── scoring.py
│   │   │       ├── competitors.py
│   │   │       ├── automation.py
│   │   │       ├── reports.py
│   │   │       └── admin.py
│   │   ├── services/
│   │   │   ├── verification.py      # DNS TXT, HTML file, meta tag checks
│   │   │   ├── crawler/
│   │   │   │   ├── robots.py        # robots.txt fetch & cache
│   │   │   │   ├── sitemap.py       # sitemap.xml & sitemapindex parser
│   │   │   │   ├── fetcher.py       # Safe HTTPX + Scrapy adapter
│   │   │   │   ├── parser.py        # BeautifulSoup + lxml SEO extraction
│   │   │   │   └── auditor.py       # Technical SEO issue detector
│   │   │   ├── discovery/
│   │   │   │   ├── engine.py        # Curated, public crawl, competitor, manual
│   │   │   │   ├── canonical.py     # URL normalization & deduplication
│   │   │   │   └── monitor.py       # Link check & immutable history append
│   │   │   ├── opportunities/
│   │   │   │   ├── finder.py        # Public submission page verification
│   │   │   │   └── nlp.py           # Local TF-IDF relevance (no remote AI)
│   │   │   ├── submissions/
│   │   │   │   ├── inspector.py     # Form field discovery
│   │   │   │   ├── playwright_runner.py # Approved form autofill & submission
│   │   │   │   └── workflow.py      # Approval gates & status machine
│   │   │   ├── scoring/
│   │   │   │   ├── quality.py       # Backlink Quality Score
│   │   │   │   ├── profile.py       # Backlink Profile Score
│   │   │   │   ├── opportunity.py   # Opportunity Score
│   │   │   │   └── graph.py         # NetworkX & Pandas analytics
│   │   │   └── reporting/
│   │   │       ├── pdf.py           # PDF generation
│   │   │       └── csv_export.py    # Streaming CSV generation
│   │   └── workers/
│   │       ├── celery_app.py
│   │       ├── locks.py             # Redis distributed task locks
│   │       ├── schedules.py         # Celery Beat periodic schedules
│   │       └── tasks/
│   │           ├── crawl_tasks.py
│   │           ├── discovery_tasks.py
│   │           ├── monitoring_tasks.py
│   │           ├── submission_tasks.py
│   │           ├── scoring_tasks.py
│   │           └── report_tasks.py
│   └── tests/
│       ├── conftest.py
│       ├── test_auth.py
│       ├── test_tenant_rls.py
│       ├── test_permissions.py
│       ├── test_verification.py
│       ├── test_ssrf_and_robots.py
│       ├── test_sitemap_and_crawler.py
│       ├── test_backlinks_dedup_history.py
│       ├── test_scoring.py
│       ├── test_submissions_approval.py
│       └── test_scheduler.py
└── frontend/
    ├── package.json
    ├── Dockerfile
    ├── next.config.ts
    ├── playwright.config.ts
    ├── src/
    │   ├── proxy.ts                 # Next.js 16 route protection proxy
    │   ├── app/
    │   │   ├── (auth)/
    │   │   │   ├── login/page.tsx
    │   │   │   ├── register/page.tsx
    │   │   │   ├── verify-email/page.tsx
    │   │   │   ├── forgot-password/page.tsx
    │   │   │   └── reset-password/page.tsx
    │   │   └── (dashboard)/
    │   │       ├── layout.tsx       # 11-item Sidebar + Org/Project Switcher + Theme
    │   │       ├── overview/page.tsx
    │   │       ├── websites/page.tsx
    │   │       ├── seo-audit/page.tsx
    │   │       ├── backlinks/page.tsx
    │   │       ├── referring-domains/page.tsx
    │   │       ├── opportunities/page.tsx
    │   │       ├── competitors/page.tsx
    │   │       ├── submissions/page.tsx
    │   │       ├── automation/page.tsx
    │   │       ├── reports/page.tsx
    │   │       ├── settings/page.tsx
    │   │       └── admin/page.tsx   # Super Admin curated sources & platform view
    │   ├── components/
    │   │   ├── ui/                  # shadcn/ui primitives
    │   │   ├── layout/              # Sidebar, Header, ThemeToggle, OrgSwitcher
    │   │   ├── charts/              # Recharts components
    │   │   └── modules/             # Feature components per view
    │   ├── lib/
    │   │   ├── api-client.ts        # Typed fetch + token refresh interceptor
    │   │   ├── query-client.ts
    │   │   └── validators/          # Zod schemas matching FastAPI Pydantic
    │   └── tests/e2e/               # Playwright E2E tests
```

---

## 6. REST API Specification (`/api/v1`)

### 6.1 Global Conventions
- **Base path**: `/api/v1` (plus `/health` and `/ready` for Docker/Nginx probes).
- **Pagination**: `?page=1&page_size=25` (max `100`) returning `{ "items": [...], "total": int, "page": int, "page_size": int, "pages": int }`.
- **Sorting & Filtering**: `?sort_by=created_at&sort_dir=desc` + resource-specific filters (`status`, `search`, `domain`, `project_id`).
- **Tenant header**: `X-Organization-Id: <uuid>` (validated against `organization_members` + injected into PostgreSQL RLS session).
- **Error Envelope**: `{ "error": { "code": "...", "message": "...", "details": [...] }, "request_id": "..." }`.

### 6.2 Endpoints by Module

#### `/api/v1/auth`
- `POST /register` — Register user (+ optional initial organization), hash password, emit email verification token.
- `POST /login` — Verify credentials, return JWT access token + set rotating refresh token.
- `POST /refresh` — Rotate refresh token (with token-family revocation on reuse detection).
- `POST /logout` — Revoke current refresh token family.
- `POST /verify-email` — Consume verification token and mark user verified.
- `POST /resend-verification` — Re-issue verification token (rate-limited).
- `POST /forgot-password` — Issue password reset token (constant-time response).
- `POST /reset-password` — Validate token, update password hash, revoke all active refresh tokens.
- `GET /me` — Current authenticated user + memberships.

#### `/api/v1/organizations`
- `GET /` — List organizations the user belongs to.
- `POST /` — Create organization (creator becomes `organization_owner`).
- `GET /{org_id}` — Get organization details.
- `PATCH /{org_id}` — Update organization name/settings (`organization_owner`, `organization_admin`).
- `GET /{org_id}/members` — List members.
- `POST /{org_id}/invitations` — Invite member with role (`organization_owner`, `organization_admin`).
- `POST /invitations/{token}/accept` — Accept invitation.
- `PATCH /{org_id}/members/{member_id}` — Update member role.
- `DELETE /{org_id}/members/{member_id}` — Remove member.

#### `/api/v1/projects`
- `GET /` — List org projects (paginated, filterable).
- `POST /` — Create website project (domain normalized, initial verification challenges generated).
- `GET /{project_id}` — Get project details, verification status, summary KPIs.
- `PATCH /{project_id}` — Update website name, industry, business info, keywords, crawl config, pause/resume monitoring.
- `DELETE /{project_id}` — Delete project and cascade/audit-log.
- `GET /{project_id}/verification` — Retrieve DNS TXT, HTML file, and meta tag tokens/instructions.
- `POST /{project_id}/verification/check` — Run live DNS TXT / HTTP file / HTML meta tag verification.

#### `/api/v1/crawl`
- `POST /projects/{project_id}/jobs` — Enqueue crawl job (requires verified domain ownership unless explicitly flagged public discovery workflow; deduplicated via Redis lock).
- `GET /projects/{project_id}/jobs` — List crawl jobs.
- `GET /jobs/{job_id}` — Get crawl job status/progress/summary.
- `POST /jobs/{job_id}/cancel` — Cancel running/queued crawl job.
- `GET /projects/{project_id}/pages` — List crawled pages (filter by status, issue type, depth).
- `GET /projects/{project_id}/pages/{page_id}` — Page metadata + extracted internal/external `page_links`.

#### `/api/v1/audit`
- `GET /projects/{project_id}/summary` — Technical SEO audit metrics, issue counts by category, crawl coverage & last crawl timestamp.
- `GET /projects/{project_id}/issues` — Paginated list of detected issues (missing/duplicate title or description, missing H1, missing alt, broken internal/external links, redirect chains, canonical/sitemap/robots issues).
- `GET /projects/{project_id}/internal-graph` — NetworkX internal link graph stats (depth distribution, orphan pages, top linked pages).

#### `/api/v1/backlinks`
- `GET /projects/{project_id}` — List discovered/submitted backlinks (filter by status, rel attributes, domain, discovery method, search).
- `POST /projects/{project_id}/manual` — Submit known backlink URLs (single or batch CSV) and enqueue verification.
- `GET /projects/{project_id}/{backlink_id}` — Backlink detail + scoring breakdown.
- `GET /projects/{project_id}/{backlink_id}/history` — Immutable `backlink_history` timeline.
- `GET /projects/{project_id}/referring-domains` — Aggregated `referring_domains` with live/broken counts, relevance, and discovery coverage.
- `DELETE /projects/{project_id}/{backlink_id}` — Archive/remove active tracking (preserving audit/history compliance or soft-archiving as required).

#### `/api/v1/discovery`
- `POST /projects/{project_id}/run` — Trigger backlink discovery job (`curated`, `public_web`, `competitor_gap`, or `all`).
- `GET /projects/{project_id}/coverage` — Transparent discovery coverage report (sources checked, last crawl timestamps, explicit scope disclaimer).

#### `/api/v1/opportunities`
- `GET /projects/{project_id}` — List discovered opportunities with `opportunity_score`, relevance, category, cost, availability, verification status.
- `POST /projects/{project_id}/discover` — Trigger opportunity discovery & verification crawl against curated sources and public resource pages.
- `GET /projects/{project_id}/{opportunity_id}` — Opportunity detail + score explanation.
- `POST /projects/{project_id}/{opportunity_id}/recheck` — Re-verify submission URL availability and robots/form accessibility.

#### `/api/v1/submissions`
- `GET /projects/{project_id}` — List submissions by status (`discovered` .. `needs_manual_action`).
- `POST /projects/{project_id}` — Create submission draft from an opportunity + inspect target submission form.
- `GET /projects/{project_id}/{submission_id}` — Submission details, detected form fields, prepared autofill payload preview, execution log.
- `POST /projects/{project_id}/{submission_id}/request-approval` — Create `approval_requests` item and move to `pending_review`.
- `POST /projects/{project_id}/{submission_id}/approve` — Approve (`seo_manager`+) and optionally trigger permitted execution.
- `POST /projects/{project_id}/{submission_id}/reject` — Reject with reviewer notes.
- `POST /projects/{project_id}/{submission_id}/execute` — Execute approved submission via Playwright (blocks if CAPTCHA/auth/anti-bot detected -> `needs_manual_action`).
- `POST /projects/{project_id}/{submission_id}/mark-manual` — Record user-completed manual submission + enqueue live listing verification.

#### `/api/v1/monitoring`
- `POST /projects/{project_id}/check-now` — Enqueue monitoring pass for all tracked backlinks (or single `backlink_id`).
- `GET /projects/{project_id}/events` — Recent backlink status changes (`new`, `lost`, `broken`, `anchor_changed`, `rel_changed`, `redirected`, `unavailable`).

#### `/api/v1/scoring`
- `GET /projects/{project_id}/overview` — Latest `score_snapshots` (SEO Health, Backlink Profile Score, Avg Quality, Avg Opportunity) with full factor weights, explanations, and `unknown_factors`.
- `GET /projects/{project_id}/history` — Historical score time series for dashboard charts.
- `POST /projects/{project_id}/recalculate` — Enqueue deterministic score recalculation.

#### `/api/v1/competitors`
- `GET /projects/{project_id}` — List tracked competitors.
- `POST /projects/{project_id}` — Add competitor domain.
- `DELETE /projects/{project_id}/{competitor_id}` — Remove competitor.
- `POST /projects/{project_id}/{competitor_id}/crawl` — Crawl permitted competitor public outbound links.
- `GET /projects/{project_id}/comparison` — Shared vs unique referring domains, anchor distribution comparison, and observed-vs-unknown gap table.

#### `/api/v1/automation`
- `GET /projects/{project_id}/rules` — List automation rules (weekly crawl, 3-day monitor, weekly opportunity discovery, weekly broken-link detection, score recalculation, monthly PDF report).
- `PUT /projects/{project_id}/rules/{rule_type}` — Configure schedule/interval/enable state.
- `POST /projects/{project_id}/rules/{rule_type}/trigger` — Manual run trigger with Redis deduplication lock.
- `GET /projects/{project_id}/runs` — Execution history, status, progress, errors.
- `POST /runs/{run_id}/cancel` — Cancel an active automation run.

#### `/api/v1/reports`
- `GET /projects/{project_id}` — List generated reports.
- `POST /projects/{project_id}/generate` — Enqueue PDF or CSV report generation.
- `GET /projects/{project_id}/{report_id}/download` — Authorized streaming download of generated PDF/CSV (preventing path traversal).

#### `/api/v1/admin`
- `GET /curated-sources` — List/filter curated directory & publication database (`super_admin`).
- `POST /curated-sources` — Create curated source (`super_admin`).
- `PATCH /curated-sources/{source_id}` — Edit/approve/deactivate curated source (`super_admin`).
- `DELETE /curated-sources/{source_id}` — Delete curated source (`super_admin`).
- `GET /audit-logs` — Platform/org security & action audit log explorer.
- `GET /system-health` — Postgres, Redis, Celery worker heartbeat, queue depth (`super_admin`).

---

## 7. Phased Development Roadmap

| Phase | Scope & Key Deliverables | Verification Gate |
|---|---|---|
| **Phase 1: Core Platform, Auth & Multi-Tenant Foundation** | Monorepo layout (`backend/`, `frontend/`, `infra/`), PostgreSQL schema (all 20+ tables) & Alembic migrations + RLS policies, FastAPI auth (register, login, logout, JWT, refresh rotation, email verification, password reset), Org & RBAC management, Website project CRUD + DNS TXT / HTML file / Meta tag domain verification, Protected Next.js 16 shell (`proxy.ts`, login/register/websites/settings pages). | Run Alembic migrations on PostgreSQL; pytest suite for auth, refresh rotation, RBAC, RLS isolation, and domain verification. |
| **Phase 2: SSRF-Safe Crawler & Technical SEO Audit** | SSRF guard (DNS resolution + redirect hop IP check), `robots.txt` parser, `sitemap.xml`/index parser, HTTPX/Scrapy async crawl worker, BeautifulSoup/lxml extraction (`crawled_pages`, `page_links`), technical issue detection, SEO Audit API + UI. | Crawl local test HTTP server + redirect/private-IP SSRF traps; pytest for URL validation, robots.txt, sitemap, extraction. |
| **Phase 3: Backlink Discovery, Verification & History** | Canonical URL normalization, duplicate detection, manual backlink import & check, public crawl & curated source discovery, competitor outbound link discovery, immutable `backlink_history`, Referring Domains aggregation, Backlinks & Referring Domains UI. | Pytest for deduplication, status/rel/anchor diffing, and immutable `backlink_history` retention when links disappear. |
| **Phase 4: Opportunity Finder, Curated Sources & Competitor Analysis** | Seeded local `curated_sources` database + `/api/v1/admin` CRUD UI, submission page verifier, local TF-IDF relevance scorer (`scikit-learn`), competitor domain crawler & comparison matrix/charts, Opportunities & Competitors UI. | Verify zero external AI/SEO API calls; pytest for local relevance scoring, curated source verification, and competitor diffing. |
| **Phase 5: Submission Automation & Human Approval** | Form field inspector, autofill payload previewer, `approval_requests` workflow, Playwright form execution (strictly blocked on CAPTCHA/auth/anti-bot -> `needs_manual_action`), duplicate listing guard, live listing publication check, Submissions UI. | Test form inspection & approval gates against local test forms and CAPTCHA-gated mock pages; verify unapproved execution fails. |
| **Phase 6: Deterministic Scoring Engine & Automation Scheduler** | Backlink Quality Score, Profile Score, Opportunity Score (with explicit `unknown` factor tracking), NetworkX/Pandas graph analytics, Celery Beat schedules (weekly crawl/discovery/broken-link, 3-day monitor, monthly PDF), Redis locks, Automation UI. | Pytest for exact score weights, unknown-factor handling, duplicate-job lock prevention, and retry/cancellation behavior. |
| **Phase 7: Full Dashboard Analytics, Reports & SaaS Admin** | Complete 11-module frontend (Overview KPIs + Recharts visualizations connected solely to PostgreSQL), downloadable PDF & CSV reports with coverage timestamps, Super Admin panel. | Verify all dashboard metrics reflect real DB records; download & inspect generated PDF and CSV reports. |
| **Phase 8: Security Hardening, Performance & Production Deployment** | Full Docker Compose stack (`frontend`, `backend`, `postgres`, `redis`, `celery-worker`, `celery-beat`, `nginx`), `.env.example`, backup/restore scripts, security audit & rate-limit tests, Playwright E2E suite, documentation updates. | `docker compose up --build`, health checks, full pytest + Playwright E2E pass. |
