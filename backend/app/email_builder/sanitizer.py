"""Allowlist-based HTML sanitizer and URL validator for email templates."""

from html import escape
from html.parser import HTMLParser
import re
from urllib.parse import urlparse

_ALLOWED_TAGS = {
    "p", "br", "strong", "b", "em", "i", "u", "s", "strike",
    "span", "div", "ul", "ol", "li", "a",
    "h1", "h2", "h3", "h4", "blockquote", "hr",
}
_VOID_TAGS = {"br", "hr"}
_BLOCKED_CONTENT_TAGS = {"script", "style", "iframe", "object", "embed", "svg", "form", "noscript"}

_ALLOWED_STYLE_PROPS = {
    "color", "background-color", "font-family", "font-size",
    "font-weight", "font-style", "text-decoration", "text-align",
    "line-height", "margin", "margin-top", "margin-bottom",
    "padding", "padding-left",
}

_SAFE_FONT_RE = re.compile(r"^[A-Za-z0-9 ,'\-\"]+$")
_SAFE_COLOR_RE = re.compile(r"^(#[0-9a-fA-F]{3,8}|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)|[a-zA-Z]{3,20})$")
_SAFE_SIZE_RE = re.compile(r"^\d{1,3}(\.\d+)?(px|pt|em|rem|%)?(\s+\d{1,3}(\.\d+)?(px|pt|em|rem|%)?){0,3}$")
_VAR_ONLY_RE = re.compile(r"^\{\{\s*[a-zA-Z0-9_.-]+\s*\}\}$")


def validate_safe_url(url: str | None, *, allow_variables: bool = True) -> str | None:
    """Return sanitized URL or None if unsafe/empty. Allows http(s), mailto, or {{var}}."""
    if not url:
        return None
    cleaned = url.strip()
    if not cleaned:
        return None
    if allow_variables and (_VAR_ONLY_RE.match(cleaned) or cleaned == "%UNSUBSCRIBE_URL%"):
        return cleaned
    # Allow relative or variable-prefixed URLs only if they start with https:// or http:// or {{
    if allow_variables and cleaned.startswith("{{") and "}}" in cleaned:
        # Reject any embedded javascript: after variable
        if "javascript:" in cleaned.lower() or "vbscript:" in cleaned.lower():
            return None
        return cleaned
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() in {"http", "https", "mailto"}:
        return cleaned
    if not parsed.scheme and "." in cleaned and not cleaned.lower().startswith("javascript:"):
        return f"https://{cleaned}"
    return None


def _sanitize_style(style_raw: str) -> str:
    safe_decls: list[str] = []
    for part in style_raw.split(";"):
        if ":" not in part:
            continue
        prop, val = part.split(":", 1)
        prop_l = prop.strip().lower()
        val_s = val.strip()
        if prop_l not in _ALLOWED_STYLE_PROPS or not val_s:
            continue
        val_l = val_s.lower()
        if any(bad in val_l for bad in ("expression", "javascript:", "url(", "behavior:", "@import")):
            continue
        if prop_l in {"color", "background-color"} and not _SAFE_COLOR_RE.match(val_s):
            continue
        if prop_l == "font-family" and not _SAFE_FONT_RE.match(val_s):
            continue
        if prop_l in {"font-size", "line-height", "margin", "margin-top", "margin-bottom", "padding", "padding-left"}:
            if not _SAFE_SIZE_RE.match(val_s):
                continue
        if prop_l == "text-align" and val_l not in {"left", "center", "right", "justify"}:
            continue
        safe_decls.append(f"{prop_l}:{val_s}")
    return ";".join(safe_decls)


class _EmailHTMLSanitizer(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=False)
        self.out: list[str] = []
        self._skip_depth = 0
        self._tag_stack: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag_l = tag.lower()
        if tag_l in _BLOCKED_CONTENT_TAGS:
            self._skip_depth += 1
            return
        if self._skip_depth > 0 or tag_l not in _ALLOWED_TAGS:
            return

        attr_map = {k.lower(): (v or "") for k, v in attrs}
        clean_attrs: list[str] = []

        if tag_l == "a":
            href = validate_safe_url(attr_map.get("href"))
            if href:
                clean_attrs.append(f'href="{escape(href, quote=True)}"')
                clean_attrs.append('target="_blank"')
                clean_attrs.append('rel="noopener noreferrer"')

        style_val = _sanitize_style(attr_map.get("style", ""))
        # Support legacy <font color/face> or align attribute from contentEditable
        align_val = attr_map.get("align", "").strip().lower()
        if align_val in {"left", "center", "right", "justify"} and "text-align:" not in style_val:
            style_val = f"{style_val};text-align:{align_val}".strip(";")
        if style_val:
            clean_attrs.append(f'style="{escape(style_val, quote=True)}"')

        attr_str = (" " + " ".join(clean_attrs)) if clean_attrs else ""
        if tag_l in _VOID_TAGS:
            self.out.append(f"<{tag_l}{attr_str} />")
        else:
            self._tag_stack.append(tag_l)
            self.out.append(f"<{tag_l}{attr_str}>")

    def handle_endtag(self, tag: str) -> None:
        tag_l = tag.lower()
        if tag_l in _BLOCKED_CONTENT_TAGS:
            if self._skip_depth > 0:
                self._skip_depth -= 1
            return
        if self._skip_depth > 0 or tag_l not in _ALLOWED_TAGS or tag_l in _VOID_TAGS:
            return
        if tag_l in self._tag_stack:
            # Close back to matching tag
            while self._tag_stack:
                top = self._tag_stack.pop()
                self.out.append(f"</{top}>")
                if top == tag_l:
                    break

    def handle_data(self, data: str) -> None:
        if self._skip_depth > 0:
            return
        self.out.append(escape(data))

    def handle_entityref(self, name: str) -> None:
        if self._skip_depth == 0:
            self.out.append(f"&{name};")

    def handle_charref(self, name: str) -> None:
        if self._skip_depth == 0:
            self.out.append(f"&#{name};")

    def close(self) -> str:
        super().close()
        while self._tag_stack:
            self.out.append(f"</{self._tag_stack.pop()}>")
        return "".join(self.out)


def sanitize_email_html(raw_html: str | None) -> str:
    """Strip unsafe tags, scripts, event handlers, and dangerous styles from editor HTML."""
    if not raw_html:
        return ""
    parser = _EmailHTMLSanitizer()
    parser.feed(raw_html)
    return parser.close()


def html_to_plain_text(raw_html: str | None) -> str:
    """Convert sanitized body HTML into readable plain-text fallback."""
    if not raw_html:
        return ""
    text = raw_html
    text = re.sub(r"<br\s*/?>", "\n", text, flags=re.IGNORECASE)
    text = re.sub(r"</(p|div|h1|h2|h3|h4|blockquote)>", "\n\n", text, flags=re.IGNORECASE)
    text = re.sub(r"<li[^>]*>", "\n- ", text, flags=re.IGNORECASE)
    text = re.sub(r"</li>", "", text, flags=re.IGNORECASE)
    text = re.sub(r"<a[^>]*href=[\"']([^\"']+)[\"'][^>]*>(.*?)</a>", r"\2 (\1)", text, flags=re.IGNORECASE | re.DOTALL)
    text = re.sub(r"<[^>]+>", "", text)
    # Decode common entities
    text = (
        text.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", '"')
        .replace("&#39;", "'")
    )
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()
