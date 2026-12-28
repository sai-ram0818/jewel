import asyncio
import threading
import time
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from app.lib.dates import IST
from app.lib.keepalive import _in_window, keep_awake, keep_db_awake


def test_pings_health_repeatedly_and_survives_errors():
    hits = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            hits.append(self.path)
            self.send_response(500 if len(hits) == 1 else 200)  # the first ping fails
            self.end_headers()

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    async def run():
        task = asyncio.create_task(keep_awake(f"http://127.0.0.1:{server.server_port}/", 0.05))
        await asyncio.sleep(1)
        task.cancel()

    try:
        asyncio.run(run())
    finally:
        server.shutdown()
    assert len(hits) >= 3 and set(hits) == {"/health"}


def test_retries_quickly_after_error():
    timestamps = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            timestamps.append(time.monotonic())
            self.send_response(500 if len(timestamps) == 1 else 200)
            self.end_headers()

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    async def run():
        task = asyncio.create_task(
            keep_awake(f"http://127.0.0.1:{server.server_port}/", interval=0.3, retry_interval=0.05)
        )
        await asyncio.sleep(0.55)
        task.cancel()

    try:
        asyncio.run(run())
    finally:
        server.shutdown()
    assert len(timestamps) >= 2
    assert (timestamps[1] - timestamps[0]) < 0.2


def test_does_nothing_without_a_public_address():
    asyncio.run(asyncio.wait_for(keep_awake("", 0.05), 1))


def test_in_window_handles_normal_wrap_full_and_disabled():
    assert _in_window(9, 9, 21) is True
    assert _in_window(20, 9, 21) is True
    assert _in_window(21, 9, 21) is False
    assert _in_window(8, 9, 21) is False
    assert _in_window(23, 22, 6) is True
    assert _in_window(5, 22, 6) is True
    assert _in_window(12, 22, 6) is False
    assert _in_window(3, 0, 24) is True
    assert _in_window(10, 9, 9) is False


def test_keep_db_awake_respects_window_and_survives_errors():
    calls = []
    hour = 10

    def check():
        calls.append(hour)
        if len(calls) == 1:
            raise RuntimeError("db waking up")

    async def run():
        nonlocal hour
        task = asyncio.create_task(
            keep_db_awake(
                check,
                interval=0.05,
                start_hour=9,
                end_hour=21,
                retry_interval=0.02,
                now_fn=lambda: datetime(2026, 12, 28, hour, 0, tzinfo=IST),
            )
        )
        await asyncio.sleep(0.18)
        hour = 22  # outside window
        count_before_sleep = len(calls)
        await asyncio.sleep(0.18)
        task.cancel()
        assert count_before_sleep >= 2
        assert len(calls) == count_before_sleep

    asyncio.run(run())
