"""Typed HTTP errors. Every error response has the shape {error, details?}."""
from __future__ import annotations

from typing import Any


class HttpError(Exception):
    def __init__(self, status: int, message: str, details: Any = None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.details = details


def bad_request(msg: str, details: Any = None) -> HttpError:
    return HttpError(400, msg, details)


def unauthorized(msg: str = "Not signed in") -> HttpError:
    return HttpError(401, msg)


def forbidden(msg: str = "Not allowed") -> HttpError:
    return HttpError(403, msg)


def not_found(msg: str = "Not found") -> HttpError:
    return HttpError(404, msg)


def conflict(msg: str, details: Any = None) -> HttpError:
    return HttpError(409, msg, details)
