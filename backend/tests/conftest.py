import os

import pytest

from app.core.config import get_settings
from app.core.rate_limit import rate_limiter
from app.services.email import email_dispatcher

os.environ.setdefault("APP_ENV", "test")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-with-more-than-thirty-two-bytes-12345")


@pytest.fixture(autouse=True)
def reset_test_state():
    get_settings.cache_clear()
    rate_limiter.reset_local()
    email_dispatcher.clear_outbox()
    yield
    rate_limiter.reset_local()
    email_dispatcher.clear_outbox()
