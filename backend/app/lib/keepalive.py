"""Stops a free Render instance from sleeping: it sleeps after 15 minutes with no incoming request,
so the service calls its own public /health every 10. Render sets RENDER_EXTERNAL_URL itself, so
nothing runs on a developer's machine."""
from __future__ import annotations

import asyncio
import urllib.request

INTERVAL_SECONDS = 600


def _ping(url: str) -> None:
    with urllib.request.urlopen(url, timeout=30) as res:
        res.read()


async def keep_awake(base_url: str, interval: float = INTERVAL_SECONDS) -> None:
    if not base_url:
        return
    url = base_url.rstrip("/") + "/health"
    while True:
        await asyncio.sleep(interval)
        try:
            await asyncio.to_thread(_ping, url)
        except Exception as err:  # noqa: BLE001 - one failed ping must not end the loop
            print("keep-awake ping failed:", err)
