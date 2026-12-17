from __future__ import annotations

from contextlib import contextmanager
from uuid import uuid4

import redis

from app.core.config import get_settings


class RedisTaskLock:
    """Distributed Redis lock preventing duplicate concurrent Celery tasks."""

    def __init__(self, key: str, ttl_seconds: int = 1800) -> None:
        self.key = key
        self.ttl_seconds = ttl_seconds
        self.token = str(uuid4())
        self._client: redis.Redis | None = None
        self.acquired = False

    def acquire(self) -> bool:
        settings = get_settings()
        try:
            self._client = redis.from_url(settings.redis_url, decode_responses=True)
            self.acquired = bool(
                self._client.set(self.key, self.token, nx=True, ex=self.ttl_seconds)
            )
            return self.acquired
        except (redis.RedisError, OSError):
            # In environments without Redis, allow task execution rather than silent drop
            self.acquired = True
            self._client = None
            return True

    def release(self) -> None:
        if self._client is not None and self.acquired:
            try:
                current = self._client.get(self.key)
                if current == self.token:
                    self._client.delete(self.key)
            except (redis.RedisError, OSError):
                pass
            finally:
                self._client.close()
                self._client = None
        self.acquired = False


@contextmanager
def task_lock(key: str, ttl_seconds: int = 1800):
    lock = RedisTaskLock(key, ttl_seconds=ttl_seconds)
    acquired = lock.acquire()
    try:
        yield acquired
    finally:
        lock.release()
