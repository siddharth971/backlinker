-- Create dedicated non-superuser application role so PostgreSQL Row-Level Security
-- (NOBYPASSRLS) is strictly enforced on all tenant-scoped tables.
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'linkpilot_app') THEN
        CREATE ROLE linkpilot_app WITH LOGIN PASSWORD 'linkpilot_app_dev_password' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO linkpilot_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO linkpilot_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO linkpilot_app;
