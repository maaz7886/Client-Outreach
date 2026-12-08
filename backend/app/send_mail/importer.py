"""Parse recipient lists from CSV or Excel (.xlsx) files with flexible headers."""

import csv
import io
import re
from typing import Any

from fastapi import HTTPException

from app.send_mail.personalize import normalize_var_key

_NAME_KEYS = {"name", "full_name", "fullname", "recipient_name", "student_name", "user_name_display"}
_EMAIL_KEYS = {"email", "email_address", "mail", "e_mail", "recipient_email"}
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _row_to_recipient(raw_row: dict[str, Any]) -> dict | None:
    variables: dict[str, str] = {}
    name: str | None = None
    email: str | None = None

    for raw_key, raw_val in raw_row.items():
        if raw_key is None:
            continue
        key = normalize_var_key(str(raw_key))
        if not key:
            continue
        val = "" if raw_val is None else str(raw_val).strip()
        if val:
            variables[key] = val
        if key in _EMAIL_KEYS and val and not email:
            email = val.lower()
        elif key in _NAME_KEYS and val and not name:
            name = val

    if not name and ("first_name" in variables or "last_name" in variables):
        name = " ".join(p for p in [variables.get("first_name", ""), variables.get("last_name", "")] if p).strip() or None

    if not email:
        return None
    if name and "name" not in variables:
        variables["name"] = name
    variables["email"] = email
    return {
        "recipient_name": name,
        "recipient_email": email,
        "variables": variables,
        "valid_email": bool(_EMAIL_RE.match(email)),
    }


def parse_csv_bytes(content: bytes) -> list[dict]:
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = content.decode("latin-1")
    reader = csv.DictReader(io.StringIO(text.strip()))
    if not reader.fieldnames:
        raise HTTPException(422, "CSV file has no header row")
    rows = []
    for raw in reader:
        rec = _row_to_recipient(raw)
        if rec:
            rows.append(rec)
    return rows


def parse_xlsx_bytes(content: bytes) -> list[dict]:
    try:
        import openpyxl
    except ImportError as exc:
        raise HTTPException(500, "Excel support (openpyxl) is not installed on the server") from exc

    try:
        wb = openpyxl.load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    except Exception as exc:
        raise HTTPException(422, f"Invalid Excel file: {exc}") from exc

    sheet = wb.active
    rows_iter = sheet.iter_rows(values_only=True)
    try:
        headers_raw = next(rows_iter)
    except StopIteration:
        raise HTTPException(422, "Excel sheet is empty")

    headers = [str(h).strip() if h is not None else "" for h in headers_raw]
    if not any(headers):
        raise HTTPException(422, "Excel sheet has no header row")

    rows = []
    for values in rows_iter:
        raw_dict = {
            headers[i]: values[i]
            for i in range(min(len(headers), len(values)))
            if headers[i]
        }
        rec = _row_to_recipient(raw_dict)
        if rec:
            rows.append(rec)
    wb.close()
    return rows


def parse_recipients_file(filename: str, content: bytes) -> list[dict]:
    lower = (filename or "").lower()
    if lower.endswith(".csv"):
        return parse_csv_bytes(content)
    if lower.endswith((".xlsx", ".xlsm")):
        return parse_xlsx_bytes(content)
    if lower.endswith(".xls"):
        raise HTTPException(422, "Legacy .xls format is not supported; please save as .xlsx or .csv")
    raise HTTPException(422, "Unsupported file format. Upload .csv or .xlsx")
