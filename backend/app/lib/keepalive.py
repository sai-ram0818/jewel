"""Keeps a free Render service and Neon database warm:
- Render free sleeps after 15 minutes with no incoming request, so the service calls its own
  public /health every 10 minutes (retrying after 60s on failure so one blip cannot push the gap
  past 15 minutes).
- Neon free suspends after 5 minutes of inactivity and allows 100 CU-hours/month per project
  (~400 active hours at 0.25 CU). A 24/7 DB ping would exhaust the free quota mid-month, so
  keep_db_awake pings every 4 minutes only during configured IST hours (default 09:00-21:00 IST,
  ~93 CU-hours/month).

Render sets RENDER_EXTERNAL_URL itself, so neither loop runs on a developer's machine."""
from __future__ import annotations

import asyncio
import urllib.request
from datetime import datetime
from typing import Callable

from .dates import IST

INTERVAL_SECONDS = 600
RETRY_SECONDS = 60
DB_INTERVAL_SECONDS = 240
DB_RETRY_SECONDS = 30
DB_DEFAULT_START_HOUR = 9
DB_DEFAULT_END_HOUR = 21


def _ping(url: str) -> None:
    req = urllib.request.Request(url, headers={"User-Agent": "igi-keepalive/1.0"})
    with urllib.request.urlopen(req, timeout=30) as res:
        res.read()


def _in_window(hour: int, start_hour: int, end_hour: int) -> bool:
    if start_hour == end_hour:
        return False
    if start_hour == 0 and end_hour == 24:
        return True
    if start_hour < end_hour:
        return start_hour <= hour < end_hour
    return hour >= start_hour or hour < end_hour


async def keep_awake(
    base_url: str,
    interval: float = INTERVAL_SECONDS,
    retry_interval: float | None = None,
) -> None:
    if not base_url:
        print("keep-awake disabled: RENDER_EXTERNAL_URL is not set")
        return
    retry = min(RETRY_SECONDS, interval) if retry_interval is None else retry_interval
    url = base_url.rstrip("/") + "/health"
    print(f"keep-awake started: pinging {url} every {interval}s (retry {retry}s)")
    delay = interval
    while True:
        await asyncio.sleep(delay)
        try:
            await asyncio.to_thread(_ping, url)
            delay = interval
        except Exception as err:  # noqa: BLE001 - one failed ping must not end the loop
            print("keep-awake ping failed:", err)
            delay = retry


async def keep_db_awake(
    check_fn: Callable[[], object],
    interval: float = DB_INTERVAL_SECONDS,
    start_hour: int = DB_DEFAULT_START_HOUR,
    end_hour: int = DB_DEFAULT_END_HOUR,
    retry_interval: float | None = None,
    now_fn: Callable[[], datetime] | None = None,
) -> None:
    if start_hour == end_hour:
        print("db keep-awake disabled: start_hour == end_hour")
        return
    retry = min(DB_RETRY_SECONDS, interval) if retry_interval is None else retry_interval
    clock = now_fn or (lambda: datetime.now(IST))
    print(f"db keep-awake started: every {interval}s between {start_hour:02d}:00 and {end_hour:02d}:00 IST")
    delay = interval
    while True:
        await asyncio.sleep(delay)
        if not _in_window(clock().astimezone(IST).hour, start_hour, end_hour):
            delay = interval
            continue
        try:
            await asyncio.to_thread(check_fn)
            delay = interval
        except Exception as err:  # noqa: BLE001 - one failed query must not end the loop
            print("db keep-awake ping failed:", err)
            delay = retry
