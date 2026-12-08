"""HTML email rendering for Send Mail drafts with optional inline banner image."""

import html
import re

_URL_RE = re.compile(r"(https?://[^\s<]+)")


def _linkify_escaped(escaped_text: str) -> str:
    return _URL_RE.sub(
        r'<a href="\1" style="color:#1a5c38;text-decoration:underline;" target="_blank">\1</a>',
        escaped_text,
    )


def _format_body_blocks(body_text: str) -> str:
    """Convert plain-text paragraphs, ALL-CAPS headings, and '- ' bullets to email-safe HTML."""
    lines = (body_text or "").replace("\r\n", "\n").split("\n")
    html_parts: list[str] = []
    bullet_buf: list[str] = []
    para_buf: list[str] = []

    def flush_bullets() -> None:
        if not bullet_buf:
            return
        items = "".join(
            f'<li style="margin:0 0 6px 0;line-height:1.6;">{_linkify_escaped(html.escape(item))}</li>'
            for item in bullet_buf
        )
        html_parts.append(
            f'<ul style="margin:8px 0 16px 0;padding-left:20px;color:#1f2937;font-size:15px;">{items}</ul>'
        )
        bullet_buf.clear()

    def flush_para() -> None:
        if not para_buf:
            return
        joined = "<br>".join(_linkify_escaped(html.escape(line)) for line in para_buf)
        html_parts.append(
            f'<p style="margin:0 0 14px 0;font-size:15px;line-height:1.65;color:#1f2937;">{joined}</p>'
        )
        para_buf.clear()

    for raw_line in lines:
        stripped = raw_line.strip()
        if not stripped:
            flush_bullets()
            flush_para()
            continue

        if stripped.startswith("- ") or stripped.startswith("* "):
            flush_para()
            bullet_buf.append(stripped[2:].strip())
            continue

        # Detect ALL-CAPS section heading (at least 4 letters, no lowercase, not ending with '.')
        alpha = "".join(ch for ch in stripped if ch.isalpha())
        if len(alpha) >= 4 and stripped == stripped.upper() and not stripped.endswith("."):
            flush_bullets()
            flush_para()
            html_parts.append(
                f'<h3 style="margin:20px 0 8px 0;font-size:12px;font-weight:800;'
                f'letter-spacing:0.08em;text-transform:uppercase;color:#0f3622;">'
                f"{html.escape(stripped)}</h3>"
            )
            continue

        flush_bullets()
        para_buf.append(raw_line)

    flush_bullets()
    flush_para()
    return "\n".join(html_parts)


def render_email_html(
    body_text: str,
    *,
    banner_src: str | None = None,
    banner_alt: str | None = None,
    banner_link_url: str | None = None,
    footer_text: str | None = None,
) -> str:
    """Wrap formatted content and optional banner image inside a 600px responsive HTML card."""
    banner_block = ""
    if banner_src:
        alt = html.escape(banner_alt or "Banner")
        img_tag = (
            f'<img src="{html.escape(banner_src)}" alt="{alt}" '
            f'style="display:block;width:100%;max-width:600px;height:auto;border:0;outline:none;" />'
        )
        if banner_link_url and banner_link_url.strip():
            href = html.escape(banner_link_url.strip())
            img_tag = f'<a href="{href}" target="_blank" style="text-decoration:none;">{img_tag}</a>'
        banner_block = (
            '<tr><td style="padding:0;background:#0f3622;text-align:center;">'
            f"{img_tag}</td></tr>"
        )

    body_html = _format_body_blocks(body_text)
    footer_content = html.escape(footer_text.strip()) if footer_text and footer_text.strip() else "AIValytics"

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
</head>
<body style="margin:0;padding:0;background-color:#f3f6f4;font-family:'Segoe UI',Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f3f6f4;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background-color:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #dceae2;">
          {banner_block}
          <tr>
            <td style="padding:32px 32px 24px 32px;">
              {body_html}
            </td>
          </tr>
          <tr>
            <td style="padding:16px 32px;background-color:#f8faf9;border-top:1px solid #e6efe9;font-size:12px;color:#6b7280;text-align:center;">
              {footer_content}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""
