"""Batch orchestration & sending service for the Send Mail workflow."""

from datetime import datetime, timezone

from sqlalchemy.orm import Session

from app.email_builder.assets import prepare_html_images_for_smtp
from app.models.send_mail import MailBatch, MailRecipientDraft, MailTemplate
from app.send_mail.personalize import build_variable_map, render_template_html_for_recipient
from app.sender.links import send_mail_unsubscribe_url
from app.sender.providers import EmailAttachment, EmailSenderProvider, InlineImage, OutgoingEmail
from app.sender.service import is_suppressed, remaining_quota
from app.sender.storage import read_bytes

BANNER_CID = "template-banner"


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def refresh_batch_counts(db: Session, batch: MailBatch) -> None:
    rows = db.query(MailRecipientDraft).filter_by(batch_id=batch.id).all()
    batch.total_recipients = len(rows)
    batch.drafted_count = sum(1 for r in rows if r.status in ("DRAFT", "APPROVED", "SENT", "FAILED"))
    batch.approved_count = sum(1 for r in rows if r.status == "APPROVED")
    batch.sent_count = sum(1 for r in rows if r.status == "SENT")
    batch.failed_count = sum(1 for r in rows if r.status == "FAILED")

    if batch.total_recipients == 0:
        batch.status = "DRAFTING"
    elif batch.sent_count > 0 and batch.approved_count == 0:
        batch.status = "COMPLETED" if batch.failed_count == 0 else "PARTIAL"
    elif batch.drafted_count > 0:
        batch.status = "REVIEW"
    else:
        batch.status = "DRAFTING"


def send_mail_batch(
    db: Session,
    batch: MailBatch,
    provider: EmailSenderProvider,
    *,
    from_name: str,
    from_email: str,
    respect_quota: bool = True,
) -> dict:
    """Send all APPROVED drafts in a MailBatch using SMTPSender + HTML + inline image resolution."""
    template: MailTemplate | None = batch.template
    legacy_banner: list[InlineImage] = []
    if template and not template.editor_config and template.banner_filename and template.banner_mime_type:
        banner_bytes = read_bytes(template.banner_filename)
        legacy_banner.append(
            InlineImage(
                cid=BANNER_CID,
                filename=template.banner_original_filename or template.banner_filename,
                content=banner_bytes,
                mime_type=template.banner_mime_type,
            )
        )

    attachments = [
        EmailAttachment(
            filename=att.original_filename,
            content=read_bytes(att.storage_path),
            mime_type=att.mime_type,
        )
        for att in batch.attachments
    ]

    approved_rows = (
        db.query(MailRecipientDraft)
        .filter_by(batch_id=batch.id, status="APPROVED")
        .order_by(MailRecipientDraft.id)
        .all()
    )

    quota = remaining_quota(db) if respect_quota else len(approved_rows)
    stats = {"sent": 0, "failed": 0, "suppressed": 0, "skipped_quota": 0}

    for idx, item in enumerate(approved_rows):
        if respect_quota and idx >= quota:
            stats["skipped_quota"] += len(approved_rows) - idx
            break

        if is_suppressed(db, item.recipient_email):
            item.status = "SUPPRESSED"
            item.error = "Address is on suppression list"
            stats["suppressed"] += 1
            db.commit()
            continue

        unsub_url = send_mail_unsubscribe_url(item.recipient_email)
        body_text = item.body_text or ""

        if item.body_html and ("<!DOCTYPE html" in item.body_html or "<table" in item.body_html):
            raw_html = item.body_html.replace("{{unsubscribe_url}}", unsub_url).replace('href="#unsubscribe"', f'href="{unsub_url}"')
        elif template:
            var_map = build_variable_map(item.recipient_name, item.recipient_email, item.variables)
            raw_html = render_template_html_for_recipient(
                template,
                body_text=body_text,
                body_html_snippet=None,
                var_map=var_map,
                unsubscribe_url_value=unsub_url,
            )
        else:
            raw_html = f"<html><body><p>{body_text}</p></body></html>"

        if legacy_banner and "__TEMPLATE_BANNER__" in raw_html:
            raw_html = raw_html.replace("__TEMPLATE_BANNER__", f"cid:{BANNER_CID}")

        smtp_html, resolved_inlines = prepare_html_images_for_smtp(raw_html)
        all_inlines = resolved_inlines + (legacy_banner if f"cid:{BANNER_CID}" in smtp_html else [])
        item.body_html = smtp_html

        result = provider.send(
            OutgoingEmail(
                to=item.recipient_email,
                subject=item.subject or "(no subject)",
                body_text=body_text,
                body_html=smtp_html,
                from_name=from_name,
                from_email=from_email,
                attachments=attachments,
                inline_images=all_inlines,
            )
        )
        if result.ok:
            item.status = "SENT"
            item.provider_message_id = result.provider_message_id
            item.error = None
            item.sent_at = _utcnow()
            stats["sent"] += 1
        else:
            item.status = "FAILED"
            item.error = result.error
            stats["failed"] += 1
        db.commit()

    batch.from_name = from_name
    batch.from_email = from_email
    refresh_batch_counts(db, batch)
    db.commit()
    stats["quota_remaining"] = remaining_quota(db)
    return stats
