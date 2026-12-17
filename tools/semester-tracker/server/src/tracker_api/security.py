"""Bearer-token auth with constant-time comparison and per-IP throttling of failed attempts."""

import hashlib
import hmac
import logging
import threading
import time
from collections import deque

from fastapi import Request

from .errors import ApiError

log = logging.getLogger(__name__)


class FailedAuthLimiter:
    """Sliding window of failed attempts per client IP (in memory: one API process, one user)."""

    def __init__(self, max_failures: int, window_s: int, max_tracked: int = 10_000) -> None:
        self.max_failures = max_failures
        self.window_s = window_s
        self.max_tracked = max_tracked
        self._failures: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def _prune(self, key: str, now: float) -> deque[float]:
        q = self._failures.setdefault(key, deque())
        while q and q[0] <= now - self.window_s:
            q.popleft()
        return q

    def retry_after(self, key: str) -> int | None:
        """Seconds until the next attempt is allowed, or None if not blocked."""
        now = time.monotonic()
        with self._lock:
            q = self._prune(key, now)
            if len(q) >= self.max_failures:
                return max(1, int(q[0] + self.window_s - now) + 1)
            return None

    def record_failure(self, key: str) -> None:
        now = time.monotonic()
        with self._lock:
            if len(self._failures) >= self.max_tracked and key not in self._failures:
                # Bound memory: drop entries whose window has passed, else the oldest one.
                for k in [k for k, q in self._failures.items() if not q or q[-1] <= now - self.window_s]:
                    del self._failures[k]
                if len(self._failures) >= self.max_tracked:
                    del self._failures[next(iter(self._failures))]
            self._prune(key, now).append(now)

    def reset(self, key: str) -> None:
        with self._lock:
            self._failures.pop(key, None)


class TokenAuth:
    """FastAPI dependency: requires `Authorization: Bearer <API_TOKEN>`."""

    def __init__(self, token: str, limiter: FailedAuthLimiter) -> None:
        # Compare digests: constant time and independent of the token length.
        self._digest = hashlib.sha256(token.encode()).digest()
        self.limiter = limiter

    def __call__(self, request: Request) -> None:
        client = request.client.host if request.client else "unknown"
        if (wait := self.limiter.retry_after(client)) is not None:
            log.warning("auth throttled", extra={"client": client, "retry_after_s": wait})
            raise ApiError(
                429,
                "too_many_attempts",
                "Zu viele fehlgeschlagene Anmeldungen. Später erneut versuchen.",
                headers={"Retry-After": str(wait)},
            )
        scheme, _, presented = request.headers.get("authorization", "").partition(" ")
        ok = scheme.lower() == "bearer" and hmac.compare_digest(
            hashlib.sha256(presented.strip().encode()).digest(), self._digest
        )
        if not ok:
            self.limiter.record_failure(client)
            log.warning("auth failed", extra={"client": client, "reason": "missing" if not presented else "invalid"})
            raise ApiError(
                401, "unauthorized", "Token fehlt oder ist ungültig.", headers={"WWW-Authenticate": "Bearer"}
            )
        self.limiter.reset(client)
