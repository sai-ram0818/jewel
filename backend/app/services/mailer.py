"""Transactional email through Resend (https://resend.com/docs/api-reference/emails/send-email)."""
from __future__ import annotations

import html

import httpx

from ..config import RESEND_API_KEY, RESEND_FROM


class MailError(Exception):
    pass


def send_email(to: str, subject: str, html_body: str, text_body: str) -> None:
    if not RESEND_API_KEY:
        raise MailError("RESEND_API_KEY is not set")
    try:
        r = httpx.post(
            "https://api.resend.com/emails",
            headers={"Authorization": f"Bearer {RESEND_API_KEY}"},
            json={"from": RESEND_FROM, "to": [to], "subject": subject, "html": html_body, "text": text_body},
            timeout=15,
        )
    except httpx.HTTPError as err:
        raise MailError(f"Resend unreachable: {err}") from err
    if r.status_code >= 300:
        raise MailError(f"Resend {r.status_code}: {r.text[:300]}")


def send_login_code(to: str, name: str, code: str, minutes: int) -> None:
    who = html.escape(name or "there")
    send_email(
        to,
        f"{code} is your Sairam Jewelers sign-in code",
        f"""<div style="font-family:Arial,sans-serif;max-width:420px;margin:auto;padding:24px;color:#222">
  <h2 style="margin:0 0 12px;color:#9A6B15">Sairam Jewelers</h2>
  <p>Hi {who},</p>
  <p>Use this code to sign in to the staff console:</p>
  <p style="font-size:32px;font-weight:700;letter-spacing:8px;margin:16px 0">{code}</p>
  <p style="color:#666;font-size:13px">It expires in {minutes} minutes. If you didn't try to sign in, you can ignore this email.</p>
</div>""",
        f"Your Sairam Jewelers sign-in code is {code}. It expires in {minutes} minutes.",
    )
