"""Add account details (names, phones, emergency contact, ...) and a restaurant's country.

Revision ID: 092e43aaa8fd
Revises: 4dbf7e41df76
Create Date: 2026-12-01 17:28:07.964324

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '092e43aaa8fd'
down_revision: Union[str, Sequence[str], None] = '4dbf7e41df76'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column('restaurants', sa.Column('country', sa.Text(), nullable=True, comment='ISO 3166 code, e.g. LK'))
    op.create_check_constraint(
        op.f('ck_restaurants_country_code'), 'restaurants', "country is null or country ~ '^[A-Z]{2}$'"
    )
    op.add_column('users', sa.Column('first_name', sa.Text(), nullable=True))
    op.add_column('users', sa.Column('last_name', sa.Text(), nullable=True))
    op.add_column('users', sa.Column('mobile', sa.Text(), nullable=True, comment='With its country code: "+94 77 123 4567"'))
    op.add_column('users', sa.Column('home_phone', sa.Text(), nullable=True))
    op.add_column('users', sa.Column('birth_date', sa.Date(), nullable=True))
    op.add_column('users', sa.Column('pronouns', sa.Text(), nullable=True))
    op.add_column('users', sa.Column('employee_number', sa.Text(), nullable=True))
    op.add_column('users', sa.Column('language', sa.Text(), server_default=sa.text("'en'"), nullable=False))
    op.add_column('users', sa.Column('emergency_name', sa.Text(), nullable=True))
    op.add_column('users', sa.Column('emergency_phone', sa.Text(), nullable=True))
    op.add_column('users', sa.Column('visible_to_team', sa.Boolean(), server_default=sa.text('true'), nullable=False))


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column('users', 'visible_to_team')
    op.drop_column('users', 'emergency_phone')
    op.drop_column('users', 'emergency_name')
    op.drop_column('users', 'language')
    op.drop_column('users', 'employee_number')
    op.drop_column('users', 'pronouns')
    op.drop_column('users', 'birth_date')
    op.drop_column('users', 'home_phone')
    op.drop_column('users', 'mobile')
    op.drop_column('users', 'last_name')
    op.drop_column('users', 'first_name')
    op.drop_constraint(op.f('ck_restaurants_country_code'), 'restaurants', type_='check')
    op.drop_column('restaurants', 'country')
