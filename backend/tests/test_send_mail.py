"""Tests for the standalone Send Mail workflow: templates, banner upload,
CSV/XLSX import, LLM personalization + credential validation, approval, and sending."""

import io
import json
from email import message_from_string

import openpyxl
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
from app.models import Base, SenderProfile, User, UserRole
from app.models.send_mail import MailTemplate
from app.send_mail.importer import parse_recipients_file
from app.send_mail.personalize import (
    DEFAULT_AI_NATIVE_PM_BODY,
    extract_template_variables,
    personalize_for_recipient,
)
from app.send_mail.renderer import render_email_html
from app.sender.providers import EmailAttachment, InlineImage, OutgoingEmail, SendResult, SMTPSender

TEST_SETTINGS = Settings(
    jwt_secret="test-secret",
    sender_name="AIValytics",
    sender_email="outreach@aivalytics.com",
    daily_send_cap=25,
    hourly_send_cap=10,
    _env_file=None,
)


class FakeLLM:
    def __init__(self, tamper_password: bool = False):
        self.tamper_password = tamper_password

    def complete(self, system: str, user: str, *, max_tokens: int = 1800) -> str:
        # Parse RECIPIENT DATA JSON block from prompt
        marker = "RECIPIENT DATA:\n"
        end_marker = "\n\nPERSONALIZATION INSTRUCTIONS:"
        raw_json = user.split(marker, 1)[1].split(end_marker, 1)[0]
        data = json.loads(raw_json)
        name = data.get("name", "Learner")
        username = data.get("username", "")
        password = data.get("password", "")
        login_url = data.get("login_url", "")
        if self.tamper_password and password:
            password = "WRONG_PASSWORD"
        body = f"Hi {name},\n\nWelcome to AIValytics!"
        if username or password or login_url:
            body += f"\n- Username: {username}\n- Password: {password}\n- URL: {login_url}"
        return json.dumps({"subject": f"Welcome, {name}", "body_text": body})


class FakeSMTPProvider:
    name = "fake-smtp"

    def __init__(self):
        self.sent: list[OutgoingEmail] = []

    def send(self, email: OutgoingEmail) -> SendResult:
        self.sent.append(email)
        return SendResult(ok=True, provider_message_id=f"msg-{len(self.sent)}")


@pytest.fixture()
def client(tmp_path, monkeypatch):
    test_settings = Settings(
        jwt_secret="test-secret",
        sender_name="AIValytics",
        sender_email="outreach@aivalytics.com",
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


def test_extract_variables_and_credential_validation():
    vars_found = extract_template_variables(
        "Welcome {{name}}",
        "Hi [Name], your username is {{username}} and temp password is {{password}}.",
    )
    assert vars_found == ["name", "username", "password"]

    tpl = MailTemplate(
        name="Creds",
        subject_template="Welcome {{name}}",
        body_template="Hi {{name}},\nUsername: {{username}}\nPassword: {{password}}",
        use_llm=True,
    )
    subj, body, report = personalize_for_recipient(
        tpl, "Riya Verma", "riya@example.com",
        {"username": "riya.v", "password": "XyZ#9988"},
        FakeLLM(tamper_password=False),
    )
    assert report["ok"] is True
    assert "riya.v" in body and "XyZ#9988" in body

    _, _, bad_report = personalize_for_recipient(
        tpl, "Riya Verma", "riya@example.com",
        {"username": "riya.v", "password": "XyZ#9988"},
        FakeLLM(tamper_password=True),
    )
    assert bad_report["ok"] is False
    assert any("password" in e for e in bad_report["errors"])


def test_parse_csv_and_xlsx_recipients():
    csv_bytes = b"Name,Email,Username,Password\nAarav,aarav@example.com,aarav01,Pass123\n"
    csv_rows = parse_recipients_file("users.csv", csv_bytes)
    assert len(csv_rows) == 1
    assert csv_rows[0]["recipient_email"] == "aarav@example.com"
    assert csv_rows[0]["variables"]["username"] == "aarav01"
    assert csv_rows[0]["variables"]["password"] == "Pass123"

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(["Full Name", "Email Address", "Cohort", "Password"])
    ws.append(["Meera Nair", "meera@example.com", "Batch-4", "Meera#2026"])
    buf = io.BytesIO()
    wb.save(buf)
    xlsx_rows = parse_recipients_file("students.xlsx", buf.getvalue())
    assert len(xlsx_rows) == 1
    assert xlsx_rows[0]["recipient_name"] == "Meera Nair"
    assert xlsx_rows[0]["recipient_email"] == "meera@example.com"
    assert xlsx_rows[0]["variables"]["cohort"] == "Batch-4"
    assert xlsx_rows[0]["variables"]["password"] == "Meera#2026"


def test_smtp_mime_with_html_inline_banner_and_attachment(monkeypatch):
    captured = {}

    class DummySMTP:
        def __init__(self, host, port, timeout=30):
            pass
        def __enter__(self):
            return self
        def __exit__(self, *args):
            pass
        def starttls(self):
            pass
        def login(self, u, p):
            pass
        def send_message(self, msg):
            captured["raw"] = msg.as_string()

    monkeypatch.setattr("app.sender.providers.smtplib.SMTP", DummySMTP)
    sender = SMTPSender(host="smtp.example.com", port=587, username="u", password="p")
    html_body = render_email_html(DEFAULT_AI_NATIVE_PM_BODY.replace("{{name}}", "Aarav"), banner_src="cid:template-banner")
    res = sender.send(
        OutgoingEmail(
            to="aarav@example.com",
            subject="Welcome Aarav",
            body_text="Plain fallback",
            body_html=html_body,
            from_name="AIValytics",
            from_email="hi@aivalytics.com",
            inline_images=[InlineImage(cid="template-banner", filename="banner.png", content=b"\x89PNG\r\n\x1a\n", mime_type="image/png")],
            attachments=[EmailAttachment(filename="guide.pdf", content=b"%PDF-1.4", mime_type="application/pdf")],
        )
    )
    assert res.ok is True
    parsed = message_from_string(captured["raw"])
    assert parsed["From"] == "AIValytics <hi@aivalytics.com>"
    assert "cid:template-banner" in captured["raw"]
    assert "guide.pdf" in captured["raw"]


def test_send_mail_e2e_api_workflow(client, monkeypatch):
    tc, db, headers = client
    fake_smtp = FakeSMTPProvider()
    monkeypatch.setattr(send_mail_routes, "_llm", lambda: FakeLLM())
    monkeypatch.setattr(send_mail_routes, "_smtp_sender", lambda: fake_smtp)

    # Add hi@aivalytics.com sender profile
    sp = SenderProfile(name="Hi AIValytics", display_name="Team AIValytics", email_address="hi@aivalytics.com", enabled=True)
    db.add(sp)
    db.commit()

    # 1. List templates (auto-seeds starters)
    tpl_resp = tc.get("/api/send-mail/templates", headers=headers)
    assert tpl_resp.status_code == 200
    items = tpl_resp.json()["items"]
    assert len(items) >= 2
    tpl_id = items[1]["id"]  # Credentials template

    # 2. Upload banner PNG to template
    png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"
    b_resp = tc.post(
        f"/api/send-mail/templates/{tpl_id}/banner",
        headers=headers,
        files={"file": ("banner.png", png_bytes, "image/png")},
    )
    assert b_resp.status_code == 200
    assert b_resp.json()["has_banner"] is True

    # 3. Create batch using hi@aivalytics.com
    batch_resp = tc.post(
        "/api/send-mail/batches",
        headers=headers,
        json={"name": "Cohort 4", "template_id": tpl_id, "sender_profile_id": sp.id},
    )
    assert batch_resp.status_code == 201
    batch_id = batch_resp.json()["id"]

    # 4. Add manual recipient + import Excel
    m_resp = tc.post(
        f"/api/send-mail/batches/{batch_id}/recipients",
        headers=headers,
        json={"recipients": [{"name": "Rohan", "email": "rohan@example.com", "variables": {"username": "rohan01", "password": "Pass#1", "login_url": "https://learn.aivalytics.com"}}]},
    )
    assert m_resp.status_code == 200
    assert m_resp.json()["added"] == 1

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(["name", "email", "username", "password", "login_url"])
    ws.append(["Priya", "priya@example.com", "priya02", "Pass#2", "https://learn.aivalytics.com"])
    buf = io.BytesIO()
    wb.save(buf)
    imp_resp = tc.post(
        f"/api/send-mail/batches/{batch_id}/import-file",
        headers=headers,
        files={"file": ("cohort.xlsx", buf.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert imp_resp.status_code == 200
    assert imp_resp.json()["added"] == 1

    # 5. Generate LLM personalized drafts
    gen_resp = tc.post(f"/api/send-mail/batches/{batch_id}/generate-drafts", headers=headers, json={})
    assert gen_resp.status_code == 200
    assert gen_resp.json()["drafted"] == 2
    assert gen_resp.json()["passed"] == 2

    # 6. Approve all
    app_resp = tc.post(f"/api/send-mail/batches/{batch_id}/approve-all", headers=headers)
    assert app_resp.status_code == 200
    assert app_resp.json()["approved"] == 2

    # 7. Send
    send_resp = tc.post(f"/api/send-mail/batches/{batch_id}/send", headers=headers, json={})
    assert send_resp.status_code == 200
    assert send_resp.json()["sent"] == 2
    assert send_resp.json()["from_email"] == "hi@aivalytics.com"
    assert len(fake_smtp.sent) == 2
    cid = fake_smtp.sent[0].inline_images[0].cid
    assert cid in ("email-asset-1", "template-banner")
    assert f"cid:{cid}" in (fake_smtp.sent[0].body_html or "")
