"""Drop and recreate the past-paper studio tables (M3) in the local database, then reseed papers.

    python -m app.scripts.reset_paper_tables

Needed once on a database created before E05 (FYP-32), which changed `paper_sessions` (modes,
attempts, timing). Only the `paper*` tables are touched: students' paper sessions, marks,
analyses and hints are deleted, and the seeded papers come back. Uploaded paper files on disk
are left alone. Every other table keeps its data.
"""

from app.core.config import get_settings
from app.db.base import Base
from app.db.seed import seed_database
from app.db.session import create_db_engine, init_db


def main() -> None:
    import app.db.models  # noqa: F401  (registers every table)

    engine = create_db_engine(get_settings())
    tables = [t for t in reversed(Base.metadata.sorted_tables) if t.name.startswith("paper")]
    Base.metadata.drop_all(engine, tables=tables)
    init_db(engine)
    seed_database(engine)
    print("Recreated:", ", ".join(sorted(t.name for t in tables)))


if __name__ == "__main__":
    main()
