"""Authenticated API routes for the standalone Send Mail workflow."""

import csv
import io
from typing import Any

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require_operator
from app.api.routes.crm import _llm, _resolve_sender_identity, _smtp_sender
from app.core.config import get_settings
from app.core.db import get_db
from app.models import User
from app.models.base import utcnow
from app.models.send_mail import (
    MailBatch,
    MailBatchAttachment,
    MailRecipientDraft,
    MailTemplate,
)
from app.send_mail.importer import parse_csv_bytes, parse_recipients_file
from app.send_mail.personalize import (
    apply_editor_config_to_mail_template,
    build_variable_map,
    ensure_default_templates,
    extract_mail_template_variables,
    extract_template_variables,
    normalize_var_key,
    personalize_mail_item,
    render_template_html_for_recipient,
    substitute_placeholders,
    validate_mail_draft,
)
from app.send_mail.renderer import render_email_html
from app.send_mail.service import refresh_batch_counts, send_mail_batch
from app.email_builder.compiler import compile_email_html, normalize_editor_config
from app.email_builder.sanitizer import html_to_plain_text, sanitize_email_html
from app.sender.service import remaining_quota
from app.sender.storage import delete_file, read_bytes, read_upload, save_bytes

router = APIRouter(
    prefix="/send-mail",
    tags=["send-mail"],
    dependencies=[Depends(get_current_user)],
)

_ALLOWED_BANNER_MIMES = {"image/png", "image/jpeg", "image/webp"}
_MAX_BANNER_BYTES = 5 * 1024 * 1024


def _template_dict(t: MailTemplate) -> dict:
    return {
        "id": t.id,
        "name": t.name,
        "category": t.category,
        "description": t.description,
        "template_type": t.template_type or "professional_document",
        "subject_template": t.subject_template,
        "body_template": t.body_template,
        "html_content": t.html_content,
        "editor_config": t.editor_config,
        "header_config": t.header_config,
        "footer_config": t.footer_config,
        "personalization_instructions": t.personalization_instructions,
        "use_llm": t.use_llm,
        "footer_text": t.footer_text,
        "variables": extract_mail_template_variables(t),
        "has_banner": bool(t.banner_filename or ((t.editor_config or {}).get("header") or {}).get("banner_url")),
        "banner_filename": t.banner_original_filename,
        "banner_mime_type": t.banner_mime_type,
        "banner_size": t.banner_size,
        "banner_alt": t.banner_alt,
        "banner_link_url": t.banner_link_url,
        "created_at": t.created_at,
        "updated_at": t.updated_at,
    }


def _attachment_dict(att: MailBatchAttachment) -> dict:
    return {
        "id": att.id,
        "filename": att.original_filename,
        "original_filename": att.original_filename,
        "mime_type": att.mime_type,
        "size": att.size,
        "uploaded_at": att.uploaded_at,
    }


def _recipient_dict(r: MailRecipientDraft) -> dict:
    return {
        "id": r.id,
        "batch_id": r.batch_id,
        "recipient_name": r.recipient_name,
        "recipient_email": r.recipient_email,
        "variables": r.variables or {},
        "subject": r.subject,
        "body_text": r.body_text,
        "body_html": r.body_html,
        "validation_report": r.validation_report,
        "status": r.status,
        "approved_at": r.approved_at,
        "provider_message_id": r.provider_message_id,
        "error": r.error,
        "sent_at": r.sent_at,
        "created_at": r.created_at,
        "updated_at": r.updated_at,
    }


def _batch_summary_dict(b: MailBatch) -> dict:
    return {
        "id": b.id,
        "name": b.name,
        "template_id": b.template_id,
        "template_name": b.template.name if b.template else None,
        "sender_profile_id": b.sender_profile_id,
        "from_name": b.from_name,
        "from_email": b.from_email,
        "extra_instructions": b.extra_instructions,
        "status": b.status,
        "total_recipients": b.total_recipients,
        "drafted_count": b.drafted_count,
        "approved_count": b.approved_count,
        "sent_count": b.sent_count,
        "failed_count": b.failed_count,
        "created_at": b.created_at,
        "updated_at": b.updated_at,
    }


# ---------- Templates ----------

class MailTemplateCreate(BaseModel):
    name: str
    category: str | None = None
    description: str | None = None
    template_type: str = "professional_document"
    subject_template: str
    body_template: str = ""
    editor_config: dict[str, Any] | None = None
    personalization_instructions: str | None = None
    use_llm: bool = True
    footer_text: str | None = None
    banner_alt: str | None = None
    banner_link_url: str | None = None


class MailTemplatePatch(BaseModel):
    name: str | None = None
    category: str | None = None
    description: str | None = None
    template_type: str | None = None
    subject_template: str | None = None
    body_template: str | None = None
    editor_config: dict[str, Any] | None = None
    personalization_instructions: str | None = None
    use_llm: bool | None = None
    footer_text: str | None = None
    banner_alt: str | None = None
    banner_link_url: str | None = None


@router.get("/templates")
def list_mail_templates(db: Session = Depends(get_db)):
    ensure_default_templates(db)
    rows = db.query(MailTemplate).order_by(MailTemplate.id).all()
    return {"total": len(rows), "items": [_template_dict(t) for t in rows]}


@router.post("/templates", status_code=201)
def create_mail_template(
    body: MailTemplateCreate,
    user: User = Depends(require_operator),
    db: Session = Depends(get_db),
):
    if not body.name.strip():
        raise HTTPException(422, "Template name is required")
    if not body.subject_template.strip():
        raise HTTPException(422, "Subject template is required")
    if not body.body_template.strip() and not (body.editor_config and body.editor_config.get("body_html")):
        raise HTTPException(422, "Body template is required")

    t = MailTemplate(
        name=body.name.strip(),
        category=body.category.strip() if body.category else None,
        description=body.description.strip() if body.description else None,
        template_type=body.template_type,
        subject_template=body.subject_template.strip(),
        body_template=body.body_template.strip(),
        personalization_instructions=(
            body.personalization_instructions.strip() if body.personalization_instructions else None
        ),
        use_llm=body.use_llm,
        footer_text=body.footer_text.strip() if body.footer_text else None,
        banner_alt=body.banner_alt.strip() if body.banner_alt else None,
        banner_link_url=body.banner_link_url.strip() if body.banner_link_url else None,
    )
    if body.editor_config:
        apply_editor_config_to_mail_template(t, body.editor_config, template_type=body.template_type)
    else:
        cfg = normalize_editor_config({"body_html": f"<p>{body.body_template.strip().replace(chr(10), '<br>')}</p>"}, template_type=body.template_type)
        apply_editor_config_to_mail_template(t, cfg, template_type=body.template_type)
    db.add(t)
    db.commit()
    db.refresh(t)
    return _template_dict(t)


@router.get("/templates/{template_id}")
def get_mail_template(template_id: int, db: Session = Depends(get_db)):
    t = db.get(MailTemplate, template_id)
    if not t:
        raise HTTPException(404, "Template not found")
    return _template_dict(t)


@router.patch("/templates/{template_id}")
def update_mail_template(
    template_id: int,
    body: MailTemplatePatch,
    user: User = Depends(require_operator),
    db: Session = Depends(get_db),
):
    t = db.get(MailTemplate, template_id)
    if not t:
        raise HTTPException(404, "Template not found")
    if body.name is not None:
        if not body.name.strip():
            raise HTTPException(422, "Template name cannot be empty")
        t.name = body.name.strip()
    if body.category is not None:
        t.category = body.category.strip() or None
    if body.description is not None:
        t.description = body.description.strip() or None
    if body.template_type is not None:
        t.template_type = body.template_type
    if body.subject_template is not None:
        if not body.subject_template.strip():
            raise HTTPException(422, "Subject template cannot be empty")
        t.subject_template = body.subject_template.strip()
    if body.body_template is not None and body.body_template.strip():
        t.body_template = body.body_template.strip()
    if body.personalization_instructions is not None:
        t.personalization_instructions = body.personalization_instructions.strip() or None
    if body.use_llm is not None:
        t.use_llm = body.use_llm
    if body.footer_text is not None:
        t.footer_text = body.footer_text.strip() or None
    if body.banner_alt is not None:
        t.banner_alt = body.banner_alt.strip() or None
    if body.banner_link_url is not None:
        t.banner_link_url = body.banner_link_url.strip() or None
    if body.editor_config is not None:
        apply_editor_config_to_mail_template(t, body.editor_config, template_type=body.template_type or t.template_type)
    elif body.body_template is not None and t.editor_config:
        cfg = dict(t.editor_config)
        cfg["body_html"] = "".join(f"<p>{p.strip().replace(chr(10), '<br>')}</p>" for p in body.body_template.split("\n\n") if p.strip())
        apply_editor_config_to_mail_template(t, cfg, template_type=t.template_type)
    db.commit()
    db.refresh(t)
    return _template_dict(t)


@router.post("/templates/{template_id}/duplicate", status_code=201)
def duplicate_mail_template(
    template_id: int,
    user: User = Depends(require_operator),
    db: Session = Depends(get_db),
):
    src = db.get(MailTemplate, template_id)
    if not src:
        raise HTTPException(404, "Template not found")
    dup = MailTemplate(
        name=f"{src.name} (Copy)"[:200],
        category=src.category,
        description=src.description,
        template_type=src.template_type,
        subject_template=src.subject_template,
        body_template=src.body_template,
        html_content=src.html_content,
        editor_config=src.editor_config,
        header_config=src.header_config,
        footer_config=src.footer_config,
        personalization_instructions=src.personalization_instructions,
        use_llm=src.use_llm,
        footer_text=src.footer_text,
        banner_filename=src.banner_filename,
        banner_original_filename=src.banner_original_filename,
        banner_mime_type=src.banner_mime_type,
        banner_size=src.banner_size,
        banner_alt=src.banner_alt,
        banner_link_url=src.banner_link_url,
    )
    db.add(dup)
    db.commit()
    db.refresh(dup)
    return _template_dict(dup)


@router.delete("/templates/{template_id}")
def delete_mail_template(
    template_id: int,
    user: User = Depends(require_operator),
    db: Session = Depends(get_db),
):
    t = db.get(MailTemplate, template_id)
    if not t:
        raise HTTPException(404, "Template not found")
    if t.banner_filename:
        delete_file(t.banner_filename)
    db.delete(t)
    db.commit()
    return {"ok": True}


@router.post("/templates/{template_id}/banner")
async def upload_template_banner(
    template_id: int,
    file: UploadFile = File(...),
    user: User = Depends(require_operator),
    db: Session = Depends(get_db),
):
    t = db.get(MailTemplate, template_id)
    if not t:
        raise HTTPException(404, "Template not found")
    content, original, stored_name, mime_type = await read_upload(file)
    if mime_type not in _ALLOWED_BANNER_MIMES:
        raise HTTPException(
            422,
            "Banner image must be PNG, JPG/JPEG, or WEBP (recommended 1200x400 px for best email client support).",
        )
    if len(content) > _MAX_BANNER_BYTES:
        raise HTTPException(422, "Banner image exceeds 5 MB limit (recommended under 500 KB).")

    old_path = t.banner_filename
    t.banner_filename = save_bytes(content, stored_name)
    t.banner_original_filename = original
    t.banner_mime_type = mime_type
    t.banner_size = len(content)
    if t.editor_config:
        cfg = normalize_editor_config(t.editor_config, template_type=t.template_type)
        cfg["header"]["enabled"] = True
        cfg["header"]["banner_url"] = f"/assets/email/{t.banner_filename}"
        apply_editor_config_to_mail_template(t, cfg, template_type=t.template_type)
    db.commit()
    db.refresh(t)
    if old_path:
        delete_file(old_path)
    return _template_dict(t)


@router.delete("/templates/{template_id}/banner")
def delete_template_banner(
    template_id: int,
    user: User = Depends(require_operator),
    db: Session = Depends(get_db),
):
    t = db.get(MailTemplate, template_id)
    if not t:
        raise HTTPException(404, "Template not found")
    if t.banner_filename:
        delete_file(t.banner_filename)
    t.banner_filename = None
    t.banner_original_filename = None
    t.banner_mime_type = None
    t.banner_size = None
    if t.editor_config:
        cfg = normalize_editor_config(t.editor_config, template_type=t.template_type)
        cfg["header"]["banner_url"] = ""
        apply_editor_config_to_mail_template(t, cfg, template_type=t.template_type)
    db.commit()
    db.refresh(t)
    return _template_dict(t)


@router.get("/templates/{template_id}/banner")
def get_template_banner(template_id: int, db: Session = Depends(get_db)):
    t = db.get(MailTemplate, template_id)
    if not t or not t.banner_filename:
        raise HTTPException(404, "Banner image not found")
    content = read_bytes(t.banner_filename)
    return Response(
        content=content,
        media_type=t.banner_mime_type or "image/png",
        headers={"Cache-Control": "no-store"},
    )


class TemplateSamplePreviewIn(BaseModel):
    variables: dict[str, Any] | None = None
    banner_data_url: str | None = None


@router.post("/templates/{template_id}/preview")
def preview_template_html(
    template_id: int,
    body: TemplateSamplePreviewIn | None = None,
    db: Session = Depends(get_db),
):
    t = db.get(MailTemplate, template_id)
    if not t:
        raise HTTPException(404, "Template not found")
    sample_vars = {
        "name": "Maaz Patel",
        "company": "AIValytics",
        "email": "maaz@aivalytics.com",
        "username": "maaz.patel",
        "password": "TempPass#2026",
        "login_url": "https://platform.aivalytics.com",
        "unsubscribe_url": "#unsubscribe",
    }
    if body and body.variables:
        for k, v in body.variables.items():
            sample_vars[normalize_var_key(k)] = str(v)
    subject = substitute_placeholders(t.subject_template, sample_vars)
    text = substitute_placeholders(t.body_template, sample_vars)
    if t.editor_config:
        cfg = normalize_editor_config(t.editor_config, template_type=t.template_type)
        if body and body.banner_data_url:
            cfg["header"]["banner_url"] = body.banner_data_url
        compiled = compile_email_html(cfg, template_type=cfg["template_type"])
        html_out = substitute_placeholders(compiled, sample_vars)
    else:
        banner_src = body.banner_data_url if (body and body.banner_data_url) else ("__TEMPLATE_BANNER__" if t.banner_filename else None)
        html_out = render_email_html(
            text,
            banner_src=banner_src,
            banner_alt=t.banner_alt or t.name,
            banner_link_url=t.banner_link_url,
            footer_text=t.footer_text,
        )
    return {"subject": subject, "body_text": text, "body_html": html_out}


# ---------- Batches ----------

class MailBatchCreate(BaseModel):
    name: str | None = None
    template_id: int | None = None
    sender_profile_id: int | None = None
    extra_instructions: str | None = None


class MailBatchPatch(BaseModel):
    name: str | None = None
    template_id: int | None = None
    sender_profile_id: int | None = None
    clear_sender_profile: bool = False
    extra_instructions: str | None = None


@router.get("/batches")
def list_mail_batches(limit: int = 30, db: Session = Depends(get_db)):
    rows = db.query(MailBatch).order_by(MailBatch.id.desc()).limit(min(limit, 100)).all()
    return {"total": len(rows), "items": [_batch_summary_dict(b) for b in rows]}


@router.post("/batches", status_code=201)
def create_mail_batch(
    body: MailBatchCreate,
    user: User = Depends(require_operator),
    db: Session = Depends(get_db),
):
    if body.template_id is not None and not db.get(MailTemplate, body.template_id):
        raise HTTPException(404, "Template not found")
    from_name, from_email, profile_id, _ = _resolve_sender_identity(db, body.sender_profile_id)
    stamp = utcnow().strftime("%Y-%m-%d %H:%M")
    batch = MailBatch(
        name=(body.name or f"Send Mail — {stamp}").strip(),
        template_id=body.template_id,
        sender_profile_id=profile_id,
        from_name=from_name,
        from_email=from_email,
        extra_instructions=body.extra_instructions.strip() if body.extra_instructions else None,
        created_by_id=user.id,
    )
    db.add(batch)
    db.commit()
    db.refresh(batch)
    return _batch_summary_dict(batch)


@router.get("/batches/{batch_id}")
def get_mail_batch(batch_id: int, db: Session = Depends(get_db)):
    b = db.get(MailBatch, batch_id)
    if not b:
        raise HTTPException(404, "Mail batch not found")
    s = get_settings()
    return {
        **_batch_summary_dict(b),
        "template": _template_dict(b.template) if b.template else None,
        "recipients": [_recipient_dict(r) for r in b.recipients],
        "attachments": [_attachment_dict(a) for a in b.attachments],
        "quota": {
            "remaining": remaining_quota(db),
            "daily_cap": s.daily_send_cap,
            "hourly_cap": s.hourly_send_cap,
        },
    }


@router.patch("/batches/{batch_id}")
def update_mail_batch(
    batch_id: int,
    body: MailBatchPatch,
    user: User = Depends(require_operator),
    db: Session = Depends(get_db),
):
    b = db.get(MailBatch, batch_id)
    if not b:
        raise HTTPException(404, "Mail batch not found")
    if body.name is not None and body.name.strip():
        b.name = body.name.strip()
    if body.template_id is not None:
        if not db.get(MailTemplate, body.template_id):
            raise HTTPException(404, "Template not found")
        b.template_id = body.template_id
    if body.clear_sender_profile:
        from_name, from_email, profile_id, _ = _resolve_sender_identity(db, None)
        b.sender_profile_id = profile_id
        b.from_name = from_name
        b.from_email = from_email
    elif body.sender_profile_id is not None:
        from_name, from_email, profile_id, _ = _resolve_sender_identity(db, body.sender_profile_id)
        b.sender_profile_id = profile_id
        b.from_name = from_name
        b.from_email = from_email
    if body.extra_instructions is not None:
        b.extra_instructions = body.extra_instructions.strip() or None
    db.commit()
    db.refresh(b)
    return _batch_summary_dict(b)


@router.delete("/batches/{batch_id}")
def delete_mail_batch(
    batch_id: int,
    user: User = Depends(require_operator),
    db: Session = Depends(get_db),
):
    b = db.get(MailBatch, batch_id)
    if not b:
        raise HTTPException(404, "Mail batch not found")
    for att in b.attachments:
        delete_file(att.storage_path)
    db.delete(b)
    db.commit()
    return {"ok": True}


# ---------- Recipients (Manual + CSV/Excel Import) ----------

class ManualRecipientIn(BaseModel):
    name: str | None = None
    email: str
    variables: dict[str, Any] | None = None


class ManualRecipientsBatchIn(BaseModel):
    recipients: list[ManualRecipientIn]


def _add_recipient_rows(db: Session, batch: MailBatch, parsed_rows: list[dict]) -> dict:
    existing_emails = {r.recipient_email.lower() for r in batch.recipients}
    added = 0
    skipped = 0
    invalid = 0
    for row in parsed_rows:
        email = (row.get("recipient_email") or "").strip().lower()
        if not email:
            continue
        if not row.get("valid_email", True):
            invalid += 1
        if email in existing_emails:
            skipped += 1
            continue
        existing_emails.add(email)
        name = (row.get("recipient_name") or "").strip() or None
        raw_vars = row.get("variables") or {}
        clean_vars = {normalize_var_key(str(k)): str(v).strip() for k, v in raw_vars.items() if v is not None and str(v).strip()}
        if name and "name" not in clean_vars:
            clean_vars["name"] = name
        clean_vars["email"] = email

        db.add(
            MailRecipientDraft(
                batch_id=batch.id,
                recipient_name=name,
                recipient_email=email,
                variables=clean_vars,
                status="PENDING",
            )
        )
        added += 1

    db.flush()
    refresh_batch_counts(db, batch)
    db.commit()
    return {"added": added, "skipped_duplicates": skipped, "invalid_emails": invalid}


@router.post("/batches/{batch_id}/recipients")
def add_manual_recipients(
    batch_id: int,
    body: ManualRecipientsBatchIn,
    user: User = Depends(require_operator),
    db: Session = Depends(get_db),
):
    batch = db.get(MailBatch, batch_id)
    if not batch:
        raise HTTPException(404, "Mail batch not found")
    if not body.recipients:
        raise HTTPException(422, "Provide at least one recipient")
    parsed = []
    for rec in body.recipients:
        email = rec.email.strip().lower()
        if not email:
            continue
        parsed.append({
            "recipient_name": rec.name.strip() if rec.name else None,
            "recipient_email": email,
            "variables": rec.variables or {},
            "valid_email": "@" in email and "." in email.split("@")[-1],
        })
    return _add_recipient_rows(db, batch, parsed)


@router.post("/batches/{batch_id}/import-file")
async def import_recipients_from_file(
    batch_id: int,
    file: UploadFile = File(...),
    user: User = Depends(require_operator),
    db: Session = Depends(get_db),
):
    batch = db.get(MailBatch, batch_id)
    if not batch:
        raise HTTPException(404, "Mail batch not found")
    content = await file.read()
    if not content:
        raise HTTPException(422, "Uploaded file is empty")
    parsed = parse_recipients_file(file.filename or "", content)
    if not parsed:
        raise HTTPException(422, "No valid rows with an email column found in file")
    return _add_recipient_rows(db, batch, parsed)


class CsvTextImportIn(BaseModel):
    csv_text: str


@router.post("/batches/{batch_id}/import-csv-text")
def import_recipients_from_csv_text(
    batch_id: int,
    body: CsvTextImportIn,
    user: User = Depends(require_operator),
    db: Session = Depends(get_db),
):
    batch = db.get(MailBatch, batch_id)
    if not batch:
        raise HTTPException(404, "Mail batch not found")
    if not body.csv_text.strip():
        raise HTTPException(422, "CSV text is empty")
    parsed = parse_csv_bytes(body.csv_text.encode("utf-8"))
    if not parsed:
        raise HTTPException(422, "No rows with an email column found")
    return _add_recipient_rows(db, batch, parsed)


@router.get("/batches/{batch_id}/sample-csv")
def download_sample_csv(batch_id: int, db: Session = Depends(get_db)):
    batch = db.get(MailBatch, batch_id)
    if not batch:
        raise HTTPException(404, "Mail batch not found")
    cols = ["name", "email"]
    if batch.template:
        for var in extract_mail_template_variables(batch.template):
            if var not in cols and var not in {"full_name", "first_name"}:
                cols.append(var)

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(cols)
    sample_values = {
        "name": "Aarav Sharma",
        "email": "aarav.sharma@example.com",
        "username": "aarav.sharma",
        "password": "TempPass#2026",
        "login_url": "https://learn.aivalytics.com",
    }
    writer.writerow([sample_values.get(c, f"sample_{c}") for c in cols])
    return StreamingResponse(
        io.BytesIO(buf.getvalue().encode("utf-8")),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="send_mail_recipients_sample.csv"'},
    )


class RecipientDraftPatch(BaseModel):
    recipient_name: str | None = None
    recipient_email: str | None = None
    variables: dict[str, Any] | None = None
    subject: str | None = None
    body_text: str | None = None


@router.patch("/batches/{batch_id}/recipients/{draft_id}")
def patch_recipient_draft(
    batch_id: int,
    draft_id: int,
    body: RecipientDraftPatch,
    user: User = Depends(require_operator),
    db: Session = Depends(get_db),
):
    batch = db.get(MailBatch, batch_id)
    if not batch:
        raise HTTPException(404, "Mail batch not found")
    item = db.get(MailRecipientDraft, draft_id)
    if not item or item.batch_id != batch_id:
        raise HTTPException(404, "Recipient draft not found")
    if item.status == "SENT":
        raise HTTPException(409, "Sent emails cannot be modified")

    if body.recipient_name is not None:
        item.recipient_name = body.recipient_name.strip() or None
    if body.recipient_email is not None:
        item.recipient_email = body.recipient_email.strip().lower()
    if body.variables is not None:
        item.variables = {
            normalize_var_key(str(k)): str(v).strip()
            for k, v in body.variables.items()
            if v is not None and str(v).strip()
        }
    if body.subject is not None:
        item.subject = body.subject.strip()
    if body.body_text is not None:
        item.body_text = body.body_text.strip()

    if item.status == "APPROVED" and (body.subject is not None or body.body_text is not None):
        item.status = "DRAFT"

    if item.subject is not None or item.body_text is not None:
        t = batch.template
        t_vars = extract_mail_template_variables(t) if t else []
        v_map = build_variable_map(item.recipient_name, item.recipient_email, item.variables)
        item.validation_report = validate_mail_draft(
            item.recipient_email, item.subject or "", item.body_text or "", t_vars, v_map
        )
        if t:
            item.body_html = render_template_html_for_recipient(
                t,
                body_text=item.body_text or "",
                body_html_snippet=None,
                var_map=v_map,
            )
        else:
            item.body_html = render_email_html(item.body_text or "")

    refresh_batch_counts(db, batch)
    db.commit()
    db.refresh(item)
    return _recipient_dict(item)


@router.delete("/batches/{batch_id}/recipients/{draft_id}")
def delete_recipient_draft(
    batch_id: int,
    draft_id: int,
    user: User = Depends(require_operator),
    db: Session = Depends(get_db),
):
    batch = db.get(MailBatch, batch_id)
    if not batch:
        raise HTTPException(404, "Mail batch not found")
    item = db.get(MailRecipientDraft, draft_id)
    if not item or item.batch_id != batch_id:
        raise HTTPException(404, "Recipient draft not found")
    if item.status == "SENT":
        raise HTTPException(409, "Sent records cannot be deleted")
    db.delete(item)
    db.flush()
    refresh_batch_counts(db, batch)
    db.commit()
    return {"ok": True}


# ---------- Batch Attachments ----------

@router.post("/batches/{batch_id}/attachments", status_code=201)
async def upload_batch_attachments(
    batch_id: int,
    files: list[UploadFile] = File(...),
    user: User = Depends(require_operator),
    db: Session = Depends(get_db),
):
    batch = db.get(MailBatch, batch_id)
    if not batch:
        raise HTTPException(404, "Mail batch not found")
    max_per = get_settings().max_attachments_per_draft
    if len(batch.attachments) + len(files) > max_per:
        raise HTTPException(422, f"Maximum {max_per} attachments per batch")

    created = []
    saved_paths: list[str] = []
    try:
        for upload in files:
            content, original, stored_name, mime_type = await read_upload(upload)
            storage_path = save_bytes(content, stored_name)
            saved_paths.append(storage_path)
            att = MailBatchAttachment(
                batch_id=batch.id,
                filename=stored_name,
                original_filename=original,
                mime_type=mime_type,
                size=len(content),
                storage_path=storage_path,
            )
            db.add(att)
            db.flush()
            created.append(_attachment_dict(att))
        db.commit()
    except Exception:
        db.rollback()
        for p in saved_paths:
            delete_file(p)
        raise
    return {"items": created}


@router.delete("/batches/{batch_id}/attachments/{att_id}")
def delete_batch_attachment(
    batch_id: int,
    att_id: int,
    user: User = Depends(require_operator),
    db: Session = Depends(get_db),
):
    att = db.get(MailBatchAttachment, att_id)
    if not att or att.batch_id != batch_id:
        raise HTTPException(404, "Attachment not found")
    delete_file(att.storage_path)
    db.delete(att)
    db.commit()
    return {"ok": True}


# ---------- Draft Generation (LLM), Approval, Sending ----------

class GenerateDraftsIn(BaseModel):
    regenerate: bool = False
    draft_id: int | None = None
    extra_instructions: str | None = None


@router.post("/batches/{batch_id}/generate-drafts")
def generate_batch_drafts(
    batch_id: int,
    body: GenerateDraftsIn | None = None,
    user: User = Depends(require_operator),
    db: Session = Depends(get_db),
):
    batch = db.get(MailBatch, batch_id)
    if not batch:
        raise HTTPException(404, "Mail batch not found")
    if not batch.template:
        raise HTTPException(422, "Select a template for this batch before generating drafts")

    template = batch.template
    req = body or GenerateDraftsIn()
    if req.extra_instructions is not None:
        batch.extra_instructions = req.extra_instructions.strip() or None

    targets = []
    for r in batch.recipients:
        if req.draft_id is not None and r.id != req.draft_id:
            continue
        if r.status == "SENT":
            continue
        if req.draft_id is not None or req.regenerate or r.status in ("PENDING", "REJECTED"):
            targets.append(r)

    if not targets:
        return {"drafted": 0, "passed": 0, "failed_validation": 0, "errors": []}

    llm = _llm() if template.use_llm else None
    drafted = 0
    passed = 0
    failed_validation = 0
    errors: list[str] = []

    for item in targets:
        try:
            subject, body_text, full_html, report = personalize_mail_item(
                template,
                item.recipient_name,
                item.recipient_email,
                item.variables,
                llm,
                extra_instructions=batch.extra_instructions,
            )
            item.subject = subject
            item.body_text = body_text
            item.body_html = full_html
            item.validation_report = report
            item.status = "DRAFT"
            item.error = None
            drafted += 1
            if report.get("ok"):
                passed += 1
            else:
                failed_validation += 1
        except Exception as exc:
            item.error = str(exc)
            failed_validation += 1
            errors.append(f"{item.recipient_email}: {exc}")

    refresh_batch_counts(db, batch)
    db.commit()
    return {
        "drafted": drafted,
        "passed": passed,
        "failed_validation": failed_validation,
        "errors": errors,
    }


@router.post("/batches/{batch_id}/drafts/{draft_id}/approve")
def approve_recipient_draft(
    batch_id: int,
    draft_id: int,
    user: User = Depends(require_operator),
    db: Session = Depends(get_db),
):
    batch = db.get(MailBatch, batch_id)
    if not batch:
        raise HTTPException(404, "Mail batch not found")
    item = db.get(MailRecipientDraft, draft_id)
    if not item or item.batch_id != batch_id:
        raise HTTPException(404, "Draft not found")
    if item.status not in ("DRAFT", "REJECTED"):
        raise HTTPException(409, f"Draft status is {item.status}; only DRAFT/REJECTED can be approved")
    if not item.validation_report or not item.validation_report.get("ok"):
        raise HTTPException(422, f"Draft failed validation: {item.validation_report}")

    item.status = "APPROVED"
    item.approved_by_id = user.id
    item.approved_at = utcnow()
    refresh_batch_counts(db, batch)
    db.commit()
    return {"ok": True}


@router.post("/batches/{batch_id}/drafts/{draft_id}/reject")
def reject_recipient_draft(
    batch_id: int,
    draft_id: int,
    user: User = Depends(require_operator),
    db: Session = Depends(get_db),
):
    batch = db.get(MailBatch, batch_id)
    if not batch:
        raise HTTPException(404, "Mail batch not found")
    item = db.get(MailRecipientDraft, draft_id)
    if not item or item.batch_id != batch_id:
        raise HTTPException(404, "Draft not found")
    if item.status not in ("DRAFT", "APPROVED"):
        raise HTTPException(409, f"Draft status is {item.status}")
    item.status = "REJECTED"
    refresh_batch_counts(db, batch)
    db.commit()
    return {"ok": True}


@router.post("/batches/{batch_id}/approve-all")
def approve_all_recipient_drafts(
    batch_id: int,
    user: User = Depends(require_operator),
    db: Session = Depends(get_db),
):
    batch = db.get(MailBatch, batch_id)
    if not batch:
        raise HTTPException(404, "Mail batch not found")
    approved = 0
    now = utcnow()
    for item in batch.recipients:
        if item.status == "DRAFT" and item.validation_report and item.validation_report.get("ok"):
            item.status = "APPROVED"
            item.approved_by_id = user.id
            item.approved_at = now
            approved += 1
    refresh_batch_counts(db, batch)
    db.commit()
    return {"ok": True, "approved": approved}


class SendMailBatchIn(BaseModel):
    sender_profile_id: int | None = None
    respect_quota: bool = True


@router.post("/batches/{batch_id}/send")
def send_batch_emails(
    batch_id: int,
    body: SendMailBatchIn | None = None,
    user: User = Depends(require_operator),
    db: Session = Depends(get_db),
):
    batch = db.get(MailBatch, batch_id)
    if not batch:
        raise HTTPException(404, "Mail batch not found")
    req = body or SendMailBatchIn()
    profile_id_to_use = req.sender_profile_id if req.sender_profile_id is not None else batch.sender_profile_id
    from_name, from_email, resolved_profile_id, profile_label = _resolve_sender_identity(
        db, profile_id_to_use
    )
    batch.sender_profile_id = resolved_profile_id
    provider = _smtp_sender()
    stats = send_mail_batch(
        db,
        batch,
        provider,
        from_name=from_name,
        from_email=from_email,
        respect_quota=req.respect_quota,
    )
    return {
        **stats,
        "from_name": from_name,
        "from_email": from_email,
        "sender_label": profile_label,
    }
