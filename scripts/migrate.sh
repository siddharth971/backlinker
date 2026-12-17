#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

cd "${ROOT_DIR}/backend"
if [ -x ".venv/bin/alembic" ]; then
    .venv/bin/alembic upgrade head
else
    alembic upgrade head
fi
