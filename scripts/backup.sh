#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="${1:-./backups}"
TIMESTAMP="$(date -u +%Y%m%d_%H%M%S)"
mkdir -p "${BACKUP_DIR}"
OUT_FILE="${BACKUP_DIR}/linkpilot_${TIMESTAMP}.sql.gz"

echo "Creating PostgreSQL backup at ${OUT_FILE}..."
docker compose exec -T postgres pg_dump -U "${POSTGRES_USER:-linkpilot_admin}" "${POSTGRES_DB:-linkpilot}" | gzip > "${OUT_FILE}"
echo "Backup completed: ${OUT_FILE}"
