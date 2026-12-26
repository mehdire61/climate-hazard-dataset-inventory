"""Paced, bounded range reads for the two guided NetCDF checks."""
from datetime import timezone
from email.utils import parsedate_to_datetime
from http.client import IncompleteRead
import math
import socket
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request


def retry_after(value):
    """Return the requested delay in seconds, or zero for an absent/invalid hint."""
    value = (value or "").strip()
    if value.isascii() and value.isdigit():
        # Treat an excessively long integer as a long wait, never as permission to retry.
        seconds = value.lstrip("0") or "0"
        return int(seconds) if len(seconds) < 10 else math.inf
    try:
        date = parsedate_to_datetime(value)
        if date.tzinfo is None:
            date = date.replace(tzinfo=timezone.utc)
        return max(0, math.ceil(date.timestamp() - time.time()))
    except (TypeError, ValueError, OverflowError, OSError):
        return 0


class RangeReader:
    def __init__(self, opener, timeout):
        self.opener = opener
        self.timeout = timeout
        self.started = False

    def read(self, url, start, end, size):
        if self.started:
            time.sleep(0.5)
        self.started = True
        headers = {"Range": f"bytes={start}-{end}", "Accept-Encoding": "identity",
                   "User-Agent": "Climate-Hazard-Dataset-Inventory/0.4"}
        for attempt in range(1, 4):
            delay = 2 ** (attempt - 1)
            try:
                with self.opener(Request(url, headers=headers), timeout=self.timeout) as r:
                    if r.status != 206 or r.headers.get("Content-Range") != f"bytes {start}-{end}/{size}":
                        raise ValueError("Range mismatch. The server did not return the requested range. "
                                         "Stopped before reading the body.")
                    # The caller verifies every original block before using it.
                    return r.read(end - start + 2)
            except HTTPError as exc:
                exc.close()
                if exc.code not in (408, 429, 500, 502, 503, 504):
                    raise
                delay = max(delay, retry_after((exc.headers or {}).get("Retry-After")))
                reason = f"HTTP {exc.code}"
                if delay > 60:
                    raise OSError(f"{reason}. Wait as requested by the provider "
                                  f"(Retry-After {exc.headers['Retry-After']}) and rerun.") from exc
            except (URLError, ConnectionError, TimeoutError, IncompleteRead) as exc:
                cause = exc.reason if isinstance(exc, URLError) else exc
                if not (isinstance(cause, (ConnectionError, TimeoutError, IncompleteRead)) or
                        isinstance(cause, socket.gaierror) and cause.errno == socket.EAI_AGAIN):
                    raise
                reason = str(cause) or type(cause).__name__
            if attempt == 3:
                raise OSError(f"{reason} after 3 attempts. Wait at least {delay} seconds and try again.")
            print(f"{reason}. Retrying bytes {start}-{end} in {delay} s (attempt {attempt+1}/3).",
                  file=sys.stderr, flush=True)
            time.sleep(delay)
