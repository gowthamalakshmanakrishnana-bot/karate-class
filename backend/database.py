import json
import os
import re
import secrets
import sqlite3
import ssl
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple
from urllib.parse import parse_qs, unquote, urlparse

from dotenv import load_dotenv
import pg8000.dbapi as pg_dbapi

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

DATA_DIR = BASE_DIR / "data"
DB_PATH = Path(os.environ.get("KARATE_DB_PATH", str(DATA_DIR / "karate_academy.db")))

DB_INTEGRITY_ERRORS = (sqlite3.IntegrityError, pg_dbapi.IntegrityError)

AUDIT_TABLES = [
    "batches",
    "students",
    "attendance",
    "fee_payments",
    "timetable",
    "class_rules",
    "kata_scores",
    "kumite_matches",
    "tournaments",
    "tournament_participants",
    "tournament_matches",
]

AUDIT_COLUMNS = [
    ("created_by_role", "TEXT NOT NULL DEFAULT ''"),
    ("created_by_id", "INTEGER"),
    ("created_by_name", "TEXT NOT NULL DEFAULT ''"),
    ("updated_by_role", "TEXT NOT NULL DEFAULT ''"),
    ("updated_by_id", "INTEGER"),
    ("updated_by_name", "TEXT NOT NULL DEFAULT ''"),
]

# Tables whose primary key is NOT an auto-increment `id` column
NON_ID_TABLES = {"academy_settings", "user_roles_permissions"}


def get_database_url() -> str:
    """Return configured PostgreSQL/Supabase URL unless KARATE_DB_PATH forces isolated SQLite (tests)."""
    if os.environ.get("KARATE_FORCE_SQLITE") == "1":
        return ""
    if os.environ.get("KARATE_DB_PATH") and not os.environ.get("KARATE_USE_POSTGRES_IN_TESTS"):
        return ""
    return (
        os.environ.get("DATABASE_URL")
        or os.environ.get("SUPABASE_DB_URL")
        or ""
    ).strip()


def is_postgres_mode() -> bool:
    url = get_database_url().lower()
    return url.startswith("postgres://") or url.startswith("postgresql://")


def get_db_engine_name() -> str:
    return "postgresql" if is_postgres_mode() else "sqlite"


def get_safe_db_target() -> str:
    """Return non-secret database connection description (never exposes password)."""
    if is_postgres_mode():
        parsed = urlparse(get_database_url())
        host = parsed.hostname or "postgres"
        port = parsed.port or 5432
        dbname = (parsed.path or "/postgres").lstrip("/") or "postgres"
        return f"PostgreSQL (Supabase): {host}:{port}/{dbname}"
    return str(DB_PATH)


class CompatRow(dict):
    """Dict subclass matching sqlite3.Row access by column name or integer index."""

    def __init__(self, cols: Sequence[str], values: Sequence[Any]) -> None:
        super().__init__(zip(cols, values))
        self._values = tuple(values)

    def __getitem__(self, key: Any) -> Any:
        if isinstance(key, int):
            return self._values[key]
        return super().__getitem__(key)


def _translate_sqlite_sql_to_pg(sql: str) -> str:
    """Translate SQLite dialect idioms used in queries into PostgreSQL SQL."""
    s = sql.strip()
    if s.upper().startswith("BEGIN IMMEDIATE"):
        return "BEGIN"

    # Replace datetime('now') and date('now') outside custom formatting
    s = re.sub(
        r"datetime\(\s*'now'\s*\)",
        "to_char(CURRENT_TIMESTAMP, 'YYYY-MM-DD HH24:MI:SS')",
        s,
        flags=re.IGNORECASE,
    )
    s = re.sub(
        r"date\(\s*'now'\s*\)",
        "to_char(CURRENT_DATE, 'YYYY-MM-DD')",
        s,
        flags=re.IGNORECASE,
    )

    # Translate INSERT OR IGNORE -> INSERT ... ON CONFLICT DO NOTHING
    if re.match(r"^INSERT\s+OR\s+IGNORE\s+INTO\b", s, flags=re.IGNORECASE):
        s = re.sub(r"^INSERT\s+OR\s+IGNORE\s+INTO\b", "INSERT INTO", s, flags=re.IGNORECASE)
        if "ON CONFLICT" not in s.upper():
            s = s.rstrip(";") + " ON CONFLICT DO NOTHING"

    # Translate INSERT OR REPLACE INTO academy_settings (key, value)
    if re.match(r"^INSERT\s+OR\s+REPLACE\s+INTO\s+academy_settings\b", s, flags=re.IGNORECASE):
        s = re.sub(
            r"^INSERT\s+OR\s+REPLACE\s+INTO\s+academy_settings\b",
            "INSERT INTO academy_settings",
            s,
            flags=re.IGNORECASE,
        )
        s = s.rstrip(";") + " ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value"

    # Replace `?` positional placeholders outside single-quoted string literals with `%s`
    out: List[str] = []
    in_quote = False
    i = 0
    while i < len(s):
        ch = s[i]
        if ch == "'":
            out.append(ch)
            # Handle escaped single quote ''
            if in_quote and i + 1 < len(s) and s[i + 1] == "'":
                out.append("'")
                i += 2
                continue
            in_quote = not in_quote
        elif ch == "?" and not in_quote:
            out.append("%s")
        elif ch == "%":
            out.append("%%")
        else:
            out.append(ch)
        i += 1
    return "".join(out)


def _should_append_returning_id(pg_sql: str) -> bool:
    upper = pg_sql.strip().upper()
    if not upper.startswith("INSERT INTO "):
        return False
    if "RETURNING " in upper or "ON CONFLICT DO NOTHING" in upper:
        return False
    m = re.match(r"^INSERT\s+INTO\s+(?:public\.)?([a-zA-Z0-9_]+)", pg_sql.strip(), re.IGNORECASE)
    if not m:
        return False
    tbl = m.group(1).lower()
    return tbl not in NON_ID_TABLES


class PgCompatCursor:
    def __init__(self, conn: "PgCompatConnection") -> None:
        self._conn = conn
        self._cur = conn._raw.cursor()
        self.lastrowid: Optional[int] = None
        self.rowcount: int = -1
        self._cols: List[str] = []

    def execute(self, sql: str, params: Sequence[Any] = ()) -> "PgCompatCursor":
        pg_sql = _translate_sqlite_sql_to_pg(sql)
        append_ret = _should_append_returning_id(pg_sql)
        if append_ret:
            pg_sql = pg_sql.rstrip(";") + " RETURNING id"

        if params:
            self._cur.execute(pg_sql, tuple(params))
        else:
            self._cur.execute(pg_sql)

        self.rowcount = self._cur.rowcount
        self._cols = [desc[0] for desc in self._cur.description] if self._cur.description else []
        self.lastrowid = None

        if append_ret and self._cur.description:
            row = self._cur.fetchone()
            if row:
                self.lastrowid = int(row[0])
            self._cols = []
        return self

    def executemany(self, sql: str, seq_of_params: Iterable[Sequence[Any]]) -> "PgCompatCursor":
        pg_sql = _translate_sqlite_sql_to_pg(sql)
        for p in seq_of_params:
            self._cur.execute(pg_sql, tuple(p))
        return self

    def fetchone(self) -> Optional[CompatRow]:
        row = self._cur.fetchone()
        if row is None:
            return None
        return CompatRow(self._cols, row)

    def fetchall(self) -> List[CompatRow]:
        rows = self._cur.fetchall()
        return [CompatRow(self._cols, r) for r in rows]


class PgCompatConnection:
    """SQLite-compatible connection wrapper backed by pg8000 PostgreSQL / Supabase."""

    def __init__(self, raw_conn: Any) -> None:
        self._raw = raw_conn

    def cursor(self) -> PgCompatCursor:
        return PgCompatCursor(self)

    def execute(self, sql: str, params: Sequence[Any] = ()) -> PgCompatCursor:
        cur = self.cursor()
        return cur.execute(sql, params)

    def executemany(self, sql: str, seq_of_params: Iterable[Sequence[Any]]) -> PgCompatCursor:
        cur = self.cursor()
        return cur.executemany(sql, seq_of_params)

    def executescript(self, script: str) -> None:
        cur = self._raw.cursor()
        cur.execute(script)

    def commit(self) -> None:
        self._raw.commit()

    def rollback(self) -> None:
        self._raw.rollback()

    def close(self) -> None:
        self._raw.close()


def _open_pg_connection() -> PgCompatConnection:
    url = get_database_url()
    parsed = urlparse(url)
    qs = parse_qs(parsed.query)
    sslmode = (qs.get("sslmode", [""])[0] or "").lower()
    host = parsed.hostname or "localhost"
    port = int(parsed.port or 5432)
    user = unquote(parsed.username or "postgres")
    password = unquote(parsed.password or "")
    database = (parsed.path or "/postgres").lstrip("/") or "postgres"

    ssl_ctx = None
    if sslmode in ("verify-ca", "verify-full"):
        ssl_ctx = ssl.create_default_context()
    elif sslmode == "require" or "supabase" in host.lower():
        ssl_ctx = ssl.create_default_context()
        ssl_ctx.check_hostname = False
        ssl_ctx.verify_mode = ssl.CERT_NONE

    raw = pg_dbapi.connect(
        user=user,
        password=password,
        host=host,
        port=port,
        database=database,
        ssl_context=ssl_ctx,
        timeout=15,
    )
    return PgCompatConnection(raw)


def get_connection() -> Any:
    if is_postgres_mode():
        return _open_pg_connection()

    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False, timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    return conn


def _ensure_extra_columns_sqlite(conn: sqlite3.Connection) -> None:
    """Safely add new optional columns to existing SQLite tables without losing data."""
    stu_cols = {row["name"] for row in conn.execute("PRAGMA table_info(students)").fetchall()}
    if "photo_url" not in stu_cols:
        conn.execute("ALTER TABLE students ADD COLUMN photo_url TEXT NOT NULL DEFAULT '';")
    if "date_of_birth" not in stu_cols:
        conn.execute("ALTER TABLE students ADD COLUMN date_of_birth TEXT NOT NULL DEFAULT '';")
    if "parent_guardian_contact" not in stu_cols:
        conn.execute("ALTER TABLE students ADD COLUMN parent_guardian_contact TEXT NOT NULL DEFAULT '';")

    fee_cols = {row["name"] for row in conn.execute("PRAGMA table_info(fee_payments)").fetchall()}
    if "pending_amount" not in fee_cols:
        conn.execute("ALTER TABLE fee_payments ADD COLUMN pending_amount REAL NOT NULL DEFAULT 0;")

    kum_cols = {row["name"] for row in conn.execute("PRAGMA table_info(kumite_matches)").fetchall()}
    if "tournament_id" not in kum_cols:
        conn.execute(
            "ALTER TABLE kumite_matches ADD COLUMN tournament_id INTEGER REFERENCES tournaments(id) ON DELETE SET NULL;"
        )

    tm_cols = {row["name"] for row in conn.execute("PRAGMA table_info(tournament_matches)").fetchall()}
    if "started_at" not in tm_cols:
        conn.execute("ALTER TABLE tournament_matches ADD COLUMN started_at TEXT NOT NULL DEFAULT '';")
    if "paused_at" not in tm_cols:
        conn.execute("ALTER TABLE tournament_matches ADD COLUMN paused_at TEXT NOT NULL DEFAULT '';")
    if "match_number" not in tm_cols:
        conn.execute("ALTER TABLE tournament_matches ADD COLUMN match_number INTEGER NOT NULL DEFAULT 0;")
    if "scheduled_time" not in tm_cols:
        conn.execute("ALTER TABLE tournament_matches ADD COLUMN scheduled_time TEXT NOT NULL DEFAULT '';")
    if "weight_category" not in tm_cols:
        conn.execute("ALTER TABLE tournament_matches ADD COLUMN weight_category TEXT NOT NULL DEFAULT '';")
    if "age_category" not in tm_cols:
        conn.execute("ALTER TABLE tournament_matches ADD COLUMN age_category TEXT NOT NULL DEFAULT '';")

    tms_cols = {row["name"] for row in conn.execute("PRAGMA table_info(tournament_match_scores)").fetchall()}
    if "timer_state" not in tms_cols:
        conn.execute(
            "ALTER TABLE tournament_match_scores ADD COLUMN timer_state TEXT NOT NULL DEFAULT 'Idle';"
        )
    if "timer_started_at" not in tms_cols:
        conn.execute(
            "ALTER TABLE tournament_match_scores ADD COLUMN timer_started_at TEXT NOT NULL DEFAULT '';"
        )

    tm_sql_row = conn.execute(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tournament_matches'"
    ).fetchone()
    tm_sql_txt = tm_sql_row["sql"] if tm_sql_row else ""
    if tm_sql_row and ("'Paused'" not in tm_sql_txt or "'Postponed'" not in tm_sql_txt):
        conn.execute("PRAGMA foreign_keys = OFF;")
        conn.executescript(
            """
            CREATE TABLE tournament_matches_new (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
                category_id INTEGER REFERENCES tournament_categories(id) ON DELETE SET NULL,
                round_id INTEGER NOT NULL REFERENCES tournament_rounds(id) ON DELETE CASCADE,
                round_number INTEGER NOT NULL,
                match_order INTEGER NOT NULL DEFAULT 0,
                match_number INTEGER NOT NULL DEFAULT 0,
                scheduled_time TEXT NOT NULL DEFAULT '',
                weight_category TEXT NOT NULL DEFAULT '',
                age_category TEXT NOT NULL DEFAULT '',
                bracket_slot TEXT NOT NULL DEFAULT '',
                next_match_id INTEGER REFERENCES tournament_matches_new(id) ON DELETE SET NULL,
                next_corner TEXT NOT NULL DEFAULT '' CHECK (next_corner IN ('', 'Red', 'Blue')),
                red_student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
                blue_student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
                winner_student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
                loser_student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
                winner_corner TEXT NOT NULL DEFAULT 'None' CHECK (winner_corner IN ('None', 'Red', 'Blue')),
                win_reason TEXT NOT NULL DEFAULT '',
                is_bye INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'Scheduled' CHECK (status IN ('Scheduled', 'Live', 'Paused', 'Completed', 'Postponed', 'Bye')),
                started_at TEXT NOT NULL DEFAULT '',
                paused_at TEXT NOT NULL DEFAULT '',
                confirmed_at TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                created_by_role TEXT NOT NULL DEFAULT '',
                created_by_id INTEGER,
                created_by_name TEXT NOT NULL DEFAULT '',
                updated_by_role TEXT NOT NULL DEFAULT '',
                updated_by_id INTEGER,
                updated_by_name TEXT NOT NULL DEFAULT ''
            );
            INSERT INTO tournament_matches_new (
                id, tournament_id, category_id, round_id, round_number, match_order,
                match_number, scheduled_time, weight_category, age_category,
                bracket_slot, next_match_id, next_corner, red_student_id, blue_student_id,
                winner_student_id, loser_student_id, winner_corner, win_reason, is_bye,
                status, started_at, paused_at, confirmed_at, created_at,
                created_by_role, created_by_id, created_by_name,
                updated_by_role, updated_by_id, updated_by_name
            )
            SELECT
                id, tournament_id, category_id, round_id, round_number, match_order,
                COALESCE(match_number, 0), COALESCE(scheduled_time, ''), COALESCE(weight_category, ''), COALESCE(age_category, ''),
                bracket_slot, next_match_id, next_corner, red_student_id, blue_student_id,
                winner_student_id, loser_student_id, winner_corner, win_reason, is_bye,
                status, COALESCE(started_at, ''), COALESCE(paused_at, ''), confirmed_at, created_at,
                COALESCE(created_by_role, ''), created_by_id, COALESCE(created_by_name, ''),
                COALESCE(updated_by_role, ''), updated_by_id, COALESCE(updated_by_name, '')
            FROM tournament_matches;
            DROP TABLE tournament_matches;
            ALTER TABLE tournament_matches_new RENAME TO tournament_matches;
            """
        )
        conn.execute("PRAGMA foreign_keys = ON;")


def _ensure_audit_columns_sqlite(conn: sqlite3.Connection) -> None:
    for table in AUDIT_TABLES:
        existing_cols = {
            row["name"] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()
        }
        for col_name, col_def in AUDIT_COLUMNS:
            if col_name not in existing_cols:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {col_name} {col_def};")


def _seed_system_defaults(conn: Any) -> None:
    """Seed only empty configuration keys, JWT secret, and role definitions (zero sample data)."""
    default_settings = [
        ("academy_name", "Karate Academy"),
        ("academy_subtitle", ""),
        ("academy_phone", ""),
        ("academy_address", ""),
        ("currency_symbol", "₹"),
        ("kata_scoring_method", "drop_high_low_sum"),
        ("kata_min_score", "0.0"),
        ("kata_max_score", "10.0"),
        ("kumite_default_duration", "120"),
        ("kumite_mercy_spread", "8"),
        ("kumite_max_penalties", "4"),
        ("kumite_use_senshu", "1"),
        ("weekly_tournament_enabled", "1"),
        ("monthly_tournament_enabled", "1"),
        ("jwt_secret", os.environ.get("KARATE_JWT_SECRET") or secrets.token_hex(32)),
    ]
    conn.executemany(
        "INSERT OR IGNORE INTO academy_settings (key, value) VALUES (?, ?)",
        default_settings,
    )

    roles = [
        (
            "master_admin",
            "Master Admin",
            json.dumps(
                [
                    "all_dashboards",
                    "manage_admin_accounts",
                    "manage_students",
                    "manage_attendance",
                    "manage_fees",
                    "manage_timetable",
                    "manage_rules",
                    "manage_kata_scorecards",
                    "manage_kumite_scorecards",
                    "manage_tournaments",
                    "manage_leaderboard",
                    "view_reports",
                    "manage_settings",
                    "manage_database",
                ]
            ),
            "Single top-level academy authority with full access.",
        ),
        (
            "admin",
            "Admin",
            json.dumps(
                [
                    "admin_dashboard",
                    "manage_students",
                    "manage_attendance",
                    "manage_fees",
                    "manage_timetable",
                    "manage_rules",
                    "manage_kata_scorecards",
                    "manage_kumite_scorecards",
                    "manage_tournaments",
                    "manage_leaderboard",
                    "view_reports",
                ]
            ),
            "Academy instructor/staff role with operational access.",
        ),
    ]
    conn.executemany(
        """
        INSERT OR IGNORE INTO user_roles_permissions
            (role_name, display_name, permissions_json, description)
        VALUES (?, ?, ?, ?)
        """,
        roles,
    )


def _init_postgres(conn: PgCompatConnection) -> None:
    migration_file = BASE_DIR / "supabase" / "migrations" / "001_complete_karate_academy_schema.sql"
    if not migration_file.exists():
        raise RuntimeError(f"Missing Postgres migration file: {migration_file}")
    sql_text = migration_file.read_text(encoding="utf-8")
    # Split statements safely or execute DO $$ block separately
    conn.executescript(sql_text)

    # Idempotent column safety checks for existing Postgres tables
    alter_statements = [
        "ALTER TABLE public.students ADD COLUMN IF NOT EXISTS date_of_birth TEXT NOT NULL DEFAULT '';",
        "ALTER TABLE public.students ADD COLUMN IF NOT EXISTS parent_guardian_contact TEXT NOT NULL DEFAULT '';",
        "ALTER TABLE public.students ADD COLUMN IF NOT EXISTS photo_url TEXT NOT NULL DEFAULT '';",
        "ALTER TABLE public.fee_payments ADD COLUMN IF NOT EXISTS pending_amount DOUBLE PRECISION NOT NULL DEFAULT 0;",
        "ALTER TABLE public.kumite_matches ADD COLUMN IF NOT EXISTS tournament_id INTEGER REFERENCES public.tournaments(id) ON DELETE SET NULL;",
        "ALTER TABLE public.tournament_matches ADD COLUMN IF NOT EXISTS match_number INTEGER NOT NULL DEFAULT 0;",
        "ALTER TABLE public.tournament_matches ADD COLUMN IF NOT EXISTS scheduled_time TEXT NOT NULL DEFAULT '';",
        "ALTER TABLE public.tournament_matches ADD COLUMN IF NOT EXISTS weight_category TEXT NOT NULL DEFAULT '';",
        "ALTER TABLE public.tournament_matches ADD COLUMN IF NOT EXISTS age_category TEXT NOT NULL DEFAULT '';",
    ]
    for stmt in alter_statements:
        conn.execute(stmt)

    conn.executescript(
        """
        DO $$
        DECLARE c_name TEXT;
        BEGIN
            SELECT conname INTO c_name
            FROM pg_constraint
            WHERE conrelid = 'public.tournament_matches'::regclass
              AND contype = 'c'
              AND pg_get_constraintdef(oid) LIKE '%status%'
              AND pg_get_constraintdef(oid) NOT LIKE '%Postponed%'
            LIMIT 1;
            IF c_name IS NOT NULL THEN
                EXECUTE format('ALTER TABLE public.tournament_matches DROP CONSTRAINT %I', c_name);
                ALTER TABLE public.tournament_matches
                    ADD CONSTRAINT tournament_matches_status_check
                    CHECK (status IN ('Scheduled', 'Live', 'Paused', 'Completed', 'Postponed', 'Bye'));
            END IF;
        END $$;
        """
    )

    realtime_migration = BASE_DIR / "supabase" / "migrations" / "003_live_tournament_realtime.sql"
    if realtime_migration.exists():
        conn.executescript(realtime_migration.read_text(encoding="utf-8"))

    _seed_system_defaults(conn)
    conn.commit()


def _init_sqlite(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS academy_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS user_roles_permissions (
            role_name TEXT PRIMARY KEY,
            display_name TEXT NOT NULL,
            permissions_json TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS master_admin (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            username TEXT NOT NULL UNIQUE,
            full_name TEXT NOT NULL DEFAULT 'Master Admin',
            password_hash TEXT NOT NULL,
            recovery_key_hash TEXT NOT NULL,
            token_version INTEGER NOT NULL DEFAULT 1,
            last_login_at TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS admin_accounts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE,
            full_name TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            recovery_key_hash TEXT NOT NULL DEFAULT '',
            is_active INTEGER NOT NULL DEFAULT 1,
            token_version INTEGER NOT NULL DEFAULT 1,
            created_by_master_id INTEGER REFERENCES master_admin(id) ON DELETE SET NULL,
            last_login_at TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS account_creation_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            target_role TEXT NOT NULL,
            target_account_id INTEGER,
            target_username TEXT NOT NULL,
            action TEXT NOT NULL,
            actor_role TEXT NOT NULL DEFAULT '',
            actor_id INTEGER,
            actor_name TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS password_recovery_records (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            account_role TEXT NOT NULL,
            account_id INTEGER,
            username TEXT NOT NULL,
            recovery_status TEXT NOT NULL,
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS batches (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL UNIQUE,
            description TEXT NOT NULL DEFAULT '',
            default_fee REAL NOT NULL DEFAULT 1500,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS students (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            student_code TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            date_of_birth TEXT NOT NULL DEFAULT '',
            age INTEGER NOT NULL,
            gender TEXT NOT NULL CHECK (gender IN ('Male', 'Female', 'Other')),
            phone TEXT NOT NULL,
            parent_guardian_contact TEXT NOT NULL DEFAULT '',
            address TEXT NOT NULL DEFAULT '',
            joining_date TEXT NOT NULL,
            batch_id INTEGER REFERENCES batches(id) ON DELETE SET NULL,
            belt_rank TEXT NOT NULL DEFAULT 'White Belt',
            monthly_fee REAL NOT NULL DEFAULT 1500,
            status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Inactive')),
            photo_url TEXT NOT NULL DEFAULT '',
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS attendance (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
            batch_id INTEGER REFERENCES batches(id) ON DELETE SET NULL,
            date TEXT NOT NULL,
            status TEXT NOT NULL CHECK (status IN ('Present', 'Absent')),
            remarks TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE (student_id, date)
        );

        CREATE TABLE IF NOT EXISTS student_monthly_fees (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
            billing_month TEXT NOT NULL,
            fee_amount REAL NOT NULL,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE (student_id, billing_month)
        );

        CREATE TABLE IF NOT EXISTS fee_payments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            receipt_no TEXT NOT NULL UNIQUE,
            student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
            billing_month TEXT NOT NULL,
            expected_fee REAL NOT NULL,
            amount_paid REAL NOT NULL,
            pending_amount REAL NOT NULL DEFAULT 0,
            payment_date TEXT NOT NULL,
            payment_method TEXT NOT NULL DEFAULT 'Cash',
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS timetable (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            weekday TEXT NOT NULL CHECK (weekday IN (
                'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'
            )),
            start_time TEXT NOT NULL,
            end_time TEXT NOT NULL,
            batch_id INTEGER REFERENCES batches(id) ON DELETE SET NULL,
            instructor TEXT NOT NULL,
            session_focus TEXT NOT NULL DEFAULT 'General Karate & Kata',
            room TEXT NOT NULL DEFAULT 'Main Dojo Hall',
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS class_rules (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            rule_number INTEGER NOT NULL,
            title TEXT NOT NULL,
            description TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'Dojo Etiquette',
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS kata_scores (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
            competition_name TEXT NOT NULL,
            kata_name TEXT NOT NULL DEFAULT '',
            age_category TEXT NOT NULL,
            belt_category TEXT NOT NULL,
            round_number TEXT NOT NULL,
            judge1 REAL NOT NULL,
            judge2 REAL NOT NULL,
            judge3 REAL NOT NULL,
            judge4 REAL NOT NULL,
            judge5 REAL NOT NULL,
            highest_score REAL NOT NULL,
            lowest_score REAL NOT NULL,
            final_score REAL NOT NULL,
            scoring_method TEXT NOT NULL DEFAULT 'drop_high_low_sum',
            notes TEXT NOT NULL DEFAULT '',
            event_date TEXT NOT NULL DEFAULT (date('now')),
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS tournaments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            tournament_type TEXT NOT NULL CHECK (tournament_type IN ('Weekly', 'Monthly')),
            scheduled_date TEXT NOT NULL,
            pairing_mode TEXT NOT NULL DEFAULT 'random' CHECK (pairing_mode IN ('random', 'manual')),
            status TEXT NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Active', 'Completed')),
            is_enabled INTEGER NOT NULL DEFAULT 1,
            is_published INTEGER NOT NULL DEFAULT 1,
            match_duration_seconds INTEGER NOT NULL DEFAULT 120,
            winning_gap INTEGER NOT NULL DEFAULT 8,
            max_penalties INTEGER NOT NULL DEFAULT 4,
            use_senshu INTEGER NOT NULL DEFAULT 1,
            champion_student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS kumite_matches (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tournament_id INTEGER REFERENCES tournaments(id) ON DELETE SET NULL,
            competition_name TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT '',
            round_number TEXT NOT NULL,
            red_student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
            blue_student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
            red_score INTEGER NOT NULL DEFAULT 0,
            blue_score INTEGER NOT NULL DEFAULT 0,
            red_yuko INTEGER NOT NULL DEFAULT 0,
            red_wazaari INTEGER NOT NULL DEFAULT 0,
            red_ippon INTEGER NOT NULL DEFAULT 0,
            blue_yuko INTEGER NOT NULL DEFAULT 0,
            blue_wazaari INTEGER NOT NULL DEFAULT 0,
            blue_ippon INTEGER NOT NULL DEFAULT 0,
            red_penalties INTEGER NOT NULL DEFAULT 0,
            blue_penalties INTEGER NOT NULL DEFAULT 0,
            senshu TEXT NOT NULL DEFAULT 'None' CHECK (senshu IN ('None', 'Red', 'Blue')),
            duration_seconds INTEGER NOT NULL DEFAULT 120,
            elapsed_seconds INTEGER NOT NULL DEFAULT 0,
            winner_corner TEXT NOT NULL DEFAULT 'Draw' CHECK (winner_corner IN ('Red', 'Blue', 'Draw')),
            win_reason TEXT NOT NULL DEFAULT 'Points',
            match_date TEXT NOT NULL DEFAULT (date('now')),
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS tournament_categories (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            age_group TEXT NOT NULL DEFAULT 'All Ages',
            min_age INTEGER NOT NULL DEFAULT 0,
            max_age INTEGER NOT NULL DEFAULT 100,
            gender TEXT NOT NULL DEFAULT 'All' CHECK (gender IN ('All', 'Male', 'Female', 'Other')),
            belt_group TEXT NOT NULL DEFAULT 'All Belts',
            status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Bracket Generated', 'Completed')),
            champion_student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS tournament_participants (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
            category_id INTEGER REFERENCES tournament_categories(id) ON DELETE SET NULL,
            student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
            seed_order INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Eliminated', 'Champion')),
            age_group TEXT NOT NULL DEFAULT '',
            gender TEXT NOT NULL DEFAULT '',
            belt_rank TEXT NOT NULL DEFAULT '',
            registered_at TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE (tournament_id, student_id)
        );

        CREATE TABLE IF NOT EXISTS tournament_rounds (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
            category_id INTEGER REFERENCES tournament_categories(id) ON DELETE SET NULL,
            round_number INTEGER NOT NULL,
            round_name TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'In Progress', 'Completed')),
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS tournament_matches (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
            category_id INTEGER REFERENCES tournament_categories(id) ON DELETE SET NULL,
            round_id INTEGER NOT NULL REFERENCES tournament_rounds(id) ON DELETE CASCADE,
            round_number INTEGER NOT NULL,
            match_order INTEGER NOT NULL DEFAULT 0,
            match_number INTEGER NOT NULL DEFAULT 0,
            scheduled_time TEXT NOT NULL DEFAULT '',
            weight_category TEXT NOT NULL DEFAULT '',
            age_category TEXT NOT NULL DEFAULT '',
            bracket_slot TEXT NOT NULL DEFAULT '',
            next_match_id INTEGER REFERENCES tournament_matches(id) ON DELETE SET NULL,
            next_corner TEXT NOT NULL DEFAULT '' CHECK (next_corner IN ('', 'Red', 'Blue')),
            red_student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
            blue_student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
            winner_student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
            loser_student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
            winner_corner TEXT NOT NULL DEFAULT 'None' CHECK (winner_corner IN ('None', 'Red', 'Blue')),
            win_reason TEXT NOT NULL DEFAULT '',
            is_bye INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'Scheduled' CHECK (status IN ('Scheduled', 'Live', 'Paused', 'Completed', 'Postponed', 'Bye')),
            started_at TEXT NOT NULL DEFAULT '',
            paused_at TEXT NOT NULL DEFAULT '',
            confirmed_at TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS tournament_match_scores (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            match_id INTEGER NOT NULL UNIQUE REFERENCES tournament_matches(id) ON DELETE CASCADE,
            red_score INTEGER NOT NULL DEFAULT 0,
            blue_score INTEGER NOT NULL DEFAULT 0,
            red_yuko INTEGER NOT NULL DEFAULT 0,
            red_wazaari INTEGER NOT NULL DEFAULT 0,
            red_ippon INTEGER NOT NULL DEFAULT 0,
            blue_yuko INTEGER NOT NULL DEFAULT 0,
            blue_wazaari INTEGER NOT NULL DEFAULT 0,
            blue_ippon INTEGER NOT NULL DEFAULT 0,
            red_penalties INTEGER NOT NULL DEFAULT 0,
            blue_penalties INTEGER NOT NULL DEFAULT 0,
            senshu TEXT NOT NULL DEFAULT 'None' CHECK (senshu IN ('None', 'Red', 'Blue')),
            duration_seconds INTEGER NOT NULL DEFAULT 120,
            elapsed_seconds INTEGER NOT NULL DEFAULT 0,
            timer_state TEXT NOT NULL DEFAULT 'Idle' CHECK (timer_state IN ('Idle', 'Running', 'Paused', 'Finished')),
            timer_started_at TEXT NOT NULL DEFAULT '',
            notes TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS tournament_match_results (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            match_id INTEGER NOT NULL REFERENCES tournament_matches(id) ON DELETE CASCADE,
            tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
            winner_student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
            loser_student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
            winner_corner TEXT NOT NULL CHECK (winner_corner IN ('Red', 'Blue')),
            red_score INTEGER NOT NULL DEFAULT 0,
            blue_score INTEGER NOT NULL DEFAULT 0,
            win_reason TEXT NOT NULL DEFAULT 'Points',
            is_correction INTEGER NOT NULL DEFAULT 0,
            correction_reason TEXT NOT NULL DEFAULT '',
            previous_summary TEXT NOT NULL DEFAULT '',
            confirmed_by_role TEXT NOT NULL DEFAULT '',
            confirmed_by_id INTEGER,
            confirmed_by_name TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS tournament_leaderboard (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
            tournament_type TEXT NOT NULL CHECK (tournament_type IN ('Weekly', 'Monthly', 'Overall')),
            tournaments_played INTEGER NOT NULL DEFAULT 0,
            championships_won INTEGER NOT NULL DEFAULT 0,
            matches_played INTEGER NOT NULL DEFAULT 0,
            matches_won INTEGER NOT NULL DEFAULT 0,
            matches_lost INTEGER NOT NULL DEFAULT 0,
            total_points_scored INTEGER NOT NULL DEFAULT 0,
            ranking_points INTEGER NOT NULL DEFAULT 0,
            current_rank INTEGER NOT NULL DEFAULT 0,
            last_win_date TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE (student_id, tournament_type)
        );

        CREATE TABLE IF NOT EXISTS tournament_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tournament_id INTEGER NOT NULL UNIQUE REFERENCES tournaments(id) ON DELETE CASCADE,
            tournament_name TEXT NOT NULL,
            tournament_type TEXT NOT NULL CHECK (tournament_type IN ('Weekly', 'Monthly')),
            scheduled_date TEXT NOT NULL,
            participant_count INTEGER NOT NULL DEFAULT 0,
            matches_completed INTEGER NOT NULL DEFAULT 0,
            champion_student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
            champion_name TEXT NOT NULL DEFAULT '',
            runner_up_student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
            runner_up_name TEXT NOT NULL DEFAULT '',
            is_published INTEGER NOT NULL DEFAULT 1,
            completed_at TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        """
    )

    _ensure_extra_columns_sqlite(conn)
    _ensure_audit_columns_sqlite(conn)
    _seed_system_defaults(conn)
    conn.commit()


def init_db() -> None:
    conn = get_connection()
    try:
        if is_postgres_mode():
            _init_postgres(conn)
        else:
            _init_sqlite(conn)
    finally:
        conn.close()
