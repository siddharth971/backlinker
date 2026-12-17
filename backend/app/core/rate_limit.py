from __future__ import annotations

import time
from collections import defaultdict, deque
from threading import Lock

import redis.asyncio as aioredis
from fastapi import Request, status

from app.core.config import get_settings
from app.core.exceptions import AppError
from app.core.logging import get_logger

logger = get_logger(__name__)


class RateLimiter:
    """Sliding-window rate limiter backed by Redis with safe local fallback for tests."""

    def __init__(self) -> None:
        self._redis: aioredis.Redis | None = None
        self._local_windows: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def _get_redis(self) -> aioredis.Redis | None:
        settings = get_settings()
        if settings.app_env == "test":
            return None
        if self._redis is None:
            self._redis = aioredis.from_url(settings.redis_url, decode_responses=True)
        return self._redis

    async def check(self, key: str, limit: int, window_seconds: int = 60) -> None:
        now = time.time()
        redis_client = self._get_redis()
        if redis_client is not None:
            try:
                pipe = redis_client.pipeline()
                member = f"{now:.6f}"
                pipe.zremrangebyscore(key, 0, now - window_seconds)
                pipe.zadd(key, {member: now})
                pipe.zcard(key)
                pipe.expire(key, window_seconds)
                _, _, count, _ = await pipe.execute()
                if int(count) > limit:
                    raise AppError(
                        code="rate_limit_exceeded",
                        message="Too many requests. Please wait before retrying.",
                        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    )
                return
            except AppError:
                raise
            except (aioredis.RedisError, OSError) as exc:
                logger.warning("redis_rate_limiter_fallback", error=str(exc))

        with self._lock:
            window = self._local_windows[key]
            cutoff = now - window_seconds
            while window and window[0] < cutoff:
                window.popleft()
            if len(window) >= limit:
                raise AppError(
                    code="rate_limit_exceeded",
                    message="Too many requests. Please wait before retrying.",
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                )
            window.append(now)

    def reset_local(self) -> None:
        with self._lock:
            self._local_windows.clear()


rate_limiter = RateLimiter()


def rate_limit_dependency(bucket: str, limit: int | None = None, window_seconds: int = 60):
    async def _dependency(request: Request) -> None:
        settings = get_settings()
        effective_limit = limit or settings.rate_limit_auth_per_minute
        client_ip = request.client.host if request.client else "unknown"
        key = f"rl:{bucket}:{client_ip}"
        await rate_limiter.check(key=key, limit=effective_limit, window_seconds=window_seconds)

    return _dependency
