"""Email-compatible table-based HTML compiler + starter template definitions."""

from html import escape
import re
from typing import Any

from app.email_builder.sanitizer import sanitize_email_html, validate_safe_url

FONT_STACKS: dict[str, str] = {
    "sans": "'Segoe UI', Arial, Helvetica, sans-serif",
    "arial": "Arial, Helvetica, sans-serif",
    "georgia": "Georgia, 'Times New Roman', Times, serif",
    "verdana": "Verdana, Geneva, sans-serif",
    "trebuchet": "'Trebuchet MS', Arial, Helvetica, sans-serif",
    "mono": "'Courier New', Courier, monospace",
}

VALID_TEMPLATE_TYPES = {"simple_text", "professional_document", "branded_marketing"}


def default_editor_config(template_type: str = "professional_document") -> dict[str, Any]:
    """Return complete default editable configuration for any template type."""
    base: dict[str, Any] = {
        "template_type": template_type if template_type in VALID_TEMPLATE_TYPES else "professional_document",
        "outer_bg_color": "#f3f6f4",
        "card_bg_color": "#ffffff",
        "card_border_color": "#e2e8f0",
        "font_family": "sans",
        "font_size": 15,
        "text_color": "#1f2937",
        "text_align": "left",
        "link_color": "#1d4ed8",
        "header": {
            "enabled": template_type != "simple_text",
            "style": "hero_branded" if template_type == "branded_marketing" else "dark_banner",
            "show_top_bar": template_type == "branded_marketing",
            "top_bar_bg_color": "#b91c1c" if template_type == "branded_marketing" else "#0f3622",
            "top_bar_text_color": "#ffffff",
            "top_bar_left_text": "AIValytics",
            "top_bar_center_text": "BUILD · LEARN · DEPLOY",
            "top_bar_right_text": "JOIN NOW",
            "top_bar_right_url": "https://aivalytics.com",
            "logo_url": "",
            "logo_alt": "AIValytics Logo",
            "logo_width": 130,
            "logo_align": "center",
            "banner_url": "",
            "banner_alt": "Email Banner",
            "banner_link_url": "",
            "hero_enabled": template_type in {"branded_marketing", "professional_document"},
            "hero_bg_color": "#d71920" if template_type == "branded_marketing" else "#091505",
            "hero_text_color": "#ffffff",
            "hero_badge_text": "AI",
            "hero_badge_bg_color": "#ffffff",
            "hero_badge_text_color": "#d71920" if template_type == "branded_marketing" else "#0f3622",
            "show_hero_badge": template_type == "branded_marketing",
            "heading": "WELCOME ABOARD" if template_type == "branded_marketing" else "AIValytics",
            "heading_size": 30 if template_type == "branded_marketing" else 26,
            "subtitle": "We'll be in touch." if template_type == "branded_marketing" else "Build · Learn · Deploy",
            "subtitle_size": 16 if template_type == "branded_marketing" else 14,
            "hero_cta_enabled": template_type == "branded_marketing",
            "hero_cta_text": "GET STARTED",
            "hero_cta_url": "https://aivalytics.com",
            "hero_cta_bg_color": "transparent",
            "hero_cta_text_color": "#ffffff",
            "hero_cta_border_color": "#ffffff",
        },
        "body_html": (
            "<p>Hi {{name}},</p>"
            "<p>Welcome to <strong>{{company}}</strong>. We are excited to have you with us.</p>"
            "<p>Warm regards,<br>Team AIValytics</p>"
        ),
        "cta": {
            "enabled": False,
            "text": "Open Portal",
            "url": "https://aivalytics.com",
            "bg_color": "#1a5c38",
            "text_color": "#ffffff",
            "border_color": "#1a5c38",
            "align": "left",
            "border_radius": 6,
        },
        "footer": {
            "enabled": True,
            "bg_color": "#f8faf9" if template_type != "simple_text" else "#ffffff",
            "text_color": "#6b7280",
            "company_name": "Team AIValytics",
            "company_address": "AIValytics · Maharashtra, India",
            "promo_title": "AI-NATIVE PM PROGRAMME" if template_type == "branded_marketing" else "",
            "promo_text": "Build · Learn · Deploy" if template_type == "branded_marketing" else "",
            "social_links_text": "aivalytics.com · hi@aivalytics.com" if template_type == "branded_marketing" else "",
            "show_unsubscribe": True,
            "unsubscribe_text": "Unsubscribe",
            "unsubscribe_url": "{{unsubscribe_url}}",
        },
    }
    return base


def deep_merge_config(defaults: dict[str, Any], overrides: dict[str, Any] | None) -> dict[str, Any]:
    if not overrides:
        return defaults
    merged = dict(defaults)
    for k, v in overrides.items():
        if isinstance(v, dict) and isinstance(merged.get(k), dict):
            merged[k] = deep_merge_config(merged[k], v)
        elif v is not None:
            merged[k] = v
    return merged


def normalize_editor_config(raw: dict[str, Any] | None, template_type: str | None = None) -> dict[str, Any]:
    t_type = (template_type or (raw or {}).get("template_type") or "professional_document")
    if t_type not in VALID_TEMPLATE_TYPES:
        t_type = "professional_document"
    defaults = default_editor_config(t_type)
    cfg = deep_merge_config(defaults, raw)
    cfg["template_type"] = t_type
    return cfg


def _style_body_tags(safe_html: str, *, font_stack: str, font_size: int, text_color: str, text_align: str, link_color: str) -> str:
    """Inject consistent inline CSS on sanitized body tags for Gmail/Outlook compatibility."""
    out = safe_html
    p_style = f"margin:0 0 14px 0;font-family:{font_stack};font-size:{font_size}px;line-height:1.65;color:{text_color};text-align:{text_align};"

    def _add_style(tag: str, default_css: str) -> None:
        nonlocal out
        pattern = re.compile(rf"<{tag}(\s+[^>]*)?>", re.IGNORECASE)

        def _repl(m: re.Match) -> str:
            attrs = m.group(1) or ""
            style_m = re.search(r'style="([^"]*)"', attrs, flags=re.IGNORECASE)
            if style_m:
                existing = style_m.group(1).strip().rstrip(";")
                merged = f"{default_css}{existing};"
                new_attrs = attrs[:style_m.start()] + f'style="{merged}"' + attrs[style_m.end():]
                return f"<{tag}{new_attrs}>"
            return f'<{tag} style="{default_css}"{attrs}>'

        out = pattern.sub(_repl, out)

    _add_style("p", p_style)
    _add_style("div", f"margin:0 0 10px 0;font-family:{font_stack};font-size:{font_size}px;line-height:1.65;color:{text_color};")
    _add_style("h1", f"margin:0 0 12px 0;font-family:{font_stack};font-size:{font_size + 7}px;font-weight:700;color:#0f172a;")
    _add_style("h2", f"margin:18px 0 8px 0;font-family:{font_stack};font-size:{font_size + 4}px;font-weight:700;color:#0f172a;")
    _add_style("h3", f"margin:16px 0 6px 0;font-family:{font_stack};font-size:{font_size + 2}px;font-weight:700;color:#0f172a;")
    _add_style("ul", f"margin:6px 0 16px 0;padding-left:22px;font-family:{font_stack};font-size:{font_size}px;color:{text_color};")
    _add_style("ol", f"margin:6px 0 16px 0;padding-left:22px;font-family:{font_stack};font-size:{font_size}px;color:{text_color};")
    _add_style("li", f"margin:0 0 6px 0;line-height:1.6;font-family:{font_stack};font-size:{font_size}px;color:{text_color};")
    _add_style("a", f"color:{link_color};text-decoration:underline;")
    return out


def _render_cta_button(
    *,
    text: str,
    url: str,
    bg_color: str,
    text_color: str,
    border_color: str,
    border_radius: int,
    align: str,
    font_stack: str,
    padding_v: int = 12,
    padding_h: int = 26,
    font_size: int = 13,
) -> str:
    safe_url = validate_safe_url(url) or "#"
    safe_text = escape(text.strip() or "Learn More")
    bg = bg_color.strip() or "#1a5c38"
    fg = text_color.strip() or "#ffffff"
    bc = border_color.strip() or bg
    bg_css = "transparent" if bg.lower() == "transparent" else escape(bg)
    return (
        f'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">'
        f'<tr><td align="{escape(align)}" style="padding:8px 0;">'
        f'<table role="presentation" cellspacing="0" cellpadding="0" border="0">'
        f'<tr><td align="center" bgcolor="{bg_css if bg_css != "transparent" else ""}" '
        f'style="background-color:{bg_css};border:1.5px solid {escape(bc)};border-radius:{int(border_radius)}px;">'
        f'<a href="{escape(safe_url, quote=True)}" target="_blank" '
        f'style="display:inline-block;padding:{padding_v}px {padding_h}px;font-family:{font_stack};'
        f'font-size:{font_size}px;font-weight:700;letter-spacing:0.06em;color:{escape(fg)};'
        f'text-decoration:none;border-radius:{int(border_radius)}px;">{safe_text}</a>'
        f'</td></tr></table>'
        f'</td></tr></table>'
    )


def compile_email_html(
    editor_config: dict[str, Any] | None,
    *,
    body_html_override: str | None = None,
    template_type: str | None = None,
) -> str:
    """Compile visual editor JSON configuration into Gmail/Outlook table-based inline HTML."""
    cfg = normalize_editor_config(editor_config, template_type=template_type)
    t_type = cfg["template_type"]

    font_stack = FONT_STACKS.get(str(cfg.get("font_family", "sans")), FONT_STACKS["sans"])
    font_size = max(12, min(26, int(cfg.get("font_size") or 15)))
    text_color = str(cfg.get("text_color") or "#1f2937")
    text_align = str(cfg.get("text_align") or "left")
    if text_align not in {"left", "center", "right", "justify"}:
        text_align = "left"
    link_color = str(cfg.get("link_color") or "#1d4ed8")
    outer_bg = str(cfg.get("outer_bg_color") or ("#ffffff" if t_type == "simple_text" else "#f3f6f4"))
    card_bg = str(cfg.get("card_bg_color") or "#ffffff")
    card_border = str(cfg.get("card_border_color") or "#e2e8f0")

    h = cfg.get("header") or {}
    f = cfg.get("footer") or {}
    cta = cfg.get("cta") or {}

    header_blocks: list[str] = []
    if h.get("enabled"):
        # 1. Optional Top Utility Strip (Virgin America style)
        if h.get("show_top_bar"):
            tb_bg = escape(str(h.get("top_bar_bg_color") or "#b91c1c"))
            tb_fg = escape(str(h.get("top_bar_text_color") or "#ffffff"))
            left_logo_url = validate_safe_url(h.get("logo_url"))
            left_text = escape(str(h.get("top_bar_left_text") or ""))
            center_text = escape(str(h.get("top_bar_center_text") or ""))
            right_text = escape(str(h.get("top_bar_right_text") or ""))
            right_url = validate_safe_url(h.get("top_bar_right_url"))

            left_html = (
                f'<img src="{escape(left_logo_url, quote=True)}" alt="{escape(str(h.get("logo_alt") or "Logo"))}" '
                f'width="{min(160, max(40, int(h.get("logo_width") or 110)))}" '
                f'style="display:block;height:auto;max-height:36px;border:0;" />'
                if left_logo_url
                else f'<span style="font-family:{font_stack};font-size:17px;font-weight:800;color:{tb_fg};letter-spacing:0.02em;">{left_text}</span>'
            )
            right_html = (
                f'<a href="{escape(right_url, quote=True)}" target="_blank" style="color:{tb_fg};font-family:{font_stack};font-size:11px;font-weight:700;text-decoration:underline;">{right_text}</a>'
                if right_url and right_text
                else f'<span style="color:{tb_fg};font-family:{font_stack};font-size:11px;font-weight:600;">{right_text}</span>'
            )
            header_blocks.append(
                f'<tr><td bgcolor="{tb_bg}" style="background-color:{tb_bg};padding:12px 24px;border-bottom:1px solid rgba(255,255,255,0.18);">'
                f'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>'
                f'<td align="left" valign="middle" width="35%">{left_html}</td>'
                f'<td align="center" valign="middle" width="35%" style="font-family:{font_stack};font-size:12px;font-weight:600;color:{tb_fg};letter-spacing:0.08em;">{center_text}</td>'
                f'<td align="right" valign="middle" width="30%">{right_html}</td>'
                f'</tr></table></td></tr>'
            )

        # 2. Uploaded Banner Image (if provided)
        banner_url = validate_safe_url(h.get("banner_url"))
        if banner_url:
            b_alt = escape(str(h.get("banner_alt") or "Banner"))
            b_link = validate_safe_url(h.get("banner_link_url"))
            img_tag = (
                f'<img src="{escape(banner_url, quote=True)}" alt="{b_alt}" width="600" '
                f'style="display:block;width:100%;max-width:600px;height:auto;border:0;outline:none;" />'
            )
            if b_link:
                img_tag = f'<a href="{escape(b_link, quote=True)}" target="_blank" style="text-decoration:none;">{img_tag}</a>'
            header_blocks.append(f'<tr><td align="center" style="padding:0;margin:0;background-color:{escape(str(h.get("hero_bg_color") or "#091505"))};">{img_tag}</td></tr>')

        # 3. Editable Hero / Branded Header Block
        if h.get("hero_enabled"):
            hero_bg = escape(str(h.get("hero_bg_color") or "#091505"))
            hero_fg = escape(str(h.get("hero_text_color") or "#ffffff"))
            heading = escape(str(h.get("heading") or ""))
            subtitle = escape(str(h.get("subtitle") or ""))
            h_size = max(18, min(42, int(h.get("heading_size") or 28)))
            s_size = max(12, min(22, int(h.get("subtitle_size") or 15)))

            logo_in_hero_html = ""
            logo_url = validate_safe_url(h.get("logo_url"))
            if logo_url and not h.get("show_top_bar"):
                lw = min(220, max(40, int(h.get("logo_width") or 130)))
                logo_in_hero_html = (
                    f'<tr><td align="{escape(str(h.get("logo_align") or "center"))}" style="padding-bottom:12px;">'
                    f'<img src="{escape(logo_url, quote=True)}" alt="{escape(str(h.get("logo_alt") or "Logo"))}" '
                    f'width="{lw}" style="display:inline-block;width:{lw}px;max-width:100%;height:auto;border:0;" />'
                    f'</td></tr>'
                )

            badge_html = ""
            if h.get("show_hero_badge") and str(h.get("hero_badge_text") or "").strip():
                b_bg = escape(str(h.get("hero_badge_bg_color") or "#ffffff"))
                b_fg = escape(str(h.get("hero_badge_text_color") or "#d71920"))
                b_txt = escape(str(h.get("hero_badge_text") or "AI"))
                badge_html = (
                    f'<tr><td align="center" style="padding-bottom:16px;">'
                    f'<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr>'
                    f'<td align="center" valign="middle" width="76" height="76" bgcolor="{b_bg}" '
                    f'style="width:76px;height:76px;background-color:{b_bg};border-radius:50%;'
                    f'font-family:{font_stack};font-size:26px;font-weight:800;color:{b_fg};letter-spacing:-0.02em;">{b_txt}</td>'
                    f'</tr></table></td></tr>'
                )

            heading_html = (
                f'<tr><td align="center" style="font-family:{font_stack};font-size:{h_size}px;'
                f'font-weight:300;letter-spacing:0.06em;line-height:1.2;color:{hero_fg};padding-bottom:6px;">{heading}</td></tr>'
                if heading else ""
            )
            subtitle_html = (
                f'<tr><td align="center" style="font-family:{font_stack};font-size:{s_size}px;'
                f'font-style:italic;line-height:1.45;color:{hero_fg};opacity:0.92;padding-bottom:12px;">{subtitle}</td></tr>'
                if subtitle else ""
            )
            hero_cta_html = ""
            if h.get("hero_cta_enabled") and str(h.get("hero_cta_text") or "").strip():
                btn = _render_cta_button(
                    text=str(h.get("hero_cta_text") or "GET STARTED"),
                    url=str(h.get("hero_cta_url") or "#"),
                    bg_color=str(h.get("hero_cta_bg_color") or "transparent"),
                    text_color=str(h.get("hero_cta_text_color") or "#ffffff"),
                    border_color=str(h.get("hero_cta_border_color") or "#ffffff"),
                    border_radius=4,
                    align="center",
                    font_stack=font_stack,
                    padding_v=10,
                    padding_h=24,
                    font_size=12,
                )
                hero_cta_html = f'<tr><td align="center" style="padding-top:6px;">{btn}</td></tr>'

            pad_y = 34 if t_type == "branded_marketing" else 26
            header_blocks.append(
                f'<tr><td bgcolor="{hero_bg}" style="background-color:{hero_bg};padding:{pad_y}px 28px;">'
                f'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">'
                f'{logo_in_hero_html}{badge_html}{heading_html}{subtitle_html}{hero_cta_html}'
                f'</table></td></tr>'
            )

    # Body HTML (sanitized & inline-styled)
    raw_body = body_html_override if body_html_override is not None else str(cfg.get("body_html") or "")
    safe_body = sanitize_email_html(raw_body)
    styled_body = _style_body_tags(
        safe_body,
        font_stack=font_stack,
        font_size=font_size,
        text_color=text_color,
        text_align=text_align,
        link_color=link_color,
    )

    body_cta_block = ""
    if cta.get("enabled") and str(cta.get("text") or "").strip():
        btn = _render_cta_button(
            text=str(cta.get("text") or "Open"),
            url=str(cta.get("url") or "#"),
            bg_color=str(cta.get("bg_color") or "#1a5c38"),
            text_color=str(cta.get("text_color") or "#ffffff"),
            border_color=str(cta.get("border_color") or "#1a5c38"),
            border_radius=int(cta.get("border_radius") or 6),
            align=str(cta.get("align") or "left"),
            font_stack=font_stack,
        )
        body_cta_block = f'<div style="margin-top:18px;">{btn}</div>'

    # Footer
    footer_block = ""
    if f.get("enabled"):
        f_bg = escape(str(f.get("bg_color") or "#f8faf9"))
        f_fg = escape(str(f.get("text_color") or "#6b7280"))
        comp_name = escape(str(f.get("company_name") or ""))
        comp_addr = escape(str(f.get("company_address") or ""))
        promo_title = escape(str(f.get("promo_title") or ""))
        promo_text = escape(str(f.get("promo_text") or ""))
        social_text = escape(str(f.get("social_links_text") or ""))

        unsub_html = ""
        if f.get("show_unsubscribe", True):
            unsub_url = validate_safe_url(str(f.get("unsubscribe_url") or "{{unsubscribe_url}}")) or "{{unsubscribe_url}}"
            unsub_label = escape(str(f.get("unsubscribe_text") or "Unsubscribe"))
            unsub_html = (
                f'<div style="margin-top:8px;">'
                f'<a href="{escape(unsub_url, quote=True)}" target="_blank" '
                f'style="color:{f_fg};text-decoration:underline;font-family:{font_stack};font-size:11px;">{unsub_label}</a>'
                f'</div>'
            )

        if t_type == "branded_marketing" and (promo_title or social_text):
            footer_block = (
                f'<tr><td bgcolor="{f_bg}" style="background-color:{f_bg};padding:18px 28px;border-top:1px solid #e5e7eb;">'
                f'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>'
                f'<td align="left" valign="top" width="55%" style="font-family:{font_stack};font-size:11px;line-height:1.5;color:{f_fg};">'
                f'{f"<div style=\'font-weight:700;color:#0f3622;margin-bottom:2px;\'>{promo_title}</div>" if promo_title else ""}'
                f'{f"<div>{promo_text}</div>" if promo_text else ""}'
                f'<div>{comp_name}{f" · {comp_addr}" if comp_addr else ""}</div>'
                f'</td>'
                f'<td align="right" valign="top" width="45%" style="font-family:{font_stack};font-size:11px;line-height:1.5;color:{f_fg};">'
                f'{f"<div>{social_text}</div>" if social_text else ""}'
                f'{unsub_html}'
                f'</td></tr></table></td></tr>'
            )
        else:
            info_line = " · ".join(p for p in [comp_name, comp_addr] if p)
            footer_block = (
                f'<tr><td bgcolor="{f_bg}" align="center" style="background-color:{f_bg};padding:16px 28px;'
                f'border-top:{"1px solid #e5e7eb" if t_type != "simple_text" else "none"};'
                f'font-family:{font_stack};font-size:11px;line-height:1.5;color:{f_fg};">'
                f'{f"<div>{info_line}</div>" if info_line else ""}'
                f'{unsub_html}'
                f'</td></tr>'
            )

    card_border_css = f"border:1px solid {escape(card_border)};border-radius:8px;overflow:hidden;" if t_type != "simple_text" else ""
    body_pad = "32px 32px 26px 32px" if t_type != "simple_text" else "24px 20px"

    return (
        '<!DOCTYPE html>\n'
        '<html lang="en" xmlns="http://www.w3.org/1999/xhtml">\n'
        '<head>\n'
        '<meta charset="utf-8">\n'
        '<meta name="viewport" content="width=device-width,initial-scale=1.0">\n'
        '<meta http-equiv="X-UA-Compatible" content="IE=edge">\n'
        '<style type="text/css">\n'
        '@media only screen and (max-width:620px){'
        '.email-container{width:100%!important;max-width:100%!important;}'
        '.mobile-pad{padding:22px 18px!important;}'
        '}\n'
        '</style>\n'
        '</head>\n'
        f'<body style="margin:0;padding:0;background-color:{escape(outer_bg)};font-family:{font_stack};-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">\n'
        f'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="{escape(outer_bg)}" style="background-color:{escape(outer_bg)};padding:24px 12px;">\n'
        '<tr><td align="center">\n'
        '<!--[if mso]><table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" align="center"><tr><td><![endif]-->\n'
        f'<table role="presentation" class="email-container" width="600" cellspacing="0" cellpadding="0" border="0" bgcolor="{escape(card_bg)}" '
        f'style="width:100%;max-width:600px;background-color:{escape(card_bg)};{card_border_css}">\n'
        + "".join(header_blocks)
        + f'<tr><td class="mobile-pad" style="padding:{body_pad};font-family:{font_stack};font-size:{font_size}px;line-height:1.65;color:{text_color};text-align:{text_align};">\n'
        + styled_body
        + body_cta_block
        + '</td></tr>\n'
        + footer_block
        + '</table>\n'
        '<!--[if mso]></td></tr></table><![endif]-->\n'
        '</td></tr></table>\n'
        '</body>\n'
        '</html>'
    )


# ---------- Starter Presets matching the two reference designs + Simple Text ----------

def starter_pm_programme_config() -> dict[str, Any]:
    """Template 1: Virgin America-inspired Branded Marketing Email for AI-Native PM Programme."""
    cfg = default_editor_config("branded_marketing")
    cfg["header"].update({
        "enabled": True,
        "show_top_bar": True,
        "top_bar_bg_color": "#0b2919",
        "top_bar_text_color": "#ffffff",
        "top_bar_left_text": "AIValytics",
        "top_bar_center_text": "AI-NATIVE PM",
        "top_bar_right_text": "BUILD · LEARN · DEPLOY",
        "top_bar_right_url": "https://aivalytics.com",
        "hero_enabled": True,
        "hero_bg_color": "#1a5c38",
        "hero_text_color": "#ffffff",
        "show_hero_badge": True,
        "hero_badge_text": "AI",
        "hero_badge_bg_color": "#ffffff",
        "hero_badge_text_color": "#1a5c38",
        "heading": "WELCOME ABOARD",
        "heading_size": 30,
        "subtitle": "AI-Native PM Programme — We're truly glad you're here.",
        "subtitle_size": 15,
        "hero_cta_enabled": True,
        "hero_cta_text": "EXPLORE PROGRAMME",
        "hero_cta_url": "https://aivalytics.com",
        "hero_cta_bg_color": "transparent",
        "hero_cta_text_color": "#ffffff",
        "hero_cta_border_color": "#ffffff",
    })
    cfg["body_html"] = (
        "<p>Hi {{name}},</p>"
        "<p>Welcome to the <strong>AI-Native PM Programme</strong>. We're truly glad you're here.</p>"
        "<p>Taking this step says a lot about you. While most people are still wondering how AI will affect their careers, "
        "you've decided to get ahead of it. That decision is the hardest part, and you've already made it.</p>"
        "<p>Here's what the next few months look like.</p>"
        "<p>You won't just learn about AI. You'll use it, build with it and lead with it. Every week, we'll decode how real "
        "AI-native companies work, and you'll apply the same thinking to real projects. By the end, you won't just talk about "
        "what you know. You'll be able to show it.</p>"
        "<p><strong>WHAT YOU'RE WORKING TOWARDS</strong></p>"
        "<ul>"
        "<li>4 certifications: AI Foundation, AI Agents &amp; Orchestration, AI-Native Project Management and AI-Native Product Management</li>"
        "<li>49 real projects for your portfolio</li>"
        "<li>The confidence to work with AI agents and lead people, a combination very few professionals have today</li>"
        "</ul>"
        "<p><strong>YOU WON'T DO THIS ALONE</strong></p>"
        "<p>You'll learn from mentors who have done this work in the real world:</p>"
        "<ul>"
        "<li><strong>Maaz Patel</strong>, lead instructor, who has helped 25+ startups build their MVPs</li>"
        "<li><strong>David Samuel</strong>, with 25+ years in leadership and communication</li>"
        "<li><strong>Muhammad Raza</strong>, with 12+ years helping teams adopt new ways of working</li>"
        "<li><strong>Yash</strong>, our technical mentor, who's there whenever you get stuck</li>"
        "</ul>"
        "<p>And you'll be part of a community of people just like you: ambitious, curious and ready to grow.</p>"
        "<p>If you've ever thought <em>\"I'm not technical enough\"</em> or <em>\"what if I can't keep up\"</em>, let that go. "
        "The programme starts from zero, and we'll be with you at every step. All you need to bring is your curiosity and your commitment.</p>"
        "<p>We're excited to see where this takes you.</p>"
        "<p><strong>Welcome aboard!</strong><br>Team AIValytics</p>"
    )
    cfg["footer"].update({
        "company_name": "AIValytics",
        "company_address": "Maharashtra, India",
        "promo_title": "AI-NATIVE PM PROGRAMME",
        "promo_text": "4 Certifications · 49 Real Projects",
        "social_links_text": "hi@aivalytics.com · aivalytics.com",
    })
    return cfg


def starter_credentials_config() -> dict[str, Any]:
    """Template 2: Outskill-inspired Professional Document Email for Credentials & Enrollment."""
    cfg = default_editor_config("professional_document")
    cfg["link_color"] = "#1d4ed8"
    cfg["header"].update({
        "enabled": True,
        "show_top_bar": False,
        "hero_enabled": True,
        "hero_bg_color": "#091707",
        "hero_text_color": "#ffffff",
        "show_hero_badge": False,
        "heading": "AIValytics",
        "heading_size": 28,
        "subtitle": "Stay Ahead — Build · Learn · Deploy",
        "subtitle_size": 14,
        "hero_cta_enabled": False,
    })
    cfg["body_html"] = (
        "<p>Hi {{name}},</p>"
        "<p>Great News! Your account is ready and your access details are below:</p>"
        "<p>Here's what you have access to:</p>"
        "<ul>"
        "<li><strong>Program:</strong> AI-Native PM Programme</li>"
        "<li><strong>Email:</strong> {{email}}</li>"
        "<li><strong>Username:</strong> {{username}}</li>"
        "<li><strong>Temporary Password:</strong> {{password}}</li>"
        "</ul>"
        "<p><strong>You can access your portal here:</strong> <a href=\"{{login_url}}\">{{login_url}}</a></p>"
        "<p>Please sign in and update your password after your first login.</p>"
        "<p>If you have any queries regarding enrollment or access, please reach out to "
        "<a href=\"mailto:hi@aivalytics.com\">hi@aivalytics.com</a>.</p>"
        "<p>Excited to have you on board!<br><strong>Team AIValytics</strong></p>"
    )
    cfg["cta"].update({
        "enabled": True,
        "text": "Log In to Platform",
        "url": "{{login_url}}",
        "bg_color": "#0f3622",
        "text_color": "#ffffff",
        "border_color": "#0f3622",
        "align": "left",
        "border_radius": 6,
    })
    cfg["footer"].update({
        "bg_color": "#ffffff",
        "company_name": "Team AIValytics",
        "company_address": "Maharashtra, India",
        "show_unsubscribe": True,
        "unsubscribe_text": "Unsubscribe",
    })
    return cfg


def starter_simple_text_config() -> dict[str, Any]:
    """Template 3: Clean Simple Text Email layout."""
    cfg = default_editor_config("simple_text")
    cfg["body_html"] = (
        "<p>Hi {{name}},</p>"
        "<p>Hope you are doing well at {{company}}.</p>"
        "<p>I wanted to share a quick update with you — feel free to reply directly to this email if you have any questions.</p>"
        "<p>Best regards,<br>Team AIValytics</p>"
    )
    return cfg


def starter_configs_map() -> dict[str, dict[str, Any]]:
    return {
        "simple_text": starter_simple_text_config(),
        "professional_document": starter_credentials_config(),
        "branded_marketing": starter_pm_programme_config(),
    }
