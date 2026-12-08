"""Placeholder extraction, LLM personalization, HTML compilation, and validation for Send Mail."""

import json
import re
from typing import Any

from sqlalchemy.orm import Session

from app.email_builder.compiler import (
    compile_email_html,
    normalize_editor_config,
    starter_credentials_config,
    starter_pm_programme_config,
    starter_simple_text_config,
)
from app.email_builder.sanitizer import html_to_plain_text, sanitize_email_html
from app.llm.base import LLMProvider
from app.models.send_mail import MailTemplate
from app.send_mail.renderer import render_email_html

# Matches {{name}}, {{ username }}, [Name], [Login URL]
_CURLY_RE = re.compile(r"\{\{\s*([a-zA-Z0-9_ .-]+?)\s*\}\}")
_BRACKET_RE = re.compile(r"\[([A-Za-z][A-Za-z0-9_ .-]{0,40})\]")
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

# Leaked placeholder checks (excluding markdown links like [link](url))
_LEAK_RES = [
    re.compile(r"\{\{[^}]+\}\}"),
    re.compile(r"\[[A-Za-z][A-Za-z0-9_ .-]{1,40}\](?!\()"),
    re.compile(r"<[A-Z][A-Z _]{2,30}>"),
]

SYSTEM_PROMPT = """You personalize email templates for individual recipients (onboarding, credentials, announcements, or direct communication).

Rules you MUST follow:
1. Base the email on the provided TEMPLATE (keep its core message, section headings, bullet points, facts, mentor names, and sign-off intact unless PERSONALIZATION INSTRUCTIONS ask to adjust them).
2. Personalize the greeting, opening line, and appropriate remarks for this specific recipient using ONLY facts from RECIPIENT DATA. Never invent credentials, dates, achievements, or details not in the template or RECIPIENT DATA.
3. Every exact credential or identifier from RECIPIENT DATA (such as username, password, email, ID, link, cohort, or code) that belongs in the email MUST appear verbatim and completely unchanged.
4. Replace ALL template placeholders ({{...}} or [...]) with the recipient's real values. Never leave any placeholder brackets in the output.
5. Keep formatting clean: if HTML BODY is provided, preserve clean safe HTML formatting tags (<p>, <strong>, <em>, <u>, <ul>, <li>, <a href="...">, <br>) and inline styles. Never output scripts.

Return JSON only:
{"subject": "personalized email subject line", "body_html": "personalized HTML email body using <p>, <ul>, <li>, <strong>, <a> tags", "body_text": "full personalized plain-text email body"}"""


DEFAULT_AI_NATIVE_PM_BODY = """Hi {{name}},

Welcome to the AI-Native PM Programme. We're truly glad you're here.

Taking this step says a lot about you. While most people are still wondering how AI will affect their careers, you've decided to get ahead of it. That decision is the hardest part, and you've already made it.

Here's what the next few months look like.

You won't just learn about AI. You'll use it, build with it and lead with it. Every week, we'll decode how real AI-native companies work, and you'll apply the same thinking to real projects. By the end, you won't just talk about what you know. You'll be able to show it.

WHAT YOU'RE WORKING TOWARDS
- 4 certifications: AI Foundation, AI Agents & Orchestration, AI-Native Project Management and AI-Native Product Management
- 49 real projects for your portfolio
- The confidence to work with AI agents and lead people, a combination very few professionals have today

YOU WON'T DO THIS ALONE
You'll learn from mentors who have done this work in the real world:
- Maaz Patel, lead instructor, who has helped 25+ startups build their MVPs
- David Samuel, with 25+ years in leadership and communication
- Muhammad Raza, with 12+ years helping teams adopt new ways of working
- Yash, our technical mentor, who's there whenever you get stuck

And you'll be part of a community of people just like you: ambitious, curious and ready to grow.

If you've ever thought "I'm not technical enough" or "what if I can't keep up", let that go. The programme starts from zero, and we'll be with you at every step. All you need to bring is your curiosity and your commitment.

We're excited to see where this takes you.

Welcome aboard!
Team AIValytics"""


def apply_editor_config_to_mail_template(
    template: MailTemplate,
    cfg: dict[str, Any],
    *,
    template_type: str | None = None,
) -> None:
    """Normalize editor_config, compile HTML, and sync header/footer/plain-text fields."""
    norm = normalize_editor_config(cfg, template_type=template_type or template.template_type)
    norm["body_html"] = sanitize_email_html(norm.get("body_html", ""))
    template.template_type = norm["template_type"]
    template.editor_config = norm
    template.header_config = norm.get("header")
    template.footer_config = norm.get("footer")
    template.html_content = compile_email_html(norm, template_type=norm["template_type"])
    plain = html_to_plain_text(norm["body_html"])
    if plain:
        template.body_template = plain


def ensure_default_templates(db: Session) -> None:
    """Seed HTML starter templates when empty, and upgrade legacy text-only rows in place."""
    existing = db.query(MailTemplate).order_by(MailTemplate.id).all()
    if not existing:
        pm_cfg = starter_pm_programme_config()
        cred_cfg = starter_credentials_config()
        simple_cfg = starter_simple_text_config()

        t1 = MailTemplate(
            name="AI-Native PM Programme — Welcome Onboarding",
            category="Onboarding",
            description="Branded marketing welcome email (Virgin America style) with editable top bar, hero, CTA, and mentor highlights.",
            template_type="branded_marketing",
            subject_template="Welcome aboard, {{name}} — AI-Native PM Programme",
            body_template=DEFAULT_AI_NATIVE_PM_BODY,
            personalization_instructions=(
                "Keep the full programme structure, milestones, and mentor list intact. "
                "Personalize the greeting and opening warmth naturally using the recipient's name "
                "and any extra recipient fields (like role, company, or cohort) if provided."
            ),
            use_llm=True,
            footer_text="Team AIValytics · Build · Learn · Deploy",
        )
        apply_editor_config_to_mail_template(t1, pm_cfg, template_type="branded_marketing")

        t2 = MailTemplate(
            name="Portal Credentials & Account Setup",
            category="Credentials",
            description="Professional document email (Outskill style) with dark branded header, login details, and portal CTA button.",
            template_type="professional_document",
            subject_template="Your AIValytics login credentials, {{name}}",
            body_template=html_to_plain_text(cred_cfg["body_html"]),
            personalization_instructions=(
                "Personalize the greeting and closing politely for the recipient. "
                "NEVER alter the email, username, temporary password, or portal URL."
            ),
            use_llm=True,
            footer_text="Team AIValytics · Build · Learn · Deploy",
        )
        apply_editor_config_to_mail_template(t2, cred_cfg, template_type="professional_document")

        t3 = MailTemplate(
            name="Simple Personal Outreach Note",
            category="General",
            description="Clean minimal text-style HTML letter with crisp typography and unsubscribe link.",
            template_type="simple_text",
            subject_template="Quick note for {{name}}",
            body_template=html_to_plain_text(simple_cfg["body_html"]),
            personalization_instructions="Keep the message brief, warm, and natural for the recipient.",
            use_llm=True,
            footer_text="Team AIValytics",
        )
        apply_editor_config_to_mail_template(t3, simple_cfg, template_type="simple_text")

        db.add_all([t1, t2, t3])
        db.commit()
        return

    changed = False
    for row in existing:
        if row.editor_config is not None:
            continue
        name_lower = (row.name or "").lower()
        cat_lower = (row.category or "").lower()
        if "pm programme" in name_lower or "onboarding" in cat_lower or row.id == 1:
            cfg = starter_pm_programme_config()
            if row.banner_filename:
                cfg["header"]["banner_url"] = f"/assets/email/{row.banner_filename}"
            apply_editor_config_to_mail_template(row, cfg, template_type="branded_marketing")
            changed = True
        elif "credential" in name_lower or "credential" in cat_lower or row.id == 2:
            cfg = starter_credentials_config()
            if row.banner_filename:
                cfg["header"]["banner_url"] = f"/assets/email/{row.banner_filename}"
            apply_editor_config_to_mail_template(row, cfg, template_type="professional_document")
            changed = True
        else:
            cfg = starter_simple_text_config()
            paras = [f"<p>{p.strip().replace(chr(10), '<br>')}</p>" for p in (row.body_template or "").split("\n\n") if p.strip()]
            if paras:
                cfg["body_html"] = "".join(paras)
            if row.banner_filename:
                cfg["header"]["enabled"] = True
                cfg["header"]["banner_url"] = f"/assets/email/{row.banner_filename}"
            apply_editor_config_to_mail_template(row, cfg, template_type="simple_text")
            changed = True
    if changed:
        db.commit()


def normalize_var_key(raw: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", raw.strip().lower()).strip("_")


def extract_template_variables(subject_template: str, body_template: str) -> list[str]:
    """Return ordered unique variable keys found in subject and body/HTML templates."""
    combined = f"{subject_template or ''}\n{body_template or ''}"
    found: list[str] = []
    seen: set[str] = {"unsubscribe_url"}
    for pattern in (_CURLY_RE, _BRACKET_RE):
        for match in pattern.findall(combined):
            key = normalize_var_key(match)
            if key and key not in seen:
                seen.add(key)
                found.append(key)
    return found


def extract_mail_template_variables(t: MailTemplate) -> list[str]:
    parts = [t.subject_template or "", t.body_template or "", t.html_content or ""]
    return extract_template_variables(parts[0], "\n".join(parts[1:]))


def build_variable_map(
    recipient_name: str | None,
    recipient_email: str,
    variables: dict[str, Any] | None,
) -> dict[str, str]:
    """Combine standard fields and custom variables into a normalized lookup dict."""
    merged: dict[str, str] = {}
    if variables:
        for k, v in variables.items():
            norm = normalize_var_key(str(k))
            if norm and v is not None:
                merged[norm] = str(v).strip()
    if recipient_name and recipient_name.strip():
        merged.setdefault("name", recipient_name.strip())
        merged.setdefault("full_name", recipient_name.strip())
        merged.setdefault("first_name", recipient_name.strip().split()[0])
    if recipient_email and recipient_email.strip():
        merged["email"] = recipient_email.strip()
    return merged


def substitute_placeholders(text: str, var_map: dict[str, str]) -> str:
    """Replace {{var}} and [Var] placeholders when matching values exist."""
    if not text:
        return ""

    def _replace_curly(match: re.Match) -> str:
        key = normalize_var_key(match.group(1))
        return var_map.get(key, match.group(0))

    def _replace_bracket(match: re.Match) -> str:
        key = normalize_var_key(match.group(1))
        return var_map.get(key, match.group(0))

    out = _CURLY_RE.sub(_replace_curly, text)
    out = _BRACKET_RE.sub(_replace_bracket, out)
    return out


def validate_mail_draft(
    recipient_email: str,
    subject: str,
    body_text: str,
    template_vars: list[str],
    var_map: dict[str, str],
) -> dict:
    """Deterministic checks before a personalized mail draft can be approved."""
    errors: list[str] = []
    warnings: list[str] = []

    if not recipient_email or not _EMAIL_RE.match(recipient_email.strip()):
        errors.append("invalid recipient email address")
    if not subject or not subject.strip():
        errors.append("subject is empty")
    elif len(subject.strip()) > 250:
        errors.append("subject exceeds 250 characters")
    if not body_text or len(body_text.strip()) < 20:
        errors.append("email body is too short")

    combined = f"{subject or ''}\n{body_text or ''}"
    for regex in _LEAK_RES:
        leaked = regex.findall(combined)
        if leaked:
            errors.append(f"unreplaced placeholder leaked: {leaked[:3]}")

    sensitive_keys = {"username", "password", "pass", "temp_password", "code", "otp", "token", "login_url"}
    for key in template_vars:
        val = var_map.get(key, "").strip()
        if not val:
            warnings.append(f"missing value for template variable '{key}'")
        elif key in sensitive_keys and val not in combined:
            errors.append(f"exact value for '{key}' was altered or omitted")

    return {"ok": not errors, "errors": errors, "warnings": warnings}


def _parse_llm_json(raw: str) -> dict:
    if not raw or not raw.strip():
        raise ValueError("empty response from LLM")
    cleaned = re.sub(r"<think>.*?</think>", "", raw, flags=re.DOTALL).strip()
    cleaned = re.sub(r"```(?:json)?\s*", "", cleaned).replace("```", "").strip()
    match = re.search(r"\{.*\}", cleaned, flags=re.DOTALL)
    if match:
        cleaned = match.group(0)
    data = json.loads(cleaned, strict=False)
    if not isinstance(data, dict):
        raise ValueError("expected a JSON object")
    return data


def _plain_to_html_paragraphs(text: str) -> str:
    paras = []
    for block in (text or "").strip().split("\n\n"):
        lines = [line.strip() for line in block.splitlines() if line.strip()]
        if not lines:
            continue
        if all(l.startswith("- ") or l.startswith("* ") for l in lines):
            items = "".join(f"<li>{l[2:].strip()}</li>" for l in lines)
            paras.append(f"<ul>{items}</ul>")
        else:
            paras.append(f"<p>{'<br>'.join(lines)}</p>")
    return "".join(paras)


def render_template_html_for_recipient(
    template: MailTemplate,
    *,
    body_text: str,
    body_html_snippet: str | None,
    var_map: dict[str, str],
    unsubscribe_url_value: str = "#unsubscribe",
) -> str:
    """Compile full email-client HTML for a recipient using editor_config or legacy fallback."""
    full_vars = {**var_map, "unsubscribe_url": unsubscribe_url_value}
    if template.editor_config:
        cfg = normalize_editor_config(template.editor_config, template_type=template.template_type)
        raw_compiled = compile_email_html(
            cfg,
            body_html_override=body_html_snippet or _plain_to_html_paragraphs(body_text),
            template_type=cfg["template_type"],
        )
        return substitute_placeholders(raw_compiled, full_vars)

    banner_src = f"/assets/email/{template.banner_filename}" if template.banner_filename else None
    return render_email_html(
        body_text,
        banner_src=banner_src,
        banner_alt=template.banner_alt or template.name,
        banner_link_url=template.banner_link_url,
        footer_text=template.footer_text,
    )


def personalize_mail_item(
    template: MailTemplate,
    recipient_name: str | None,
    recipient_email: str,
    variables: dict[str, Any] | None,
    llm: LLMProvider | None,
    *,
    extra_instructions: str | None = None,
    max_attempts: int = 2,
    unsubscribe_url_value: str = "#unsubscribe",
) -> tuple[str, str, str, dict]:
    """Generate personalized (subject, body_text, body_html, validation_report)."""
    var_map = build_variable_map(recipient_name, recipient_email, variables)
    template_vars = extract_mail_template_variables(template)

    raw_body_html = (template.editor_config or {}).get("body_html") if template.editor_config else None
    pre_subject = substitute_placeholders(template.subject_template, var_map).strip()
    pre_body_text = substitute_placeholders(template.body_template, var_map).strip()
    pre_body_html = substitute_placeholders(raw_body_html, var_map).strip() if raw_body_html else ""

    if not template.use_llm or llm is None:
        final_text = pre_body_text or html_to_plain_text(pre_body_html)
        full_html = render_template_html_for_recipient(
            template,
            body_text=final_text,
            body_html_snippet=pre_body_html or None,
            var_map=var_map,
            unsubscribe_url_value=unsubscribe_url_value,
        )
        report = validate_mail_draft(recipient_email, pre_subject, final_text, template_vars, var_map)
        return pre_subject, final_text, full_html, report

    instructions_parts = []
    if template.personalization_instructions and template.personalization_instructions.strip():
        instructions_parts.append(template.personalization_instructions.strip())
    if extra_instructions and extra_instructions.strip():
        instructions_parts.append(extra_instructions.strip())
    instructions_block = "\n".join(instructions_parts) or (
        "Personalize the greeting and tone naturally for this recipient while keeping the template intact."
    )

    recipient_json = json.dumps(var_map, indent=2, ensure_ascii=False)
    body_section = (
        f"HTML BODY TEMPLATE (pre-filled):\n{pre_body_html}\n\nPLAIN BODY REFERENCE:\n{pre_body_text}"
        if pre_body_html
        else f"BODY TEMPLATE (pre-filled):\n{pre_body_text}"
    )
    base_prompt = (
        f"RECIPIENT DATA:\n{recipient_json}\n\n"
        f"PERSONALIZATION INSTRUCTIONS:\n{instructions_block}\n\n"
        f"SUBJECT TEMPLATE (pre-filled):\n{pre_subject}\n\n"
        f"{body_section}"
    )

    subject = pre_subject
    body_text = pre_body_text
    body_html_snippet = pre_body_html
    report = {"ok": False, "errors": ["not generated"], "warnings": []}
    prompt = base_prompt

    for _ in range(max_attempts):
        raw = llm.complete(SYSTEM_PROMPT, prompt, max_tokens=2200)
        try:
            data = _parse_llm_json(raw)
        except (ValueError, json.JSONDecodeError) as exc:
            report = {"ok": False, "errors": [f"invalid JSON from LLM: {exc}"], "warnings": []}
            prompt = f"{base_prompt}\n\nPrevious response was not valid JSON ({exc}). Return valid JSON only."
            continue

        subject = substitute_placeholders(str(data.get("subject") or pre_subject).strip(), var_map)
        candidate_html = str(data.get("body_html") or "").strip()
        candidate_text = str(data.get("body_text") or "").strip()

        if candidate_html:
            body_html_snippet = sanitize_email_html(substitute_placeholders(candidate_html, var_map))
            body_text = substitute_placeholders(candidate_text, var_map) or html_to_plain_text(body_html_snippet)
        else:
            body_text = substitute_placeholders(candidate_text or pre_body_text, var_map)
            body_html_snippet = _plain_to_html_paragraphs(body_text)

        report = validate_mail_draft(recipient_email, subject, body_text, template_vars, var_map)
        if report["ok"]:
            break
        prompt = (
            f"{base_prompt}\n\nYour previous draft failed validation: {report['errors']}. "
            "Fix those issues and preserve all exact recipient values."
        )

    full_html = render_template_html_for_recipient(
        template,
        body_text=body_text,
        body_html_snippet=body_html_snippet or None,
        var_map=var_map,
        unsubscribe_url_value=unsubscribe_url_value,
    )
    return subject, body_text, full_html, report


def personalize_for_recipient(
    template: MailTemplate,
    recipient_name: str | None,
    recipient_email: str,
    variables: dict[str, Any] | None,
    llm: LLMProvider | None,
    *,
    extra_instructions: str | None = None,
    max_attempts: int = 2,
) -> tuple[str, str, dict]:
    """Backward-compatible wrapper returning (subject, body_text, validation_report)."""
    subject, body_text, _, report = personalize_mail_item(
        template,
        recipient_name,
        recipient_email,
        variables,
        llm,
        extra_instructions=extra_instructions,
        max_attempts=max_attempts,
    )
    return subject, body_text, report
