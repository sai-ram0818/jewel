"""Sairam Jewelers API (FastAPI).

Run from backend/:   uvicorn app.main:app --reload
The React frontend (frontend/) talks to it through /api, /uploads and /lab-uploads."""
from __future__ import annotations

import asyncio
import time
from contextlib import asynccontextmanager

import psycopg
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import db
from .config import ALLOWED_ORIGINS, PUBLIC_BASE_URL, STORE_UPLOAD_DIR, UPLOAD_DIR
from .errors import HttpError
from .routers import (admin, billing, certificates, customers, documents, lab, photos, public, reception,
                      showcase, store, tools)
from .store_db import store as store_db


async def _cleanup_sessions() -> None:
    while True:
        try:
            store_db.run("DELETE FROM sessions WHERE expires_ms < ?", int(time.time() * 1000))
        except Exception as err:  # noqa: BLE001
            print("session cleanup failed:", err)
        await asyncio.sleep(3600)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    task = asyncio.create_task(_cleanup_sessions())
    yield
    task.cancel()
    db.close_pool()


app = FastAPI(title="Sairam Jewelers API", lifespan=lifespan, docs_url="/api/docs", openapi_url="/api/openapi.json")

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
    print("api error:", repr(err))
    return JSONResponse({"error": "Something went wrong on our side"}, status_code=500)


# -------------------------------------------------------------------- routes
for r in (store, reception, showcase, public, lab, customers, documents, certificates, photos, tools, billing, admin):
    app.include_router(r.router)


@app.get("/health")
def health():
    return {"ok": True}


@app.get("/")
def root():
    return {"name": "Sairam Jewelers API", "frontend": PUBLIC_BASE_URL, "docs": "/api/docs"}


UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
STORE_UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/lab-uploads", StaticFiles(directory=UPLOAD_DIR), name="lab-uploads")
app.mount("/uploads", StaticFiles(directory=STORE_UPLOAD_DIR), name="uploads")
