import asyncio
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from app.lib.keepalive import keep_awake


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


def test_does_nothing_without_a_public_address():
    asyncio.run(asyncio.wait_for(keep_awake("", 0.05), 1))
