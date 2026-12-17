from __future__ import annotations

from celery import Celery
from celery.schedules import crontab

from app.core.config import get_settings

settings = get_settings()

celery_app = Celery(
    "linkpilot",
    broker=settings.celery_broker_url,
    backend=settings.celery_result_backend,
    include=[
        "app.workers.tasks.crawl_tasks",
        "app.workers.tasks.discovery_tasks",
    ],
)

celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
    task_track_started=True,
    task_acks_late=True,
    worker_prefetch_multiplier=1,
    beat_schedule={
        "heartbeat-check": {
            "task": "app.workers.celery_app.worker_heartbeat",
            "schedule": crontab(minute="*/15"),
        }
    },
)


@celery_app.task(name="app.workers.celery_app.worker_heartbeat")
def worker_heartbeat() -> dict[str, str]:
    """Liveness heartbeat executed by Celery workers."""
    return {"status": "alive"}
