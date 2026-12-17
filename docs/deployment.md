# LinkPilot Deployment & Operations Guide

## 1. Production Environment Variables

Copy `.env.example` to `.env` and replace all development credentials before running in production:

- `APP_ENV=production`
- `JWT_SECRET_KEY`: Generate with `openssl rand -hex 32` (minimum 32 characters; startup fails in production if default secret is left unchanged).
- `COOKIE_SECURE=true` (when served over HTTPS).
- `POSTGRES_PASSWORD` & `POSTGRES_APP_PASSWORD`: Use strong unique passwords.
- `SSRF_ALLOW_PRIVATE_NETWORK=false`: Must remain `false` in production.

## 2. Database Role & RLS Setup

`infra/postgres/init-roles.sql` creates a non-superuser role `linkpilot_app` (`NOBYPASSRLS`).
- `migrator` runs `alembic upgrade head` using `linkpilot_admin` so tables, indexes, and RLS policies are owned cleanly.
- `backend`, `celery_worker`, and `celery_beat` connect as `linkpilot_app`, ensuring PostgreSQL enforces Row-Level Security on every query.

If you deploy against an external managed PostgreSQL database:
1. Run `infra/postgres/init-roles.sql` once as DB admin.
2. Run `alembic upgrade head` using `DATABASE_SYNC_URL`.
3. Grant DML privileges if tables were created outside default privileges:
   ```sql
   GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO linkpilot_app;
   ```

## 3. Running & Health Checks

```bash
docker compose up --build -d
docker compose ps
curl -fsS http://localhost/health
curl -fsS http://localhost/ready
```

## 4. Backup & Restore

- Backup: `./scripts/backup.sh ./backups`
- Restore: `./scripts/restore.sh ./backups/linkpilot_YYYYMMDD_HHMMSS.sql.gz`
