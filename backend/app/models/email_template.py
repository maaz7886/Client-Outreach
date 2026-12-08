"""Reusable email template — supports classic text-prompt context and HTML visual builder."""

from sqlalchemy import JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin


class EmailTemplate(TimestampMixin, Base):
    __tablename__ = "email_templates"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text)
    additional_context: Mapped[str | None] = mapped_column(Text)
    formatting_notes: Mapped[str | None] = mapped_column(Text)

    template_mode: Mapped[str] = mapped_column(String(20), default="text")
    template_type: Mapped[str | None] = mapped_column(String(40))
    subject_template: Mapped[str | None] = mapped_column(String(300))
    html_content: Mapped[str | None] = mapped_column(Text)
    editor_config: Mapped[dict | None] = mapped_column(JSON)
    header_config: Mapped[dict | None] = mapped_column(JSON)
    footer_config: Mapped[dict | None] = mapped_column(JSON)
