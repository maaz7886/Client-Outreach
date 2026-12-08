"""API endpoints for the Visual HTML Email Template Builder."""

from typing import Any

from fastapi import APIRouter, Depends, File, UploadFile
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require_operator
from app.core.db import get_db
from app.email_builder.assets import store_builder_image
from app.email_builder.compiler import (
    compile_email_html,
    default_editor_config,
    normalize_editor_config,
    starter_configs_map,
)
from app.email_builder.sanitizer import html_to_plain_text
from app.models import User
from app.models.send_mail import EmailAsset
from app.send_mail.personalize import extract_template_variables, substitute_placeholders

router = APIRouter(
    prefix="/email-builder",
    tags=["email-builder"],
    dependencies=[Depends(get_current_user)],
)


@router.get("/presets")
def get_builder_presets():
    """Return default configurations and starter layouts for all 3 template types."""
    starters = starter_configs_map()
    return {
        "types": [
            {
                "id": "simple_text",
                "name": "Simple Text Email",
                "description": "Clean, minimal letter-style email with crisp typography and unsubscribe footer.",
                "config": starters["simple_text"],
            },
            {
                "id": "professional_document",
                "name": "Professional Document Email",
                "description": "Outskill-inspired dark/branded header banner with structured white document body and CTA.",
                "config": starters["professional_document"],
            },
            {
                "id": "branded_marketing",
                "name": "Branded Marketing Email",
                "description": "Virgin America-inspired top brand strip, bold hero block with CTA, rich body, and branded footer.",
                "config": starters["branded_marketing"],
            },
        ],
        "defaults": {
            "simple_text": default_editor_config("simple_text"),
            "professional_document": default_editor_config("professional_document"),
            "branded_marketing": default_editor_config("branded_marketing"),
        },
    }


@router.post("/upload-image")
async def upload_builder_image(
    file: UploadFile = File(...),
    user: User = Depends(require_operator),
    db: Session = Depends(get_db),
):
    info = await store_builder_image(file)
    asset = EmailAsset(
        stored_filename=info["stored_filename"],
        original_filename=info["original_filename"],
        mime_type=info["mime_type"],
        size=info["size"],
        storage_path=info["storage_path"],
        public_url=info["url"],
        storage_backend=info["storage_backend"],
    )
    db.add(asset)
    db.commit()
    db.refresh(asset)
    return {
        "id": asset.id,
        "url": asset.public_url,
        "stored_filename": asset.stored_filename,
        "original_filename": asset.original_filename,
        "mime_type": asset.mime_type,
        "size": asset.size,
        "storage_backend": asset.storage_backend,
    }


class CompilePreviewIn(BaseModel):
    template_type: str | None = None
    subject_template: str = ""
    editor_config: dict[str, Any]
    sample_variables: dict[str, str] | None = None


@router.post("/compile")
def compile_builder_preview(body: CompilePreviewIn):
    normalized = normalize_editor_config(body.editor_config, template_type=body.template_type)
    compiled_html = compile_email_html(normalized, template_type=normalized["template_type"])
    plain_text = html_to_plain_text(normalized.get("body_html", ""))
    sample_vars = {
        "name": "Maaz Patel",
        "company": "AIValytics",
        "email": "maaz@aivalytics.com",
        "college": "IIT Bombay",
        "username": "maaz.patel",
        "password": "TempPass#2026",
        "login_url": "https://platform.aivalytics.com",
        "unsubscribe_url": "#unsubscribe",
    }
    if body.sample_variables:
        sample_vars.update({k.lower(): str(v) for k, v in body.sample_variables.items() if v is not None})

    preview_html = substitute_placeholders(compiled_html, sample_vars)
    preview_subject = substitute_placeholders(body.subject_template, sample_vars)
    variables = extract_template_variables(body.subject_template, compiled_html)

    return {
        "editor_config": normalized,
        "html_content": compiled_html,
        "preview_html": preview_html,
        "preview_subject": preview_subject,
        "plain_text": plain_text,
        "variables": [v for v in variables if v != "unsubscribe_url"],
    }
