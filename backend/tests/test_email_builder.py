"""Tests for the HTML Email Template Builder: sanitization, compilation,
asset hosting/CID fallback, presets, duplication, and unsubscribe integration."""

import json

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.api.routes.crm as crm_mod
import app.api.routes.send_mail as send_mail_routes
import app.email_builder.assets as assets_mod
import app.sender.links as links_mod
import app.sender.service as service_mod
from app.api.main import create_app
from app.core.config import Settings
from app.core.db import get_db
from app.core.security import hash_password
from app.email_builder.compiler import compile_email_html, starter_configs_map
from app.email_builder.sanitizer import sanitize_email_html, validate_safe_url
from app.models import Base, SuppressionEntry, User, UserRole
from app.models.send_mail import MailTemplate


class FakeSMTPProvider:
    name = "fake-smtp"

    def __init__(self):
        self.sent = []

    def send(self, email):
        from app.sender.providers import SendResult
        self.sent.append(email)
        return SendResult(ok=True, provider_message_id=f"msg-{len(self.sent)}")


class FakeHtmlLLM:
    def complete(self, system: str, user: str, *, max_tokens: int = 2200) -> str:
        marker = "RECIPIENT DATA:\n"
        end_marker = "\n\nPERSONALIZATION INSTRUCTIONS:"
        raw_json = user.split(marker, 1)[1].split(end_marker, 1)[0]
        data = json.loads(raw_json)
        name = data.get("name", "Learner")
        username = data.get("username", "")
        password = data.get("password", "")
        login_url = data.get("login_url", "")
        html_body = (
            f"<p>Hi <strong>{name}</strong>,</p>"
            f"<p>Welcome aboard! Your details:</p>"
            f"<ul><li>Username: {username}</li><li>Password: {password}</li></ul>"
            f'<p><a href="{login_url}">Portal</a></p>'
        )
        return json.dumps({
            "subject": f"Welcome, {name}",
            "body_html": html_body,
            "body_text": f"Hi {name}, Username: {username}, Password: {password}, URL: {login_url}",
        })


@pytest.fixture()
def app_client(tmp_path, monkeypatch):
    test_settings = Settings(
        jwt_secret="test-secret-key-with-at-least-32-chars",
        public_base_url="http://localhost:8000",
        sender_name="AIValytics",
        sender_email="hi@aivalytics.com",
        attachment_storage_dir=str(tmp_path / "attachments"),
        daily_send_cap=25,
        hourly_send_cap=10,
        _env_file=None,
    )
    monkeypatch.setattr(service_mod, "get_settings", lambda: test_settings)
    monkeypatch.setattr(links_mod, "get_settings", lambda: test_settings)
    monkeypatch.setattr("app.core.security.get_settings", lambda: test_settings)
    monkeypatch.setattr("app.sender.storage.get_settings", lambda: test_settings)
    monkeypatch.setattr(assets_mod, "get_settings", lambda: test_settings)
    monkeypatch.setattr(crm_mod, "get_settings", lambda: test_settings)
    monkeypatch.setattr(send_mail_routes, "get_settings", lambda: test_settings)

    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, expire_on_commit=False)

    app = create_app()

    def _get_db():
        db = factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _get_db
    session = factory()
    user = User(
        email="admin@aivalytics.com",
        full_name="Admin",
        hashed_password=hash_password("secret123"),
        role=UserRole.ADMIN,
    )
    session.add(user)
    session.commit()

    tc = TestClient(app)
    resp = tc.post("/auth/login", json={"email": "admin@aivalytics.com", "password": "secret123"})
    headers = {"Authorization": f"Bearer {resp.json()['access_token']}"}
    yield tc, session, headers
    session.close()


def test_sanitizer_blocks_xss_and_unsafe_urls():
    dirty = (
        '<p style="color:#111111;background-image:url(javascript:alert(1))" onclick="evil()">Hello</p>'
        '<script>alert("xss")</script>'
        '<iframe src="https://evil.com"></iframe>'
        '<a href="javascript:alert(1)">Bad Link</a>'
        '<a href="https://aivalytics.com">Good Link</a>'
        '<ul><li><strong>Item 1</strong></li></ul>'
    )
    clean = sanitize_email_html(dirty)
    assert "<script" not in clean.lower()
    assert "alert(" not in clean
    assert "<iframe" not in clean.lower()
    assert "onclick" not in clean.lower()
    assert "background-image" not in clean.lower()
    assert 'href="https://aivalytics.com"' in clean
    assert "<strong>Item 1</strong>" in clean
    assert validate_safe_url("javascript:alert(1)") is None
    assert validate_safe_url("https://aivalytics.com") == "https://aivalytics.com"
    assert validate_safe_url("{{login_url}}") == "{{login_url}}"


def test_compiler_generates_table_based_inline_html_for_all_types():
    starters = starter_configs_map()
    assert set(starters.keys()) == {"simple_text", "professional_document", "branded_marketing"}

    for t_type, cfg in starters.items():
        compiled = compile_email_html(cfg, template_type=t_type)
        assert "<table" in compiled
        assert 'role="presentation"' in compiled
        assert "<script" not in compiled.lower()
        assert "<!--[if mso]>" in compiled
        assert "{{unsubscribe_url}}" in compiled

    assert "WELCOME ABOARD" in compile_email_html(starters["branded_marketing"])
    assert "Temporary Password" in compile_email_html(starters["professional_document"])


def test_presets_image_upload_legacy_upgrade_duplicate_and_unsubscribe(app_client, monkeypatch):
    tc, db, headers = app_client
    fake_smtp = FakeSMTPProvider()
    monkeypatch.setattr(send_mail_routes, "_llm", lambda: FakeHtmlLLM())
    monkeypatch.setattr(send_mail_routes, "_smtp_sender", lambda: fake_smtp)

    # 1. Presets endpoint
    presets_resp = tc.get("/api/email-builder/presets", headers=headers)
    assert presets_resp.status_code == 200
    assert len(presets_resp.json()["types"]) == 3

    # 2. Upload PNG logo & reject SVG
    svg_resp = tc.post(
        "/api/email-builder/upload-image",
        headers=headers,
        files={"file": ("logo.svg", b"<svg></svg>", "image/svg+xml")},
    )
    assert svg_resp.status_code == 422

    png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"
    up_resp = tc.post(
        "/api/email-builder/upload-image",
        headers=headers,
        files={"file": ("logo.png", png_bytes, "image/png")},
    )
    assert up_resp.status_code == 200
    asset_url = up_resp.json()["url"]
    assert asset_url.startswith("/assets/email/")

    # Public asset GET works
    asset_get = tc.get(asset_url)
    assert asset_get.status_code == 200
    assert asset_get.content == png_bytes

    # 3. Seed legacy text-only rows and verify automatic upgrade to rich HTML templates
    db.add(MailTemplate(
        name="AI-Native PM Programme — Welcome Onboarding",
        category="Onboarding",
        subject_template="Welcome {{name}}",
        body_template="Hi {{name}}",
    ))
    db.add(MailTemplate(
        name="Portal Credentials & Account Setup",
        category="Credentials",
        subject_template="Creds {{name}}",
        body_template="Hi {{name}} {{username}} {{password}}",
    ))
    db.commit()

    list_resp = tc.get("/api/send-mail/templates", headers=headers)
    assert list_resp.status_code == 200
    tpls = list_resp.json()["items"]
    assert tpls[0]["template_type"] == "branded_marketing"
    assert tpls[0]["editor_config"] is not None
    assert "WELCOME ABOARD" in tpls[0]["html_content"]
    assert tpls[1]["template_type"] == "professional_document"
    assert tpls[1]["editor_config"] is not None

    # 4. Update header logo + duplicate template
    cfg = tpls[1]["editor_config"]
    cfg["header"]["logo_url"] = asset_url
    patch_resp = tc.patch(
        f"/api/send-mail/templates/{tpls[1]['id']}",
        headers=headers,
        json={"editor_config": cfg},
    )
    assert patch_resp.status_code == 200
    assert asset_url in patch_resp.json()["html_content"]

    dup_resp = tc.post(f"/api/send-mail/templates/{tpls[1]['id']}/duplicate", headers=headers)
    assert dup_resp.status_code == 201
    assert "(Copy)" in dup_resp.json()["name"]
    dup_id = dup_resp.json()["id"]

    # 5. Send Mail E2E with HTML template + local CID image resolution + real unsubscribe link
    batch_resp = tc.post("/api/send-mail/batches", headers=headers, json={"template_id": dup_id})
    assert batch_resp.status_code == 201
    batch_id = batch_resp.json()["id"]

    tc.post(
        f"/api/send-mail/batches/{batch_id}/recipients",
        headers=headers,
        json={"recipients": [{
            "name": "Maaz Patel",
            "email": "maaz@example.com",
            "variables": {"username": "maaz.p", "password": "Pass#99", "login_url": "https://learn.aivalytics.com"},
        }]},
    )
    gen_resp = tc.post(f"/api/send-mail/batches/{batch_id}/generate-drafts", headers=headers, json={})
    assert gen_resp.status_code == 200
    assert gen_resp.json()["passed"] == 1

    tc.post(f"/api/send-mail/batches/{batch_id}/approve-all", headers=headers)
    send_resp = tc.post(f"/api/send-mail/batches/{batch_id}/send", headers=headers, json={})
    assert send_resp.status_code == 200
    assert send_resp.json()["sent"] == 1

    outgoing = fake_smtp.sent[0]
    assert "<table" in outgoing.body_html
    assert "cid:email-asset-1" in outgoing.body_html
    assert len(outgoing.inline_images) == 1
    assert "/u/mail/" in outgoing.body_html

    # 6. Clicking unsubscribe link suppresses email
    import re
    unsub_match = re.search(r"http://localhost:8000(/u/mail/[^\"']+)", outgoing.body_html)
    assert unsub_match
    u_resp = tc.get(unsub_match.group(1))
    assert u_resp.status_code == 200
    assert db.query(SuppressionEntry).filter_by(email="maaz@example.com").count() == 1

    # 7. College Outreach /api/templates supports both classic text and HTML builder + duplicate
    outreach_html_resp = tc.post(
        "/api/templates",
        headers=headers,
        json={
            "name": "College HTML Invite",
            "template_mode": "html_builder",
            "template_type": "professional_document",
            "subject_template": "AI Workshop for {{college}}",
            "editor_config": cfg,
        },
    )
    assert outreach_html_resp.status_code == 201
    assert outreach_html_resp.json()["template_mode"] == "html_builder"
    oid = outreach_html_resp.json()["id"]
    o_dup = tc.post(f"/api/templates/{oid}/duplicate", headers=headers)
    assert o_dup.status_code == 201
    assert o_dup.json()["name"] == "College HTML Invite (Copy)"
