"""IGI API (FastAPI).

Run from backend/:   uvicorn app.main:app --reload
The React frontend (frontend/) talks to it through /api, /uploads and /lab-uploads.
All data, uploaded photos included, lives in Neon Postgres: nothing is kept on local disk."""
from __future__ import annotations

import asyncio
import os
import time
from contextlib import asynccontextmanager

import psycopg
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import db, filestore
from .config import ALLOWED_ORIGINS, PUBLIC_BASE_URL
from .errors import HttpError
from .lib.keepalive import DB_DEFAULT_END_HOUR, DB_DEFAULT_START_HOUR, keep_awake, keep_db_awake
from .routers import (admin, billing, certificates, customers, documents, lab, maintenance, photos, public, reception,
                      printing, showcase, store, tools)
from .services.labs import ensure_lab_columns, seed_saved_codes
from .services.printing import ensure_tables as ensure_print_tables
from .services.reception_certs import ensure_columns as ensure_reception_cert_columns
from .store_db import init_store
from .store_db import store as store_db


async def _cleanup_sessions() -> None:
    while True:
        try:
            store_db.run("DELETE FROM store_sessions WHERE expires_ms < ?", int(time.time() * 1000))
        except Exception as err:  # noqa: BLE001
            print("session cleanup failed:", err)
        await asyncio.sleep(3600)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await asyncio.to_thread(init_store, store_db)  # create store tables in Neon, seed admins
    await asyncio.to_thread(ensure_lab_columns)
    await asyncio.to_thread(seed_saved_codes)
    await asyncio.to_thread(ensure_reception_cert_columns)
    await asyncio.to_thread(ensure_print_tables)
    render_url = os.getenv("RENDER_EXTERNAL_URL", "").strip()
    db_keepalive_on = os.getenv("DB_KEEPALIVE_ENABLED", "1").strip().lower() not in ("0", "false", "no", "off")
    db_start = int(os.getenv("DB_KEEPALIVE_START_HOUR", str(DB_DEFAULT_START_HOUR)))
    db_end = int(os.getenv("DB_KEEPALIVE_END_HOUR", str(DB_DEFAULT_END_HOUR)))
    tasks = [asyncio.create_task(_cleanup_sessions()),
             asyncio.create_task(keep_awake(render_url))]
    if render_url and db_keepalive_on:
        tasks.append(asyncio.create_task(keep_db_awake(lambda: db.one("SELECT 1"),
                                                       start_hour=db_start, end_hour=db_end)))
    yield
    for task in tasks:
        task.cancel()
    db.close_pool()


app = FastAPI(title="IGI API", lifespan=lifespan, docs_url="/api/docs", openapi_url="/api/openapi.json")

origins = sorted({*ALLOWED_ORIGINS, PUBLIC_BASE_URL, "http://localhost:5173", "http://127.0.0.1:5173"})
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_credentials=True,
                   allow_methods=["*"], allow_headers=["*"])


# --------------------------------------------------------- error shape {error, details?}
@app.exception_handler(HttpError)
async def http_error(_req: Request, err: HttpError):
    content = {"error": err.message}
    if err.details is not None:
        content["details"] = err.details
    return JSONResponse(content, status_code=err.status)


@app.exception_handler(RequestValidationError)
async def validation_error(_req: Request, err: RequestValidationError):
    return JSONResponse({"error": "Invalid request", "details": err.errors()}, status_code=400)


@app.exception_handler(StarletteHTTPException)
async def starlette_error(_req: Request, err: StarletteHTTPException):
    return JSONResponse({"error": "Not found" if err.status_code == 404 else str(err.detail)}, status_code=err.status_code)


@app.exception_handler(psycopg.errors.UniqueViolation)
async def unique_violation(_req: Request, err: psycopg.errors.UniqueViolation):
    return JSONResponse({"error": "That value is already used", "details": getattr(err.diag, "message_detail", None)},
                        status_code=409)


@app.exception_handler(Exception)
async def server_error(_req: Request, err: Exception):
    import uuid
    ref = uuid.uuid4().hex[:8].upper()
    print(f"api error [{ref}] {_req.method} {_req.url.path}:", repr(err))
    return JSONResponse({"error": "Something went wrong on our side", "ref": ref}, status_code=500)


# -------------------------------------------------------------------- routes
for r in (store, reception, showcase, public, lab, customers, documents, certificates, photos, tools, billing, admin, printing, maintenance):
    app.include_router(r.router)


@app.get("/health")
def health():
    return {"ok": True}


@app.get("/health/db")
async def health_db():
    try:
        await asyncio.to_thread(db.one, "SELECT 1 AS ok")
        return {"ok": True, "db": True}
    except Exception as err:  # noqa: BLE001
        print("health/db check failed:", repr(err))
        return JSONResponse({"ok": False, "db": False}, status_code=503)


@app.get("/")
def root():
    return {"name": "IGI API", "frontend": PUBLIC_BASE_URL, "docs": "/api/docs"}


# ------------------------------------------------- uploaded photos (stored in Neon)
def _serve_file(key: str) -> Response:
    found = filestore.get(key)
    if not found:
        return JSONResponse({"error": "Not found"}, status_code=404)
    data, mime = found
    # File names are random and never reused, so browsers may cache them for good.
    return Response(data, media_type=mime, headers={"Cache-Control": "public, max-age=31536000, immutable"})


@app.get("/uploads/{name}")
def store_upload(name: str):
    return _serve_file(f"uploads/{name}")


@app.get("/lab-uploads/{name}")
def lab_upload(name: str):
    return _serve_file(f"lab/{name}")
