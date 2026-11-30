"""Allow all-day weekly availability (start equal to end = 24 hours).

Revision ID: d4c8e1f7a2b3
Revises: bfe1e37a2c31
Create Date: 2026-11-30

"""
from typing import Sequence, Union

from alembic import op

revision: str = "d4c8e1f7a2b3"
down_revision: Union[str, Sequence[str], None] = "bfe1e37a2c31"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_constraint(op.f("ck_availability_rules_not_empty"), "availability_rules", type_="check")


def downgrade() -> None:
    # All-day rules can't be kept under the old constraint.
    op.execute("DELETE FROM availability_rules WHERE start_time = end_time")
    op.create_check_constraint(
        op.f("ck_availability_rules_not_empty"), "availability_rules", "start_time <> end_time"
    )
