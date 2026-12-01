"""Add staff photos, restaurant logos and user photos.

Each picture sits next to what it belongs to, resized on upload, with its type
and the time it changed (which the picture's URL carries, for caching).

Revision ID: 4dbf7e41df76
Revises: 44868f7ad9d2
Create Date: 2026-12-01 05:22:05.263854

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '4dbf7e41df76'
down_revision: Union[str, Sequence[str], None] = '44868f7ad9d2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

PICTURES = (("employees", "photo"), ("restaurants", "logo"), ("users", "photo"))


def upgrade() -> None:
    """Upgrade schema."""
    for table, prefix in PICTURES:
        op.add_column(table, sa.Column(prefix, sa.LargeBinary(), nullable=True))
        op.add_column(table, sa.Column(f"{prefix}_type", sa.Text(), nullable=True))
        op.add_column(table, sa.Column(
            f"{prefix}_updated_at", sa.DateTime(timezone=True), nullable=True,
            comment="Changes the picture URL",
        ))
        op.create_check_constraint(
            op.f(f"ck_{table}_{prefix}_complete"), table,
            f"({prefix} is null) = ({prefix}_type is null) and "
            f"({prefix} is null) = ({prefix}_updated_at is null)",
        )
        op.create_check_constraint(
            op.f(f"ck_{table}_{prefix}_type"), table,
            f"{prefix}_type is null or {prefix}_type in ('image/jpeg', 'image/png')",
        )
        op.create_check_constraint(
            op.f(f"ck_{table}_{prefix}_size"), table,
            f"{prefix} is null or octet_length({prefix}) <= 524288",
        )


def downgrade() -> None:
    """Downgrade schema."""
    for table, prefix in reversed(PICTURES):
        for name in ("size", "type", "complete"):
            op.drop_constraint(op.f(f"ck_{table}_{prefix}_{name}"), table, type_="check")
        op.drop_column(table, f"{prefix}_updated_at")
        op.drop_column(table, f"{prefix}_type")
        op.drop_column(table, prefix)
