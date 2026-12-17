.PHONY: migrate backend-test backend-lint frontend-check up down logs

migrate:
	./scripts/migrate.sh

backend-lint:
	cd backend && .venv/bin/ruff check app tests

backend-test:
	cd backend && .venv/bin/pytest -v

frontend-check:
	cd frontend && npm run typecheck && npm run lint && npm run build

up:
	cp -n .env.example .env || true
	docker compose up --build -d

down:
	docker compose down

logs:
	docker compose logs -f
