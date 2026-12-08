"""Unauthenticated endpoints: unsubscribe landing, open pixel, click redirect, email image assets."""

import base64
import re

from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.responses import HTMLResponse, RedirectResponse
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.models import EmailEvent, EmailEventType, EmailMessage, SuppressionEntry, SuppressionReason
from app.sender.links import verify_send_mail_unsubscribe_token, verify_unsubscribe_token
from app.sender.service import is_suppressed, record_unsubscribe
from app.sender.storage import read_bytes

router = APIRouter(tags=["public"])

_PIXEL_GIF = base64.b64decode("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7")
_SAFE_ASSET_NAME_RE = re.compile(r"^[a-f0-9]{32}\.(png|jpg|jpeg|webp|gif)$")
_ASSET_MIMES = {
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "webp": "image/webp",
    "gif": "image/gif",
}


@router.get("/u/{token}", response_class=HTMLResponse)
def unsubscribe(token: str, db: Session = Depends(get_db)):
    contact_id = verify_unsubscribe_token(token)
    if contact_id is None:
        raise HTTPException(404, "Invalid link")
    record_unsubscribe(db, contact_id)
    return HTMLResponse(
        "<html><body style='font-family:sans-serif;max-width:480px;margin:80px auto'>"
        "<h3>You're unsubscribed.</h3>"
        "<p>You will not receive further emails from us. Sorry for the bother.</p>"
        "</body></html>"
    )


@router.get("/u/mail/{token}", response_class=HTMLResponse)
def unsubscribe_send_mail(token: str, db: Session = Depends(get_db)):
    email = verify_send_mail_unsubscribe_token(token)
    if not email:
        raise HTTPException(404, "Invalid link")
    if not is_suppressed(db, email):
        db.add(SuppressionEntry(email=email, reason=SuppressionReason.UNSUBSCRIBED))
        db.commit()
    return HTMLResponse(
        "<html><body style='font-family:sans-serif;max-width:480px;margin:80px auto'>"
        "<h3>You're unsubscribed.</h3>"
        "<p>Your address has been removed from future mailings.</p>"
        "</body></html>"
    )


@router.get("/assets/email/{stored_filename}")
def get_public_email_asset(stored_filename: str):
    if not _SAFE_ASSET_NAME_RE.match(stored_filename):
        raise HTTPException(404, "Asset not found")
    try:
        content = read_bytes(stored_filename)
    except FileNotFoundError:
        raise HTTPException(404, "Asset not found")
    ext = stored_filename.rsplit(".", 1)[-1].lower()
    return Response(
        content=content,
        media_type=_ASSET_MIMES.get(ext, "application/octet-stream"),
        headers={"Cache-Control": "public, max-age=31536000"},
    )


@router.get("/t/o/{message_id}.gif")
def open_pixel(message_id: int, db: Session = Depends(get_db)):
    message = db.get(EmailMessage, message_id)
    if message:
        db.add(EmailEvent(message_id=message.id, event_type=EmailEventType.OPEN))
        db.commit()
    return Response(content=_PIXEL_GIF, media_type="image/gif",
                    headers={"Cache-Control": "no-store"})


@router.get("/t/c/{message_id}")
def click_redirect(message_id: int, url: str, db: Session = Depends(get_db)):
    if not url.startswith(("http://", "https://")):
        raise HTTPException(400, "Invalid redirect URL")
    message = db.get(EmailMessage, message_id)
    if message:
        db.add(EmailEvent(message_id=message.id, event_type=EmailEventType.CLICK,
                          meta={"url": url[:500]}))
        db.commit()
    return RedirectResponse(url, status_code=302)
