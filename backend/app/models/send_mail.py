"""Dedicated models for the standalone Send Mail workflow.

Completely isolated from the College Outreach pipeline (colleges, contacts,
email_drafts, followups) so existing workflows remain unaffected."""

from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin, utcnow


class MailTemplate(TimestampMixin, Base):
    """Reusable template with optional banner image and custom placeholders."""

    __tablename__ = "mail_templates"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    category: Mapped[str | None] = mapped_column(String(100))
    description: Mapped[str | None] = mapped_column(Text)
    template_type: Mapped[str] = mapped_column(String(40), default="professional_document")
    subject_template: Mapped[str] = mapped_column(String(300))
    body_template: Mapped[str] = mapped_column(Text)
    html_content: Mapped[str | None] = mapped_column(Text)
    editor_config: Mapped[dict | None] = mapped_column(JSON)
    header_config: Mapped[dict | None] = mapped_column(JSON)
    footer_config: Mapped[dict | None] = mapped_column(JSON)
    personalization_instructions: Mapped[str | None] = mapped_column(Text)
    use_llm: Mapped[bool] = mapped_column(Boolean, default=True)
    footer_text: Mapped[str | None] = mapped_column(Text)

    # Optional header banner / company logo stored via app.sender.storage
    banner_filename: Mapped[str | None] = mapped_column(String(255))
    banner_original_filename: Mapped[str | None] = mapped_column(String(255))
    banner_mime_type: Mapped[str | None] = mapped_column(String(100))
    banner_size: Mapped[int | None] = mapped_column(Integer)
    banner_alt: Mapped[str | None] = mapped_column(String(255))
    banner_link_url: Mapped[str | None] = mapped_column(String(500))


class EmailAsset(Base):
    """Uploaded company logos / header banners for the HTML Template Builder."""

    __tablename__ = "email_assets"

    id: Mapped[int] = mapped_column(primary_key=True)
    stored_filename: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    original_filename: Mapped[str] = mapped_column(String(255))
    mime_type: Mapped[str] = mapped_column(String(100))
    size: Mapped[int] = mapped_column(Integer)
    storage_path: Mapped[str] = mapped_column(String(500))
    public_url: Mapped[str] = mapped_column(String(1000))
    storage_backend: Mapped[str] = mapped_column(String(30), default="local")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class MailBatch(TimestampMixin, Base):
    """A Send Mail job holding recipients, drafts, approval status, and send logs."""

    __tablename__ = "mail_batches"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    template_id: Mapped[int | None] = mapped_column(
        ForeignKey("mail_templates.id", ondelete="SET NULL"), nullable=True
    )
    sender_profile_id: Mapped[int | None] = mapped_column(
        ForeignKey("sender_profiles.id", ondelete="SET NULL"), nullable=True
    )
    from_name: Mapped[str | None] = mapped_column(String(200))
    from_email: Mapped[str | None] = mapped_column(String(320))
    extra_instructions: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20), default="DRAFTING")

    total_recipients: Mapped[int] = mapped_column(Integer, default=0)
    drafted_count: Mapped[int] = mapped_column(Integer, default=0)
    approved_count: Mapped[int] = mapped_column(Integer, default=0)
    sent_count: Mapped[int] = mapped_column(Integer, default=0)
    failed_count: Mapped[int] = mapped_column(Integer, default=0)

    created_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    template: Mapped["MailTemplate | None"] = relationship()
    recipients: Mapped[list["MailRecipientDraft"]] = relationship(
        back_populates="batch", cascade="all, delete-orphan", order_by="MailRecipientDraft.id"
    )
    attachments: Mapped[list["MailBatchAttachment"]] = relationship(
        back_populates="batch", cascade="all, delete-orphan", order_by="MailBatchAttachment.id"
    )


class MailBatchAttachment(Base):
    """Optional file attachment sent with every email in a MailBatch."""

    __tablename__ = "mail_batch_attachments"

    id: Mapped[int] = mapped_column(primary_key=True)
    batch_id: Mapped[int] = mapped_column(
        ForeignKey("mail_batches.id", ondelete="CASCADE"), index=True
    )
    filename: Mapped[str] = mapped_column(String(255))
    original_filename: Mapped[str] = mapped_column(String(255))
    mime_type: Mapped[str] = mapped_column(String(100))
    size: Mapped[int] = mapped_column(Integer)
    storage_path: Mapped[str] = mapped_column(String(500))
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    batch: Mapped[MailBatch] = relationship(back_populates="attachments")


class MailRecipientDraft(TimestampMixin, Base):
    """Per-recipient personalized email draft, approval state, and send result."""

    __tablename__ = "mail_recipient_drafts"

    id: Mapped[int] = mapped_column(primary_key=True)
    batch_id: Mapped[int] = mapped_column(
        ForeignKey("mail_batches.id", ondelete="CASCADE"), index=True
    )
    recipient_name: Mapped[str | None] = mapped_column(String(200))
    recipient_email: Mapped[str] = mapped_column(String(320))
    variables: Mapped[dict | None] = mapped_column(JSON)

    subject: Mapped[str | None] = mapped_column(String(300))
    body_text: Mapped[str | None] = mapped_column(Text)
    body_html: Mapped[str | None] = mapped_column(Text)
    validation_report: Mapped[dict | None] = mapped_column(JSON)

    # PENDING | DRAFT | APPROVED | REJECTED | SENT | FAILED | SUPPRESSED
    status: Mapped[str] = mapped_column(String(20), default="PENDING")
    approved_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    provider_message_id: Mapped[str | None] = mapped_column(String(300))
    error: Mapped[str | None] = mapped_column(Text)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    batch: Mapped[MailBatch] = relationship(back_populates="recipients")
