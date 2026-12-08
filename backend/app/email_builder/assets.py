"""Email builder image asset storage: Cloudinary (if configured) or local disk + CID fallback."""

import hashlib
import re
import time
from urllib.parse import urlparse

import httpx
from fastapi import HTTPException, UploadFile

from app.core.config import get_settings
from app.sender.providers import InlineImage
from app.sender.storage import read_bytes, read_upload, save_bytes

_ALLOWED_IMAGE_MIMES = {"image/png", "image/jpeg", "image/webp", "image/gif"}
_MAX_IMAGE_BYTES = 5 * 1024 * 1024
_ASSET_PATH_RE = re.compile(r'src="([^"]*?/assets/email/([a-f0-9]+\.(?:png|jpe?g|webp|gif)))"', re.IGNORECASE)


def is_real_https_public_url(base_url: str) -> bool:
    u = (base_url or "").strip().rstrip("/")
    if not u.startswith("https://"):
        return False
    host = (urlparse(u).hostname or "").lower()
    return bool(host) and host not in {"localhost", "127.0.0.1", "api.yourdomain.com", "yourdomain.com"}


def _upload_to_cloudinary(content: bytes, filename: str, mime_type: str) -> str:
    s = get_settings()
    endpoint = f"https://api.cloudinary.com/v1_1/{s.cloudinary_cloud_name}/image/upload"
    files = {"file": (filename, content, mime_type)}
    data: dict[str, str] = {}
    if s.cloudinary_upload_preset:
        data["upload_preset"] = s.cloudinary_upload_preset
    elif s.cloudinary_api_key and s.cloudinary_api_secret:
        ts = str(int(time.time()))
        to_sign = f"timestamp={ts}{s.cloudinary_api_secret}"
        sig = hashlib.sha1(to_sign.encode("utf-8")).hexdigest()
        data.update({"api_key": s.cloudinary_api_key, "timestamp": ts, "signature": sig})
    else:
        raise RuntimeError("Cloudinary credentials incomplete")

    resp = httpx.post(endpoint, data=data, files=files, timeout=30.0)
    if resp.status_code != 200:
        raise HTTPException(502, f"Cloudinary upload failed: {resp.text[:200]}")
    secure_url = resp.json().get("secure_url")
    if not secure_url:
        raise HTTPException(502, "Cloudinary did not return secure_url")
    return secure_url


async def store_builder_image(upload: UploadFile) -> dict:
    """Validate and persist an uploaded logo/banner image, returning public URL + metadata."""
    content, original, stored_name, mime_type = await read_upload(upload)
    if mime_type not in _ALLOWED_IMAGE_MIMES:
        raise HTTPException(422, "Only PNG, JPG/JPEG, WEBP, or GIF images are supported (no SVG).")
    if len(content) > _MAX_IMAGE_BYTES:
        raise HTTPException(422, "Image exceeds 5 MB limit (recommended under 500 KB).")

    s = get_settings()
    storage_backend = "local"
    saved_path = save_bytes(content, stored_name)

    if s.cloudinary_cloud_name and (s.cloudinary_upload_preset or (s.cloudinary_api_key and s.cloudinary_api_secret)):
        url = _upload_to_cloudinary(content, original, mime_type)
        storage_backend = "cloudinary"
    elif is_real_https_public_url(s.public_base_url):
        url = f"{s.public_base_url.rstrip('/')}/assets/email/{stored_name}"
    else:
        url = f"/assets/email/{stored_name}"

    return {
        "stored_filename": stored_name,
        "original_filename": original,
        "mime_type": mime_type,
        "size": len(content),
        "storage_path": saved_path,
        "url": url,
        "storage_backend": storage_backend,
    }


def prepare_html_images_for_smtp(html_body: str) -> tuple[str, list[InlineImage]]:
    """Convert non-public /assets/email/... URLs into inline CID attachments for SMTP delivery."""
    if not html_body:
        return "", []
    s = get_settings()
    public_ready = is_real_https_public_url(s.public_base_url)

    inline_images: list[InlineImage] = []
    cid_map: dict[str, str] = {}

    def _replace(match: re.Match) -> str:
        full_src = match.group(1)
        stored_name = match.group(2)
        # Keep genuine external HTTPS URLs (including Cloudinary or configured tunnel URL)
        if full_src.startswith("https://") and public_ready and s.public_base_url.rstrip("/") in full_src:
            return match.group(0)
        if full_src.startswith("https://") and "/assets/email/" not in full_src:
            return match.group(0)

        if stored_name not in cid_map:
            try:
                img_bytes = read_bytes(stored_name)
            except FileNotFoundError:
                return match.group(0)
            ext = stored_name.rsplit(".", 1)[-1].lower()
            mime = f"image/{'jpeg' if ext == 'jpg' else ext}"
            cid = f"email-asset-{len(inline_images) + 1}"
            cid_map[stored_name] = cid
            inline_images.append(
                InlineImage(cid=cid, filename=stored_name, content=img_bytes, mime_type=mime)
            )
        return f'src="cid:{cid_map[stored_name]}"'

    rewritten = _ASSET_PATH_RE.sub(_replace, html_body)
    return rewritten, inline_images
