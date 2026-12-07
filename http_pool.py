"""Thread-safe HTTP/1.1 Keep-Alive connection pool, gzip decompression, and circuit breaker (stdlib only)."""

import gzip
import http.client
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import deque

DEFAULT_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130 Safari/537.36"
MAX_IDLE_PER_HOST = 16
MAX_IDLE_AGE = 45.0
MAX_REDIRECTS = 3

_DEFAULT_SSL = ssl.create_default_context()
_POOL_LOCK = threading.Lock()
_POOLS = {}  # (scheme, host, port, ctx_id) -> deque[(conn, last_used_monotonic)]

_RETRYABLE = (
    http.client.RemoteDisconnected,
    http.client.BadStatusLine,
    http.client.CannotSendRequest,
    BrokenPipeError,
    ConnectionResetError,
    TimeoutError,
    OSError,
)


class CircuitBreaker:
    """Thread-safe per-key failure backoff / circuit breaker."""

    def __init__(self):
        self._lock = threading.Lock()
        self._open_until = {}

    def is_open(self, key):
        now = time.monotonic()
        with self._lock:
            until = self._open_until.get(key)
            if until is None:
                return False
            if now >= until:
                del self._open_until[key]
                return False
            return True

    def record_failure(self, key, cooldown=60.0):
        until = time.monotonic() + max(0.0, float(cooldown))
        with self._lock:
            self._open_until[key] = until

    def record_success(self, key):
        with self._lock:
            self._open_until.pop(key, None)

    def reset(self, key=None):
        with self._lock:
            if key is None:
                self._open_until.clear()
            else:
                self._open_until.pop(key, None)


def _decode_body(raw, content_encoding):
    if content_encoding and "gzip" in content_encoding.lower():
        try:
            return gzip.decompress(raw)
        except OSError:
            return raw
    return raw


def _checkout(key, scheme, host, port, timeout, ssl_context):
    now = time.monotonic()
    with _POOL_LOCK:
        dq = _POOLS.get(key)
        while dq:
            conn, ts = dq.pop()
            if now - ts <= MAX_IDLE_AGE and conn.sock is not None:
                conn.timeout = timeout
                return conn, True
            try:
                conn.close()
            except Exception:  # noqa: BLE001
                pass
    if scheme == "https":
        ctx = ssl_context or _DEFAULT_SSL
        return http.client.HTTPSConnection(host, port, timeout=timeout, context=ctx), False
    return http.client.HTTPConnection(host, port, timeout=timeout), False


def _checkin(key, conn):
    if conn is None or conn.sock is None:
        return
    now = time.monotonic()
    with _POOL_LOCK:
        dq = _POOLS.setdefault(key, deque())
        while len(dq) >= MAX_IDLE_PER_HOST:
            old, _ = dq.popleft()
            try:
                old.close()
            except Exception:  # noqa: BLE001
                pass
        dq.append((conn, now))


def _close_quiet(conn):
    if conn is not None:
        try:
            conn.close()
        except Exception:  # noqa: BLE001
            pass


def _urlopen_bytes(url, headers, timeout, ssl_context):
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout, context=ssl_context) as resp:
        raw = resp.read()
        encoding = resp.headers.get("Content-Encoding") if resp.headers else None
    return _decode_body(raw, encoding)


def _request_once(url, req_headers, timeout, ssl_context):
    parts = urllib.parse.urlsplit(url)
    scheme = parts.scheme.lower()
    if scheme not in ("http", "https") or not parts.hostname:
        raise ValueError(f"Unsupported URL: {url}")
    host = parts.hostname
    port = parts.port or (443 if scheme == "https" else 80)
    path = urllib.parse.urlunsplit(("", "", parts.path or "/", parts.query, ""))
    ctx_id = id(ssl_context) if ssl_context is not None else 0
    pool_key = (scheme, host, port, ctx_id)
    host_header = parts.netloc

    send_headers = {
        "Host": host_header,
        "Accept-Encoding": "gzip",
        "Connection": "keep-alive",
    }
    send_headers.update(req_headers)

    for attempt in range(2):
        conn, reused = _checkout(pool_key, scheme, host, port, timeout, ssl_context)
        try:
            conn.request("GET", path, headers=send_headers)
            resp = conn.getresponse()
            raw = resp.read()
            status = resp.status
            reason = resp.reason
            resp_headers = resp.headers
            will_close = resp.will_close
            if status >= 400:
                _close_quiet(conn)
                raise urllib.error.HTTPError(url, status, reason, resp_headers, None)
            if will_close:
                _close_quiet(conn)
            else:
                _checkin(pool_key, conn)
            return status, resp_headers, _decode_body(raw, resp_headers.get("Content-Encoding"))
        except urllib.error.HTTPError:
            raise
        except _RETRYABLE:
            _close_quiet(conn)
            if reused and attempt == 0:
                continue
            raise
        except Exception:
            _close_quiet(conn)
            raise


def get_bytes(url, *, headers=None, timeout=10, ssl_context=None):
    """Fetch URL bytes using Keep-Alive pool + gzip (falls back to urlopen when proxies are configured)."""
    req_headers = {"Accept-Encoding": "gzip"}
    if headers:
        req_headers.update(headers)
    proxies = urllib.request.getproxies()
    scheme = urllib.parse.urlsplit(url).scheme.lower()
    if proxies and (scheme in proxies or "all" in proxies):
        return _urlopen_bytes(url, req_headers, timeout, ssl_context)

    current = url
    for _ in range(MAX_REDIRECTS + 1):
        status, resp_headers, body = _request_once(current, req_headers, timeout, ssl_context)
        if status in (301, 302, 303, 307, 308):
            loc = resp_headers.get("Location")
            if not loc:
                return body
            current = urllib.parse.urljoin(current, loc)
            continue
        return body
    raise urllib.error.HTTPError(current, 310, "Too many redirects", None, None)


def get_text(url, *, referer=None, encoding="utf-8", timeout=10, headers=None, ua=None, ssl_context=None):
    """Fetch URL and decode text using Keep-Alive pool + gzip."""
    req_headers = {"User-Agent": ua or DEFAULT_UA}
    if referer:
        req_headers["Referer"] = referer
    if headers:
        req_headers.update(headers)
    raw = get_bytes(url, headers=req_headers, timeout=timeout, ssl_context=ssl_context)
    return raw.decode(encoding, errors="replace")
