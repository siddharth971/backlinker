from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from uuid import UUID

from app.db.models.crawl import CrawlJob
from app.db.session import apply_rls_context, get_session_factory
from app.workers.celery_app import celery_app
from app.workers.locks import task_lock


async def _execute_public_discovery_async(job_id: UUID, organization_id: UUID) -> None:
    from app.services.discovery.public_crawler import run_public_discovery_job_in_db

    factory = get_session_factory()
    async with factory() as session:
        await apply_rls_context(
            session,
            organization_id=organization_id,
            is_super_admin=True,
        )
        await run_public_discovery_job_in_db(session, job_id=job_id)


async def _mark_discovery_failed_async(job_id: UUID, organization_id: UUID, reason: str) -> None:
    factory = get_session_factory()
    async with factory() as session:
        await apply_rls_context(
            session,
            organization_id=organization_id,
            is_super_admin=True,
        )
        job = await session.get(CrawlJob, job_id)
        if job is not None and job.status in {"queued", "running"}:
            job.status = "failed"
            job.error_message = reason
            job.completed_at = datetime.now(UTC)
            await session.commit()


@celery_app.task(
    name="app.workers.tasks.discovery_tasks.run_public_discovery_task",
    bind=True,
    max_retries=1,
    default_retry_delay=15,
)
def run_public_discovery_task(self, job_id: str, project_id: str, organization_id: str) -> dict:
    lock_key = f"lock:discovery:{project_id}"
    with task_lock(lock_key, ttl_seconds=3600) as acquired:
        if not acquired:
            asyncio.run(
                _mark_discovery_failed_async(
                    UUID(job_id),
                    UUID(organization_id),
                    "Skipped because a public discovery job is already running for this project.",
                )
            )
            return {"status": "skipped_duplicate_lock", "job_id": job_id}
        try:
            asyncio.run(_execute_public_discovery_async(UUID(job_id), UUID(organization_id)))
            return {"status": "completed", "job_id": job_id}
        except Exception as exc:
            if self.request.retries >= self.max_retries:
                asyncio.run(
                    _mark_discovery_failed_async(UUID(job_id), UUID(organization_id), str(exc))
                )
                return {"status": "failed", "job_id": job_id, "error": str(exc)}
            raise self.retry(exc=exc) from exc
