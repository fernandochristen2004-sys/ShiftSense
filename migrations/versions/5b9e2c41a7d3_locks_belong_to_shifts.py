"""Locks belong to a shift, not to one draft, so every draft and repair respects them.

The table was never used by the app, so its rows (none) are dropped.

Revision ID: 5b9e2c41a7d3
Revises: 092e43aaa8fd
Create Date: 2026-12-05 06:40:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '5b9e2c41a7d3'
down_revision: Union[str, Sequence[str], None] = '092e43aaa8fd'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.execute("DELETE FROM locks")
    op.drop_index(op.f('ix_locks_schedule_id'), table_name='locks')
    op.drop_constraint(op.f('uq_locks_schedule_id_shift_id_employee_id'), 'locks', type_='unique')
    op.drop_constraint(op.f('fk_locks_restaurant_id_schedule_id_schedules'), 'locks', type_='foreignkey')
    op.drop_column('locks', 'schedule_id')

    # A shift or person that goes takes its locks along.
    op.drop_constraint(op.f('fk_locks_restaurant_id_shift_id_shifts'), 'locks', type_='foreignkey')
    op.create_foreign_key(
        op.f('fk_locks_restaurant_id_shift_id_shifts'), 'locks', 'shifts',
        ['restaurant_id', 'shift_id'], ['restaurant_id', 'id'], ondelete='CASCADE',
    )
    op.drop_constraint(op.f('fk_locks_restaurant_id_employee_id_employees'), 'locks', type_='foreignkey')
    op.create_foreign_key(
        op.f('fk_locks_restaurant_id_employee_id_employees'), 'locks', 'employees',
        ['restaurant_id', 'employee_id'], ['restaurant_id', 'id'], ondelete='CASCADE',
    )

    op.add_column('locks', sa.Column(
        'created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False,
    ))
    op.create_unique_constraint(op.f('uq_locks_shift_id_employee_id'), 'locks', ['shift_id', 'employee_id'])
    op.create_index(op.f('ix_locks_shift_id'), 'locks', ['shift_id'], unique=False)


def downgrade() -> None:
    """Downgrade schema: back to draft-scoped locks (the shift-scoped ones are dropped)."""
    op.execute("DELETE FROM locks")
    op.drop_index(op.f('ix_locks_shift_id'), table_name='locks')
    op.drop_constraint(op.f('uq_locks_shift_id_employee_id'), 'locks', type_='unique')
    op.drop_column('locks', 'created_at')
    op.drop_constraint(op.f('fk_locks_restaurant_id_employee_id_employees'), 'locks', type_='foreignkey')
    op.create_foreign_key(
        op.f('fk_locks_restaurant_id_employee_id_employees'), 'locks', 'employees',
        ['restaurant_id', 'employee_id'], ['restaurant_id', 'id'], ondelete='RESTRICT',
    )
    op.drop_constraint(op.f('fk_locks_restaurant_id_shift_id_shifts'), 'locks', type_='foreignkey')
    op.create_foreign_key(
        op.f('fk_locks_restaurant_id_shift_id_shifts'), 'locks', 'shifts',
        ['restaurant_id', 'shift_id'], ['restaurant_id', 'id'], ondelete='RESTRICT',
    )
    op.add_column('locks', sa.Column('schedule_id', sa.BigInteger(), nullable=False))
    op.create_foreign_key(
        op.f('fk_locks_restaurant_id_schedule_id_schedules'), 'locks', 'schedules',
        ['restaurant_id', 'schedule_id'], ['restaurant_id', 'id'], ondelete='CASCADE',
    )
    op.create_unique_constraint(
        op.f('uq_locks_schedule_id_shift_id_employee_id'), 'locks',
        ['schedule_id', 'shift_id', 'employee_id'],
    )
    op.create_index(op.f('ix_locks_schedule_id'), 'locks', ['schedule_id'], unique=False)
