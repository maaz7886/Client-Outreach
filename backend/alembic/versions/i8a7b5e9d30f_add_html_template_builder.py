"""add html template builder columns and email_assets table

Revision ID: i8a7b5e9d30f
Revises: h7f6a4d8c29e
Create Date: 2026-12-08 22:55:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "i8a7b5e9d30f"
down_revision: Union[str, None] = "h7f6a4d8c29e"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("email_templates") as batch_op:
        batch_op.add_column(sa.Column("template_mode", sa.String(length=20), nullable=False, server_default="text"))
        batch_op.add_column(sa.Column("template_type", sa.String(length=40), nullable=True))
        batch_op.add_column(sa.Column("subject_template", sa.String(length=300), nullable=True))
        batch_op.add_column(sa.Column("html_content", sa.Text(), nullable=True))
        batch_op.add_column(sa.Column("editor_config", sa.JSON(), nullable=True))
        batch_op.add_column(sa.Column("header_config", sa.JSON(), nullable=True))
        batch_op.add_column(sa.Column("footer_config", sa.JSON(), nullable=True))

    with op.batch_alter_table("mail_templates") as batch_op:
        batch_op.add_column(sa.Column("template_type", sa.String(length=40), nullable=False, server_default="professional_document"))
        batch_op.add_column(sa.Column("html_content", sa.Text(), nullable=True))
        batch_op.add_column(sa.Column("editor_config", sa.JSON(), nullable=True))
        batch_op.add_column(sa.Column("header_config", sa.JSON(), nullable=True))
        batch_op.add_column(sa.Column("footer_config", sa.JSON(), nullable=True))

    op.create_table(
        "email_assets",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("stored_filename", sa.String(length=255), nullable=False),
        sa.Column("original_filename", sa.String(length=255), nullable=False),
        sa.Column("mime_type", sa.String(length=100), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("storage_path", sa.String(length=500), nullable=False),
        sa.Column("public_url", sa.String(length=1000), nullable=False),
        sa.Column("storage_backend", sa.String(length=30), nullable=False, server_default="local"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("stored_filename"),
    )
    op.create_index("ix_email_assets_stored_filename", "email_assets", ["stored_filename"])


def downgrade() -> None:
    op.drop_index("ix_email_assets_stored_filename", table_name="email_assets")
    op.drop_table("email_assets")
    with op.batch_alter_table("mail_templates") as batch_op:
        batch_op.drop_column("footer_config")
        batch_op.drop_column("header_config")
        batch_op.drop_column("editor_config")
        batch_op.drop_column("html_content")
        batch_op.drop_column("template_type")
    with op.batch_alter_table("email_templates") as batch_op:
        batch_op.drop_column("footer_config")
        batch_op.drop_column("header_config")
        batch_op.drop_column("editor_config")
        batch_op.drop_column("html_content")
        batch_op.drop_column("subject_template")
        batch_op.drop_column("template_type")
        batch_op.drop_column("template_mode")
