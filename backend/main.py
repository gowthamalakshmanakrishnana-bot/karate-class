import sqlite3
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from .auth import (
    create_access_token,
    hash_secret,
    require_any_admin,
    require_master_admin,
    verify_secret,
)
from .database import DB_INTEGRITY_ERRORS, get_connection, init_db
from .excel_export import build_excel_report
from .models import (
    AcademySettingsUpdate,
    AdminAccountCreate,
    AdminAccountUpdate,
    AttendanceBulkMark,
    BatchCreate,
    BatchUpdate,
    ClassRuleCreate,
    ClassRuleUpdate,
    FeePaymentCreate,
    ForgotPasswordRequest,
    KataScoreCreate,
    KataScoreUpdate,
    KumiteMatchCreate,
    KumiteMatchUpdate,
    LoginRequest,
    MasterProfileUpdate,
    MasterSetupRequest,
    ScorecardConfigUpdate,
    StudentCreate,
    StudentFeeSet,
    StudentUpdate,
    TimetableCreate,
    TimetableUpdate,
)

WEEKDAYS = [
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
]

init_db()

app = FastAPI(title="Karate Academy Management System", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def dict_row(row: Optional[sqlite3.Row]) -> Optional[Dict[str, Any]]:
    return dict(row) if row is not None else None


def dict_rows(rows: List[sqlite3.Row]) -> List[Dict[str, Any]]:
    return [dict(r) for r in rows]


def get_settings_map(conn: sqlite3.Connection) -> Dict[str, str]:
    rows = conn.execute(
        "SELECT key, value FROM academy_settings WHERE key != 'jwt_secret'"
    ).fetchall()
    return {r["key"]: r["value"] for r in rows}


def actor_label(actor: Dict[str, Any]) -> str:
    return f"{actor['full_name']} (@{actor['username']})"


def generate_next_student_code(conn: sqlite3.Connection) -> str:
    rows = conn.execute("SELECT student_code FROM students").fetchall()
    max_num = 0
    for r in rows:
        code = r["student_code"]
        if code.startswith("KRT-"):
            part = code[4:]
            if part.isdigit():
                max_num = max(max_num, int(part))
    return f"KRT-{max_num + 1:03d}"


def generate_receipt_no(conn: sqlite3.Connection, billing_month: str) -> str:
    prefix = f"REC-{billing_month.replace('-', '')}-"
    rows = conn.execute(
        "SELECT receipt_no FROM fee_payments WHERE receipt_no LIKE ?",
        (f"{prefix}%",),
    ).fetchall()
    max_seq = 0
    for r in rows:
        tail = r["receipt_no"].replace(prefix, "")
        if tail.isdigit():
            max_seq = max(max_seq, int(tail))
    return f"{prefix}{max_seq + 1:04d}"


def get_effective_fee(
    conn: sqlite3.Connection, student_id: int, default_fee: float, billing_month: str
) -> float:
    override = conn.execute(
        """
        SELECT fee_amount FROM student_monthly_fees
        WHERE student_id = ? AND billing_month = ?
        """,
        (student_id, billing_month),
    ).fetchone()
    if override is not None:
        return float(override["fee_amount"])
    return float(default_fee)


def compute_monthly_fees_data(
    conn: sqlite3.Connection,
    month: str,
    batch_id: Optional[int] = None,
    status_filter: Optional[str] = None,
    search: Optional[str] = None,
) -> Dict[str, Any]:
    query = """
        SELECT s.id, s.student_code, s.name, s.phone, s.belt_rank, s.monthly_fee,
               s.status AS student_status, s.batch_id,
               COALESCE(b.name, 'Unassigned') AS batch_name
        FROM students s
        LEFT JOIN batches b ON s.batch_id = b.id
        WHERE s.status = 'Active'
    """
    params: List[Any] = []
    if batch_id is not None:
        query += " AND s.batch_id = ?"
        params.append(batch_id)
    if search:
        like = f"%{search.strip()}%"
        query += " AND (s.name LIKE ? OR s.student_code LIKE ? OR s.phone LIKE ?)"
        params.extend([like, like, like])
    query += " ORDER BY s.student_code ASC"

    students = dict_rows(conn.execute(query, params).fetchall())
    overrides = {
        r["student_id"]: float(r["fee_amount"])
        for r in conn.execute(
            "SELECT student_id, fee_amount FROM student_monthly_fees WHERE billing_month = ?",
            (month,),
        ).fetchall()
    }

    payments_rows = dict_rows(
        conn.execute(
            """
            SELECT id, student_id, receipt_no, amount_paid, payment_date, payment_method
            FROM fee_payments
            WHERE billing_month = ?
            ORDER BY payment_date DESC, id DESC
            """,
            (month,),
        ).fetchall()
    )

    payments_by_student: Dict[int, List[Dict[str, Any]]] = {}
    for p in payments_rows:
        payments_by_student.setdefault(p["student_id"], []).append(p)

    items: List[Dict[str, Any]] = []
    total_expected = 0.0
    total_collected = 0.0
    total_pending = 0.0
    paid_count = 0
    pending_count = 0

    for s in students:
        sid = s["id"]
        eff_fee = overrides.get(sid, float(s["monthly_fee"]))
        stu_payments = payments_by_student.get(sid, [])
        paid_amt = sum(float(p["amount_paid"]) for p in stu_payments)
        balance = max(0.0, round(eff_fee - paid_amt, 2))
        fee_status = "Paid" if paid_amt >= eff_fee else "Pending"

        total_expected += eff_fee
        total_collected += paid_amt
        total_pending += balance
        if fee_status == "Paid":
            paid_count += 1
        else:
            pending_count += 1

        if status_filter and status_filter != "All" and fee_status != status_filter:
            continue

        latest = stu_payments[0] if stu_payments else None
        items.append(
            {
                "student_id": sid,
                "student_code": s["student_code"],
                "name": s["name"],
                "phone": s["phone"],
                "belt_rank": s["belt_rank"],
                "batch_id": s["batch_id"],
                "batch_name": s["batch_name"],
                "billing_month": month,
                "monthly_fee": round(eff_fee, 2),
                "amount_paid": round(paid_amt, 2),
                "balance": balance,
                "status": fee_status,
                "payment_count": len(stu_payments),
                "latest_payment_id": latest["id"] if latest else None,
                "latest_receipt_no": latest["receipt_no"] if latest else None,
                "latest_payment_date": latest["payment_date"] if latest else None,
                "latest_payment_method": latest["payment_method"] if latest else None,
            }
        )

    return {
        "month": month,
        "summary": {
            "total_expected": round(total_expected, 2),
            "total_collected": round(total_collected, 2),
            "total_pending": round(total_pending, 2),
            "paid_count": paid_count,
            "pending_count": pending_count,
            "total_students": len(students),
        },
        "records": items,
    }


@app.get("/api/health")
def health() -> Dict[str, str]:
    return {"status": "ok"}


@app.get("/api/public/home")
def public_home_data() -> Dict[str, Any]:
    """Read-only public showcase data for the academy homepage (zero student/fee/auth data)."""
    conn = get_connection()
    try:
        settings = get_settings_map(conn)
        batches = dict_rows(
            conn.execute(
                "SELECT id, name, description FROM batches ORDER BY id ASC"
            ).fetchall()
        )
        schedules = dict_rows(
            conn.execute(
                """
                SELECT t.id, t.weekday, t.start_time, t.end_time,
                       COALESCE(b.name, 'Open Batch') AS batch_name,
                       t.instructor, t.session_focus, t.room
                FROM timetable t
                LEFT JOIN batches b ON t.batch_id = b.id
                """
            ).fetchall()
        )
        order_map = {d: i for i, d in enumerate(WEEKDAYS)}
        schedules.sort(key=lambda r: (order_map.get(r["weekday"], 99), r["start_time"]))

        rules = dict_rows(
            conn.execute(
                """
                SELECT id, rule_number, title, description, category
                FROM class_rules
                WHERE is_active = 1
                ORDER BY rule_number ASC, id ASC
                """
            ).fetchall()
        )
        return {
            "academy": {
                "academy_name": settings.get("academy_name", "Karate Academy"),
                "academy_subtitle": settings.get("academy_subtitle", ""),
                "academy_phone": settings.get("academy_phone", ""),
                "academy_address": settings.get("academy_address", ""),
            },
            "batches": batches,
            "timetable": schedules,
            "rules": rules,
        }
    finally:
        conn.close()


# ---------------- AUTHENTICATION & ADMIN ACCOUNTS ----------------
@app.get("/api/auth/status")
def auth_status() -> Dict[str, Any]:
    conn = get_connection()
    try:
        master = conn.execute("SELECT id FROM master_admin LIMIT 1").fetchone()
        settings = get_settings_map(conn)
        return {
            "master_configured": master is not None,
            "academy_name": settings.get("academy_name", "Karate Academy"),
        }
    finally:
        conn.close()


@app.post("/api/auth/master-setup", status_code=201)
def setup_master_admin(payload: MasterSetupRequest) -> Dict[str, Any]:
    conn = get_connection()
    try:
        existing = conn.execute("SELECT id FROM master_admin LIMIT 1").fetchone()
        if existing is not None:
            raise HTTPException(
                status_code=403,
                detail="Master Admin already exists. Only one Master Admin account is permitted.",
            )
        username = payload.username.strip()
        full_name = payload.full_name.strip() or "Master Admin"
        pwd_hash = hash_secret(payload.password)
        rec_hash = hash_secret(payload.recovery_key.strip())
        conn.execute(
            """
            INSERT INTO master_admin (id, username, full_name, password_hash, recovery_key_hash, last_login_at)
            VALUES (1, ?, ?, ?, ?, datetime('now'))
            """,
            (username, full_name, pwd_hash, rec_hash),
        )
        conn.execute(
            """
            INSERT INTO account_creation_history (
                target_role, target_account_id, target_username, action,
                actor_role, actor_id, actor_name
            ) VALUES ('master_admin', 1, ?, 'CREATED', 'master_admin', 1, ?)
            """,
            (username, f"{full_name} (@{username})"),
        )
        conn.commit()
        token = create_access_token(conn, 1, "master_admin", username, full_name, 1)
        return {
            "token": token,
            "user": {
                "id": 1,
                "role": "master_admin",
                "username": username,
                "full_name": full_name,
            },
        }
    finally:
        conn.close()


@app.post("/api/auth/master-login")
def master_login(payload: LoginRequest) -> Dict[str, Any]:
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT * FROM master_admin WHERE username = ?",
            (payload.username.strip(),),
        ).fetchone()
        if not row or not verify_secret(payload.password, row["password_hash"]):
            raise HTTPException(
                status_code=401, detail="Invalid Master Admin username or password."
            )
        conn.execute(
            "UPDATE master_admin SET last_login_at = datetime('now') WHERE id = ?",
            (row["id"],),
        )
        conn.commit()
        token = create_access_token(
            conn,
            int(row["id"]),
            "master_admin",
            row["username"],
            row["full_name"],
            int(row["token_version"]),
        )
        return {
            "token": token,
            "user": {
                "id": int(row["id"]),
                "role": "master_admin",
                "username": row["username"],
                "full_name": row["full_name"],
            },
        }
    finally:
        conn.close()


@app.post("/api/auth/admin-login")
def admin_login(payload: LoginRequest) -> Dict[str, Any]:
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT * FROM admin_accounts WHERE username = ?",
            (payload.username.strip(),),
        ).fetchone()
        if not row or not verify_secret(payload.password, row["password_hash"]):
            raise HTTPException(
                status_code=401, detail="Invalid Admin username or password."
            )
        if not row["is_active"]:
            raise HTTPException(
                status_code=403,
                detail="Your Admin account is disabled. Please contact the Master Admin.",
            )
        conn.execute(
            "UPDATE admin_accounts SET last_login_at = datetime('now') WHERE id = ?",
            (row["id"],),
        )
        conn.commit()
        token = create_access_token(
            conn,
            int(row["id"]),
            "admin",
            row["username"],
            row["full_name"],
            int(row["token_version"]),
        )
        return {
            "token": token,
            "user": {
                "id": int(row["id"]),
                "role": "admin",
                "username": row["username"],
                "full_name": row["full_name"],
            },
        }
    finally:
        conn.close()


@app.post("/api/auth/master-forgot-password")
def master_forgot_password(payload: ForgotPasswordRequest) -> Dict[str, str]:
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT * FROM master_admin WHERE username = ?",
            (payload.username.strip(),),
        ).fetchone()
        if not row or not verify_secret(payload.recovery_key.strip(), row["recovery_key_hash"]):
            conn.execute(
                """
                INSERT INTO password_recovery_records (account_role, account_id, username, recovery_status, notes)
                VALUES ('master_admin', ?, ?, 'FAILED', 'Invalid recovery key or username')
                """,
                (row["id"] if row else None, payload.username.strip()),
            )
            conn.commit()
            raise HTTPException(
                status_code=400, detail="Invalid Master Admin username or recovery key."
            )
        new_hash = hash_secret(payload.new_password)
        conn.execute(
            """
            UPDATE master_admin
            SET password_hash = ?, token_version = token_version + 1, updated_at = datetime('now')
            WHERE id = ?
            """,
            (new_hash, row["id"]),
        )
        conn.execute(
            """
            INSERT INTO password_recovery_records (account_role, account_id, username, recovery_status, notes)
            VALUES ('master_admin', ?, ?, 'SUCCESS', 'Password reset via recovery key')
            """,
            (row["id"], row["username"]),
        )
        conn.commit()
        return {"message": "Master Admin password has been reset. You may now log in."}
    finally:
        conn.close()


@app.post("/api/auth/admin-forgot-password")
def admin_forgot_password(payload: ForgotPasswordRequest) -> Dict[str, str]:
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT * FROM admin_accounts WHERE username = ?",
            (payload.username.strip(),),
        ).fetchone()
        if not row:
            conn.execute(
                """
                INSERT INTO password_recovery_records (account_role, account_id, username, recovery_status, notes)
                VALUES ('admin', NULL, ?, 'FAILED', 'Admin username not found')
                """,
                (payload.username.strip(),),
            )
            conn.commit()
            raise HTTPException(status_code=400, detail="Invalid Admin username or recovery key.")
        if not row["recovery_key_hash"]:
            raise HTTPException(
                status_code=400,
                detail="No recovery key is set on this Admin account. Please contact Master Admin to reset your password.",
            )
        if not verify_secret(payload.recovery_key.strip(), row["recovery_key_hash"]):
            conn.execute(
                """
                INSERT INTO password_recovery_records (account_role, account_id, username, recovery_status, notes)
                VALUES ('admin', ?, ?, 'FAILED', 'Invalid recovery key')
                """,
                (row["id"], row["username"]),
            )
            conn.commit()
            raise HTTPException(status_code=400, detail="Invalid Admin username or recovery key.")
        new_hash = hash_secret(payload.new_password)
        conn.execute(
            """
            UPDATE admin_accounts
            SET password_hash = ?, token_version = token_version + 1, updated_at = datetime('now')
            WHERE id = ?
            """,
            (new_hash, row["id"]),
        )
        conn.execute(
            """
            INSERT INTO password_recovery_records (account_role, account_id, username, recovery_status, notes)
            VALUES ('admin', ?, ?, 'SUCCESS', 'Password reset via recovery key')
            """,
            (row["id"], row["username"]),
        )
        conn.commit()
        return {"message": "Admin password has been reset. You may now log in."}
    finally:
        conn.close()


@app.get("/api/auth/me")
def get_me(actor: Dict[str, Any] = Depends(require_any_admin)) -> Dict[str, Any]:
    conn = get_connection()
    try:
        settings = get_settings_map(conn)
        return {
            "user": actor,
            "academy": {
                "academy_name": settings.get("academy_name", "Karate Academy"),
                "academy_subtitle": settings.get("academy_subtitle", ""),
                "academy_phone": settings.get("academy_phone", ""),
                "academy_address": settings.get("academy_address", ""),
                "currency_symbol": settings.get("currency_symbol", "₹"),
            },
            "scorecard_config": get_scorecard_config_dict(conn),
        }
    finally:
        conn.close()


@app.put("/api/auth/master-profile")
def update_master_profile(
    payload: MasterProfileUpdate,
    actor: Dict[str, Any] = Depends(require_master_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT * FROM master_admin WHERE id = ?", (actor["id"],)
        ).fetchone()
        if not row or not verify_secret(payload.current_password, row["password_hash"]):
            raise HTTPException(status_code=400, detail="Current password is incorrect.")

        new_username = payload.username.strip()
        conflict = conn.execute(
            "SELECT id FROM admin_accounts WHERE username = ?", (new_username,)
        ).fetchone()
        if conflict:
            raise HTTPException(
                status_code=400, detail="Username is already used by an Admin account."
            )

        pwd_hash = (
            hash_secret(payload.new_password)
            if payload.new_password
            else row["password_hash"]
        )
        rec_hash = (
            hash_secret(payload.new_recovery_key.strip())
            if payload.new_recovery_key
            else row["recovery_key_hash"]
        )
        new_tv = int(row["token_version"]) + (1 if payload.new_password else 0)
        new_full = payload.full_name.strip()

        conn.execute(
            """
            UPDATE master_admin
            SET username = ?, full_name = ?, password_hash = ?, recovery_key_hash = ?,
                token_version = ?, updated_at = datetime('now')
            WHERE id = ?
            """,
            (new_username, new_full, pwd_hash, rec_hash, new_tv, row["id"]),
        )
        conn.commit()
        token = create_access_token(
            conn, int(row["id"]), "master_admin", new_username, new_full, new_tv
        )
        return {
            "token": token,
            "user": {
                "id": int(row["id"]),
                "role": "master_admin",
                "username": new_username,
                "full_name": new_full,
            },
        }
    finally:
        conn.close()


@app.get("/api/admin-accounts")
def list_admin_accounts(
    actor: Dict[str, Any] = Depends(require_master_admin),
) -> List[Dict[str, Any]]:
    conn = get_connection()
    try:
        rows = dict_rows(
            conn.execute(
                """
                SELECT id, username, full_name, is_active, last_login_at, created_at, updated_at,
                       CASE WHEN recovery_key_hash != '' THEN 1 ELSE 0 END AS has_recovery_key
                FROM admin_accounts
                ORDER BY id DESC
                """
            ).fetchall()
        )
        for r in rows:
            aid = r["id"]
            r["records_created"] = (
                conn.execute(
                    "SELECT COUNT(*) FROM students WHERE created_by_role = 'admin' AND created_by_id = ?",
                    (aid,),
                ).fetchone()[0]
                + conn.execute(
                    "SELECT COUNT(*) FROM fee_payments WHERE created_by_role = 'admin' AND created_by_id = ?",
                    (aid,),
                ).fetchone()[0]
                + conn.execute(
                    "SELECT COUNT(*) FROM kata_scores WHERE created_by_role = 'admin' AND created_by_id = ?",
                    (aid,),
                ).fetchone()[0]
                + conn.execute(
                    "SELECT COUNT(*) FROM kumite_matches WHERE created_by_role = 'admin' AND created_by_id = ?",
                    (aid,),
                ).fetchone()[0]
            )
        return rows
    finally:
        conn.close()


@app.post("/api/admin-accounts", status_code=201)
def create_admin_account(
    payload: AdminAccountCreate,
    actor: Dict[str, Any] = Depends(require_master_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        uname = payload.username.strip()
        m_conflict = conn.execute(
            "SELECT id FROM master_admin WHERE username = ?", (uname,)
        ).fetchone()
        if m_conflict:
            raise HTTPException(
                status_code=400, detail="Username is reserved by Master Admin."
            )

        pwd_hash = hash_secret(payload.password)
        rec_hash = (
            hash_secret(payload.recovery_key.strip())
            if payload.recovery_key and payload.recovery_key.strip()
            else ""
        )
        cur = conn.execute(
            """
            INSERT INTO admin_accounts (
                username, full_name, password_hash, recovery_key_hash,
                is_active, created_by_master_id
            ) VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                uname,
                payload.full_name.strip(),
                pwd_hash,
                rec_hash,
                1 if payload.is_active else 0,
                actor["id"],
            ),
        )
        conn.execute(
            """
            INSERT INTO account_creation_history (
                target_role, target_account_id, target_username, action,
                actor_role, actor_id, actor_name
            ) VALUES ('admin', ?, ?, 'CREATED', ?, ?, ?)
            """,
            (cur.lastrowid, uname, actor["role"], actor["id"], actor_label(actor)),
        )
        conn.commit()
        row = conn.execute(
            """
            SELECT id, username, full_name, is_active, last_login_at, created_at, updated_at,
                   CASE WHEN recovery_key_hash != '' THEN 1 ELSE 0 END AS has_recovery_key
            FROM admin_accounts WHERE id = ?
            """,
            (cur.lastrowid,),
        ).fetchone()
        res = dict(row)
        res["records_created"] = 0
        return res
    except DB_INTEGRITY_ERRORS:
        raise HTTPException(status_code=400, detail="Admin username already exists.")
    finally:
        conn.close()


@app.put("/api/admin-accounts/{admin_id}")
def update_admin_account(
    admin_id: int,
    payload: AdminAccountUpdate,
    actor: Dict[str, Any] = Depends(require_master_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        existing = conn.execute(
            "SELECT * FROM admin_accounts WHERE id = ?", (admin_id,)
        ).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Admin account not found.")

        uname = payload.username.strip()
        m_conflict = conn.execute(
            "SELECT id FROM master_admin WHERE username = ?", (uname,)
        ).fetchone()
        if m_conflict:
            raise HTTPException(
                status_code=400, detail="Username is reserved by Master Admin."
            )

        pwd_hash = existing["password_hash"]
        bump_tv = 0
        if payload.password and payload.password.strip():
            if len(payload.password.strip()) < 6:
                raise HTTPException(
                    status_code=400, detail="Password must be at least 6 characters."
                )
            pwd_hash = hash_secret(payload.password.strip())
            bump_tv = 1
        if not payload.is_active:
            bump_tv = 1

        rec_hash = existing["recovery_key_hash"]
        if payload.recovery_key is not None and payload.recovery_key.strip() != "":
            rec_hash = hash_secret(payload.recovery_key.strip())

        conn.execute(
            """
            UPDATE admin_accounts SET
                username = ?, full_name = ?, password_hash = ?, recovery_key_hash = ?,
                is_active = ?, token_version = token_version + ?, updated_at = datetime('now')
            WHERE id = ?
            """,
            (
                uname,
                payload.full_name.strip(),
                pwd_hash,
                rec_hash,
                1 if payload.is_active else 0,
                bump_tv,
                admin_id,
            ),
        )
        conn.execute(
            """
            INSERT INTO account_creation_history (
                target_role, target_account_id, target_username, action,
                actor_role, actor_id, actor_name
            ) VALUES ('admin', ?, ?, 'UPDATED', ?, ?, ?)
            """,
            (admin_id, uname, actor["role"], actor["id"], actor_label(actor)),
        )
        conn.commit()
        row = conn.execute(
            """
            SELECT id, username, full_name, is_active, last_login_at, created_at, updated_at,
                   CASE WHEN recovery_key_hash != '' THEN 1 ELSE 0 END AS has_recovery_key
            FROM admin_accounts WHERE id = ?
            """,
            (admin_id,),
        ).fetchone()
        return dict(row)
    except DB_INTEGRITY_ERRORS:
        raise HTTPException(status_code=400, detail="Admin username already exists.")
    finally:
        conn.close()


@app.delete("/api/admin-accounts/{admin_id}")
def delete_admin_account(
    admin_id: int,
    actor: Dict[str, Any] = Depends(require_master_admin),
) -> Dict[str, str]:
    conn = get_connection()
    try:
        cur = conn.execute("DELETE FROM admin_accounts WHERE id = ?", (admin_id,))
        conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Admin account not found.")
        return {"message": "Admin account deleted"}
    finally:
        conn.close()


@app.get("/api/settings")
def get_settings(
    actor: Dict[str, Any] = Depends(require_master_admin),
) -> Dict[str, str]:
    conn = get_connection()
    try:
        return get_settings_map(conn)
    finally:
        conn.close()


@app.put("/api/settings")
def update_settings(
    payload: AcademySettingsUpdate,
    actor: Dict[str, Any] = Depends(require_master_admin),
) -> Dict[str, str]:
    conn = get_connection()
    try:
        pairs = [
            ("academy_name", payload.academy_name.strip()),
            ("academy_subtitle", payload.academy_subtitle.strip()),
            ("academy_phone", payload.academy_phone.strip()),
            ("academy_address", payload.academy_address.strip()),
            ("currency_symbol", payload.currency_symbol.strip()),
        ]
        conn.executemany(
            """
            INSERT INTO academy_settings (key, value) VALUES (?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value
            """,
            pairs,
        )
        conn.commit()
        return get_settings_map(conn)
    finally:
        conn.close()


@app.get("/api/dashboard")
def get_dashboard(
    created_by_admin_id: Optional[int] = Query(None),
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        today = date.today()
        today_str = today.isoformat()
        cur_month = today.strftime("%Y-%m")
        today_weekday = today.strftime("%A")

        total_students = conn.execute("SELECT COUNT(*) FROM students").fetchone()[0]
        active_students = conn.execute(
            "SELECT COUNT(*) FROM students WHERE status = 'Active'"
        ).fetchone()[0]

        today_att = conn.execute(
            """
            SELECT
                SUM(CASE WHEN status = 'Present' THEN 1 ELSE 0 END) AS present_count,
                SUM(CASE WHEN status = 'Absent' THEN 1 ELSE 0 END) AS absent_count
            FROM attendance
            WHERE date = ?
            """,
            (today_str,),
        ).fetchone()
        today_present = int(today_att["present_count"] or 0)
        today_absent = int(today_att["absent_count"] or 0)
        today_unmarked = max(0, active_students - (today_present + today_absent))

        fees_data = compute_monthly_fees_data(conn, cur_month)
        all_time_collected = conn.execute(
            "SELECT COALESCE(SUM(amount_paid), 0) FROM fee_payments"
        ).fetchone()[0]

        today_classes = dict_rows(
            conn.execute(
                """
                SELECT t.*, COALESCE(b.name, 'Open Batch') AS batch_name
                FROM timetable t
                LEFT JOIN batches b ON t.batch_id = b.id
                WHERE t.weekday = ?
                ORDER BY t.start_time ASC
                """,
                (today_weekday,),
            ).fetchall()
        )

        rules = dict_rows(
            conn.execute(
                """
                SELECT * FROM class_rules
                WHERE is_active = 1
                ORDER BY rule_number ASC, id ASC
                """
            ).fetchall()
        )

        # Last 10 days attendance trend
        trend = []
        for offset in range(9, -1, -1):
            d = today - timedelta(days=offset)
            d_str = d.isoformat()
            row = conn.execute(
                """
                SELECT
                    SUM(CASE WHEN status = 'Present' THEN 1 ELSE 0 END) AS present,
                    SUM(CASE WHEN status = 'Absent' THEN 1 ELSE 0 END) AS absent
                FROM attendance WHERE date = ?
                """,
                (d_str,),
            ).fetchone()
            trend.append(
                {
                    "date": d_str,
                    "label": d.strftime("%d %b"),
                    "present": int(row["present"] or 0),
                    "absent": int(row["absent"] or 0),
                }
            )

        # Last 6 months fee chart
        fee_chart = []
        first_of_cur = today.replace(day=1)
        months_list = []
        m_cursor = first_of_cur
        for _ in range(6):
            months_list.append(m_cursor)
            m_cursor = (m_cursor - timedelta(days=1)).replace(day=1)
        months_list.reverse()

        for m_dt in months_list:
            m_str = m_dt.strftime("%Y-%m")
            m_summary = compute_monthly_fees_data(conn, m_str)["summary"]
            fee_chart.append(
                {
                    "month": m_str,
                    "label": m_dt.strftime("%b %y"),
                    "collected": m_summary["total_collected"],
                    "pending": m_summary["total_pending"],
                }
            )

        recent_payments = dict_rows(
            conn.execute(
                """
                SELECT fp.*, s.name AS student_name, s.student_code,
                       COALESCE(b.name, 'Unassigned') AS batch_name
                FROM fee_payments fp
                JOIN students s ON fp.student_id = s.id
                LEFT JOIN batches b ON s.batch_id = b.id
                ORDER BY fp.payment_date DESC, fp.id DESC
                LIMIT 5
                """
            ).fetchall()
        )

        all_settings = get_settings_map(conn)
        safe_settings = {
            "academy_name": all_settings.get("academy_name", "Karate Academy"),
            "academy_subtitle": all_settings.get("academy_subtitle", ""),
            "academy_phone": all_settings.get("academy_phone", ""),
            "academy_address": all_settings.get("academy_address", ""),
            "currency_symbol": all_settings.get("currency_symbol", "₹"),
        }

        payload: Dict[str, Any] = {
            "role": actor["role"],
            "stats": {
                "total_students": total_students,
                "active_students": active_students,
                "today_present": today_present,
                "today_absent": today_absent,
                "today_unmarked": today_unmarked,
                "total_fees_collected": round(float(all_time_collected or 0), 2),
                "month_fees_collected": fees_data["summary"]["total_collected"],
                "pending_fees": fees_data["summary"]["total_pending"],
                "pending_students_count": fees_data["summary"]["pending_count"],
                "today_classes_count": len(today_classes),
                "today_date": today_str,
                "today_weekday": today_weekday,
                "current_month": cur_month,
            },
            "today_classes": today_classes,
            "rules": rules,
            "attendance_trend": trend,
            "fee_chart": fee_chart,
            "recent_payments": recent_payments,
            "settings": all_settings if actor["role"] == "master_admin" else safe_settings,
        }

        if actor["role"] == "master_admin":
            total_admins = conn.execute("SELECT COUNT(*) FROM admin_accounts").fetchone()[0]
            active_admins = conn.execute(
                "SELECT COUNT(*) FROM admin_accounts WHERE is_active = 1"
            ).fetchone()[0]
            admin_activity = dict_rows(
                conn.execute(
                    """
                    SELECT 'Student' AS module, name AS item, created_by_name AS admin_name, created_at
                    FROM students WHERE created_by_role = 'admin'
                    UNION ALL
                    SELECT 'Fee Payment' AS module, receipt_no AS item, created_by_name AS admin_name, created_at
                    FROM fee_payments WHERE created_by_role = 'admin'
                    UNION ALL
                    SELECT 'Kata Score' AS module, competition_name AS item, created_by_name AS admin_name, created_at
                    FROM kata_scores WHERE created_by_role = 'admin'
                    UNION ALL
                    SELECT 'Kumite Match' AS module, competition_name AS item, created_by_name AS admin_name, created_at
                    FROM kumite_matches WHERE created_by_role = 'admin'
                    ORDER BY created_at DESC
                    LIMIT 8
                    """
                ).fetchall()
            )
            payload["master_overview"] = {
                "total_admins": total_admins,
                "active_admins": active_admins,
                "admin_activity": admin_activity,
            }

        return payload
    finally:
        conn.close()


# ---------------- BATCHES ----------------
@app.get("/api/batches")
def list_batches(
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> List[Dict[str, Any]]:
    conn = get_connection()
    try:
        rows = conn.execute(
            """
            SELECT b.*,
                   (SELECT COUNT(*) FROM students s WHERE s.batch_id = b.id AND s.status = 'Active') AS student_count
            FROM batches b
            ORDER BY b.id ASC
            """
        ).fetchall()
        return dict_rows(rows)
    finally:
        conn.close()


@app.post("/api/batches", status_code=201)
def create_batch(
    payload: BatchCreate,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        lbl = actor_label(actor)
        cur = conn.execute(
            """
            INSERT INTO batches (
                name, description, default_fee,
                created_by_role, created_by_id, created_by_name,
                updated_by_role, updated_by_id, updated_by_name
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                payload.name.strip(),
                payload.description.strip(),
                payload.default_fee,
                actor["role"],
                actor["id"],
                lbl,
                actor["role"],
                actor["id"],
                lbl,
            ),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM batches WHERE id = ?", (cur.lastrowid,)).fetchone()
        return dict(row)
    except DB_INTEGRITY_ERRORS:
        raise HTTPException(status_code=400, detail="A batch with that name already exists.")
    finally:
        conn.close()


@app.put("/api/batches/{batch_id}")
def update_batch(
    batch_id: int,
    payload: BatchUpdate,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        existing = conn.execute("SELECT id FROM batches WHERE id = ?", (batch_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Batch not found.")
        conn.execute(
            """
            UPDATE batches
            SET name = ?, description = ?, default_fee = ?,
                updated_by_role = ?, updated_by_id = ?, updated_by_name = ?
            WHERE id = ?
            """,
            (
                payload.name.strip(),
                payload.description.strip(),
                payload.default_fee,
                actor["role"],
                actor["id"],
                actor_label(actor),
                batch_id,
            ),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM batches WHERE id = ?", (batch_id,)).fetchone()
        return dict(row)
    except DB_INTEGRITY_ERRORS:
        raise HTTPException(status_code=400, detail="A batch with that name already exists.")
    finally:
        conn.close()


@app.delete("/api/batches/{batch_id}")
def delete_batch(
    batch_id: int,
    actor: Dict[str, Any] = Depends(require_master_admin),
) -> Dict[str, str]:
    conn = get_connection()
    try:
        cur = conn.execute("DELETE FROM batches WHERE id = ?", (batch_id,))
        conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Batch not found.")
        return {"message": "Batch deleted"}
    finally:
        conn.close()


# ---------------- STUDENTS ----------------
@app.get("/api/students/next-code")
def next_student_code(
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, str]:
    conn = get_connection()
    try:
        return {"student_code": generate_next_student_code(conn)}
    finally:
        conn.close()


@app.get("/api/students")
def list_students(
    search: Optional[str] = Query(None),
    batch_id: Optional[int] = Query(None),
    gender: Optional[str] = Query(None),
    status: Optional[str] = Query(None),
    created_by_admin_id: Optional[int] = Query(None),
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> List[Dict[str, Any]]:
    conn = get_connection()
    try:
        query = """
            SELECT s.*, COALESCE(b.name, 'Unassigned') AS batch_name
            FROM students s
            LEFT JOIN batches b ON s.batch_id = b.id
            WHERE 1=1
        """
        params: List[Any] = []
        if search:
            like = f"%{search.strip()}%"
            query += " AND (s.name LIKE ? OR s.student_code LIKE ? OR s.phone LIKE ? OR s.address LIKE ?)"
            params.extend([like, like, like, like])
        if batch_id is not None:
            query += " AND s.batch_id = ?"
            params.append(batch_id)
        if gender and gender != "All":
            query += " AND s.gender = ?"
            params.append(gender)
        if status and status != "All":
            query += " AND s.status = ?"
            params.append(status)
        if created_by_admin_id is not None and actor["role"] == "master_admin":
            query += " AND s.created_by_role = 'admin' AND s.created_by_id = ?"
            params.append(created_by_admin_id)

        query += " ORDER BY s.id DESC"
        return dict_rows(conn.execute(query, params).fetchall())
    finally:
        conn.close()


@app.get("/api/students/{student_id}")
def get_student_detail(
    student_id: int,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        student = conn.execute(
            """
            SELECT s.*, COALESCE(b.name, 'Unassigned') AS batch_name
            FROM students s
            LEFT JOIN batches b ON s.batch_id = b.id
            WHERE s.id = ?
            """,
            (student_id,),
        ).fetchone()
        if not student:
            raise HTTPException(status_code=404, detail="Student not found.")

        att_stats = conn.execute(
            """
            SELECT
                COUNT(*) AS total_days,
                SUM(CASE WHEN status = 'Present' THEN 1 ELSE 0 END) AS present_days,
                SUM(CASE WHEN status = 'Absent' THEN 1 ELSE 0 END) AS absent_days
            FROM attendance
            WHERE student_id = ?
            """,
            (student_id,),
        ).fetchone()
        total_days = int(att_stats["total_days"] or 0)
        present_days = int(att_stats["present_days"] or 0)
        absent_days = int(att_stats["absent_days"] or 0)
        att_pct = round((present_days / total_days) * 100, 1) if total_days > 0 else 0.0

        recent_attendance = dict_rows(
            conn.execute(
                """
                SELECT date, status, remarks FROM attendance
                WHERE student_id = ?
                ORDER BY date DESC
                LIMIT 15
                """,
                (student_id,),
            ).fetchall()
        )

        payments = dict_rows(
            conn.execute(
                """
                SELECT * FROM fee_payments
                WHERE student_id = ?
                ORDER BY payment_date DESC, id DESC
                """,
                (student_id,),
            ).fetchall()
        )

        return {
            "student": dict(student),
            "attendance_summary": {
                "total_days": total_days,
                "present_days": present_days,
                "absent_days": absent_days,
                "percentage": att_pct,
            },
            "recent_attendance": recent_attendance,
            "payments": payments,
        }
    finally:
        conn.close()


@app.post("/api/students", status_code=201)
def create_student(
    payload: StudentCreate,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        code = (
            payload.student_code.strip()
            if payload.student_code and payload.student_code.strip()
            else generate_next_student_code(conn)
        )
        lbl = actor_label(actor)
        cur = conn.execute(
            """
            INSERT INTO students (
                student_code, name, date_of_birth, age, gender, phone, parent_guardian_contact,
                address, joining_date, batch_id, belt_rank, monthly_fee, status, photo_url, notes,
                created_by_role, created_by_id, created_by_name,
                updated_by_role, updated_by_id, updated_by_name
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                code,
                payload.name.strip(),
                payload.date_of_birth.strip(),
                payload.age,
                payload.gender,
                payload.phone.strip(),
                payload.parent_guardian_contact.strip(),
                payload.address.strip(),
                payload.joining_date,
                payload.batch_id,
                payload.belt_rank.strip() or "White Belt",
                payload.monthly_fee,
                payload.status,
                payload.photo_url.strip(),
                payload.notes.strip(),
                actor["role"],
                actor["id"],
                lbl,
                actor["role"],
                actor["id"],
                lbl,
            ),
        )
        conn.commit()
        row = conn.execute(
            """
            SELECT s.*, COALESCE(b.name, 'Unassigned') AS batch_name
            FROM students s LEFT JOIN batches b ON s.batch_id = b.id
            WHERE s.id = ?
            """,
            (cur.lastrowid,),
        ).fetchone()
        return dict(row)
    except DB_INTEGRITY_ERRORS:
        raise HTTPException(
            status_code=400, detail="Student ID already exists. Please use a unique ID."
        )
    finally:
        conn.close()


@app.put("/api/students/{student_id}")
def update_student(
    student_id: int,
    payload: StudentUpdate,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        existing = conn.execute(
            "SELECT * FROM students WHERE id = ?", (student_id,)
        ).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Student not found.")

        code = (
            payload.student_code.strip()
            if payload.student_code and payload.student_code.strip()
            else existing["student_code"]
        )
        conn.execute(
            """
            UPDATE students SET
                student_code = ?, name = ?, date_of_birth = ?, age = ?, gender = ?, phone = ?,
                parent_guardian_contact = ?, address = ?, joining_date = ?, batch_id = ?, belt_rank = ?,
                monthly_fee = ?, status = ?, photo_url = ?, notes = ?,
                updated_by_role = ?, updated_by_id = ?, updated_by_name = ?
            WHERE id = ?
            """,
            (
                code,
                payload.name.strip(),
                payload.date_of_birth.strip(),
                payload.age,
                payload.gender,
                payload.phone.strip(),
                payload.parent_guardian_contact.strip(),
                payload.address.strip(),
                payload.joining_date,
                payload.batch_id,
                payload.belt_rank.strip() or "White Belt",
                payload.monthly_fee,
                payload.status,
                payload.photo_url.strip(),
                payload.notes.strip(),
                actor["role"],
                actor["id"],
                actor_label(actor),
                student_id,
            ),
        )
        conn.commit()
        row = conn.execute(
            """
            SELECT s.*, COALESCE(b.name, 'Unassigned') AS batch_name
            FROM students s LEFT JOIN batches b ON s.batch_id = b.id
            WHERE s.id = ?
            """,
            (student_id,),
        ).fetchone()
        return dict(row)
    except DB_INTEGRITY_ERRORS:
        raise HTTPException(
            status_code=400, detail="Student ID already exists. Please use a unique ID."
        )
    finally:
        conn.close()


@app.delete("/api/students/{student_id}")
def delete_student(
    student_id: int,
    actor: Dict[str, Any] = Depends(require_master_admin),
) -> Dict[str, str]:
    conn = get_connection()
    try:
        cur = conn.execute("DELETE FROM students WHERE id = ?", (student_id,))
        conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Student not found.")
        return {"message": "Student deleted"}
    finally:
        conn.close()


# ---------------- ATTENDANCE ----------------
@app.get("/api/attendance/daily")
def get_daily_attendance(
    att_date: str = Query(default_factory=lambda: date.today().isoformat(), alias="date"),
    batch_id: Optional[int] = Query(None),
    search: Optional[str] = Query(None),
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        query = """
            SELECT s.id AS student_id, s.student_code, s.name, s.belt_rank, s.batch_id,
                   COALESCE(b.name, 'Unassigned') AS batch_name,
                   COALESCE(a.status, 'Unmarked') AS status,
                   COALESCE(a.remarks, '') AS remarks
            FROM students s
            LEFT JOIN batches b ON s.batch_id = b.id
            LEFT JOIN attendance a ON a.student_id = s.id AND a.date = ?
            WHERE (s.status = 'Active' OR a.id IS NOT NULL)
        """
        params: List[Any] = [att_date]
        if batch_id is not None:
            query += " AND s.batch_id = ?"
            params.append(batch_id)
        if search:
            like = f"%{search.strip()}%"
            query += " AND (s.name LIKE ? OR s.student_code LIKE ?)"
            params.extend([like, like])
        query += " ORDER BY s.student_code ASC"

        rows = dict_rows(conn.execute(query, params).fetchall())
        present_count = sum(1 for r in rows if r["status"] == "Present")
        absent_count = sum(1 for r in rows if r["status"] == "Absent")
        unmarked_count = sum(1 for r in rows if r["status"] == "Unmarked")
        return {
            "date": att_date,
            "summary": {
                "total": len(rows),
                "present": present_count,
                "absent": absent_count,
                "unmarked": unmarked_count,
            },
            "records": rows,
        }
    finally:
        conn.close()


@app.post("/api/attendance/mark")
def mark_attendance(
    payload: AttendanceBulkMark,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        updated = 0
        lbl = actor_label(actor)
        for rec in payload.records:
            stu = conn.execute(
                "SELECT batch_id FROM students WHERE id = ?", (rec.student_id,)
            ).fetchone()
            if not stu:
                continue
            conn.execute(
                """
                INSERT INTO attendance (
                    student_id, batch_id, date, status, remarks, updated_at,
                    created_by_role, created_by_id, created_by_name,
                    updated_by_role, updated_by_id, updated_by_name
                )
                VALUES (?, ?, ?, ?, ?, datetime('now'), ?, ?, ?, ?, ?, ?)
                ON CONFLICT(student_id, date) DO UPDATE SET
                    status = excluded.status,
                    remarks = excluded.remarks,
                    batch_id = excluded.batch_id,
                    updated_at = datetime('now'),
                    updated_by_role = excluded.updated_by_role,
                    updated_by_id = excluded.updated_by_id,
                    updated_by_name = excluded.updated_by_name
                """,
                (
                    rec.student_id,
                    stu["batch_id"],
                    payload.date,
                    rec.status,
                    rec.remarks.strip(),
                    actor["role"],
                    actor["id"],
                    lbl,
                    actor["role"],
                    actor["id"],
                    lbl,
                ),
            )
            updated += 1
        conn.commit()
        return {"date": payload.date, "updated": updated}
    finally:
        conn.close()


@app.get("/api/attendance/monthly")
def get_monthly_attendance(
    month: str = Query(default_factory=lambda: date.today().strftime("%Y-%m")),
    batch_id: Optional[int] = Query(None),
    search: Optional[str] = Query(None),
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        like_month = f"{month}-%"
        query = """
            SELECT s.id AS student_id, s.student_code, s.name, s.belt_rank,
                   s.batch_id, COALESCE(b.name, 'Unassigned') AS batch_name,
                   COALESCE(SUM(CASE WHEN a.status = 'Present' THEN 1 ELSE 0 END), 0) AS present_days,
                   COALESCE(SUM(CASE WHEN a.status = 'Absent' THEN 1 ELSE 0 END), 0) AS absent_days,
                   COUNT(a.id) AS total_marked
            FROM students s
            LEFT JOIN batches b ON s.batch_id = b.id
            LEFT JOIN attendance a ON a.student_id = s.id AND a.date LIKE ?
            WHERE s.status = 'Active'
        """
        params: List[Any] = [like_month]
        if batch_id is not None:
            query += " AND s.batch_id = ?"
            params.append(batch_id)
        if search:
            like = f"%{search.strip()}%"
            query += " AND (s.name LIKE ? OR s.student_code LIKE ?)"
            params.extend([like, like])
        query += " GROUP BY s.id ORDER BY s.student_code ASC"

        rows = dict_rows(conn.execute(query, params).fetchall())
        for r in rows:
            total = int(r["total_marked"] or 0)
            present = int(r["present_days"] or 0)
            r["attendance_pct"] = round((present / total) * 100, 1) if total > 0 else 0.0

        total_present = sum(int(r["present_days"]) for r in rows)
        total_absent = sum(int(r["absent_days"]) for r in rows)
        total_marked = sum(int(r["total_marked"]) for r in rows)
        avg_pct = round((total_present / total_marked) * 100, 1) if total_marked > 0 else 0.0

        return {
            "month": month,
            "summary": {
                "students": len(rows),
                "total_present": total_present,
                "total_absent": total_absent,
                "total_marked": total_marked,
                "average_pct": avg_pct,
            },
            "records": rows,
        }
    finally:
        conn.close()


# ---------------- FEES ----------------
@app.get("/api/fees/monthly-status")
def get_monthly_fees_status(
    month: str = Query(default_factory=lambda: date.today().strftime("%Y-%m")),
    batch_id: Optional[int] = Query(None),
    status: Optional[str] = Query("All"),
    search: Optional[str] = Query(None),
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        return compute_monthly_fees_data(conn, month, batch_id, status, search)
    finally:
        conn.close()


@app.put("/api/fees/student-fee")
def set_student_monthly_fee(
    payload: StudentFeeSet,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        stu = conn.execute(
            "SELECT id, monthly_fee FROM students WHERE id = ?", (payload.student_id,)
        ).fetchone()
        if not stu:
            raise HTTPException(status_code=404, detail="Student not found.")

        if payload.apply_mode == "recurring":
            conn.execute(
                "UPDATE students SET monthly_fee = ? WHERE id = ?",
                (payload.monthly_fee, payload.student_id),
            )
            if payload.billing_month:
                conn.execute(
                    """
                    INSERT INTO student_monthly_fees (student_id, billing_month, fee_amount, updated_at)
                    VALUES (?, ?, ?, datetime('now'))
                    ON CONFLICT(student_id, billing_month) DO UPDATE SET
                        fee_amount = excluded.fee_amount,
                        updated_at = datetime('now')
                    """,
                    (payload.student_id, payload.billing_month, payload.monthly_fee),
                )
        else:
            if not payload.billing_month:
                raise HTTPException(
                    status_code=400,
                    detail="billing_month is required for month_only fee override.",
                )
            conn.execute(
                """
                INSERT INTO student_monthly_fees (student_id, billing_month, fee_amount, updated_at)
                VALUES (?, ?, ?, datetime('now'))
                ON CONFLICT(student_id, billing_month) DO UPDATE SET
                    fee_amount = excluded.fee_amount,
                    updated_at = datetime('now')
                """,
                (payload.student_id, payload.billing_month, payload.monthly_fee),
            )
        conn.commit()
        return {"message": "Monthly fee updated", "monthly_fee": payload.monthly_fee}
    finally:
        conn.close()


@app.get("/api/fees/payments")
def list_fee_payments(
    month: Optional[str] = Query(None),
    batch_id: Optional[int] = Query(None),
    payment_method: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    created_by_admin_id: Optional[int] = Query(None),
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> List[Dict[str, Any]]:
    conn = get_connection()
    try:
        query = """
            SELECT fp.*, s.name AS student_name, s.student_code, s.phone,
                   s.batch_id, COALESCE(b.name, 'Unassigned') AS batch_name
            FROM fee_payments fp
            JOIN students s ON fp.student_id = s.id
            LEFT JOIN batches b ON s.batch_id = b.id
            WHERE 1=1
        """
        params: List[Any] = []
        if month:
            query += " AND fp.billing_month = ?"
            params.append(month)
        if batch_id is not None:
            query += " AND s.batch_id = ?"
            params.append(batch_id)
        if payment_method and payment_method != "All":
            query += " AND fp.payment_method = ?"
            params.append(payment_method)
        if search:
            like = f"%{search.strip()}%"
            query += " AND (s.name LIKE ? OR s.student_code LIKE ? OR fp.receipt_no LIKE ? OR fp.notes LIKE ?)"
            params.extend([like, like, like, like])
        if created_by_admin_id is not None and actor["role"] == "master_admin":
            query += " AND fp.created_by_role = 'admin' AND fp.created_by_id = ?"
            params.append(created_by_admin_id)
        query += " ORDER BY fp.payment_date DESC, fp.id DESC"
        return dict_rows(conn.execute(query, params).fetchall())
    finally:
        conn.close()


@app.post("/api/fees/payments", status_code=201)
def record_fee_payment(
    payload: FeePaymentCreate,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        stu = conn.execute(
            "SELECT id, monthly_fee FROM students WHERE id = ?", (payload.student_id,)
        ).fetchone()
        if not stu:
            raise HTTPException(status_code=404, detail="Student not found.")

        expected_fee = get_effective_fee(
            conn, payload.student_id, float(stu["monthly_fee"]), payload.billing_month
        )
        prior_paid_row = conn.execute(
            """
            SELECT COALESCE(SUM(amount_paid), 0) AS total_paid
            FROM fee_payments
            WHERE student_id = ? AND billing_month = ?
            """,
            (payload.student_id, payload.billing_month),
        ).fetchone()
        prior_paid = float(prior_paid_row["total_paid"] or 0)
        pending_after = max(0.0, round(expected_fee - (prior_paid + payload.amount_paid), 2))
        receipt_no = generate_receipt_no(conn, payload.billing_month)
        lbl = actor_label(actor)
        cur = conn.execute(
            """
            INSERT INTO fee_payments (
                receipt_no, student_id, billing_month, expected_fee, amount_paid, pending_amount,
                payment_date, payment_method, notes,
                created_by_role, created_by_id, created_by_name,
                updated_by_role, updated_by_id, updated_by_name
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                receipt_no,
                payload.student_id,
                payload.billing_month,
                expected_fee,
                round(payload.amount_paid, 2),
                pending_after,
                payload.payment_date,
                payload.payment_method,
                payload.notes.strip(),
                actor["role"],
                actor["id"],
                lbl,
                actor["role"],
                actor["id"],
                lbl,
            ),
        )
        conn.commit()
        return get_receipt_data(cur.lastrowid, conn)
    finally:
        conn.close()


@app.delete("/api/fees/payments/{payment_id}")
def delete_fee_payment(
    payment_id: int,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, str]:
    conn = get_connection()
    try:
        cur = conn.execute("DELETE FROM fee_payments WHERE id = ?", (payment_id,))
        conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Payment record not found.")
        return {"message": "Payment record deleted"}
    finally:
        conn.close()


def get_receipt_data(payment_id: int, conn: sqlite3.Connection) -> Dict[str, Any]:
    row = conn.execute(
        """
        SELECT fp.*, s.name AS student_name, s.student_code, s.phone, s.address,
               s.belt_rank, s.monthly_fee AS student_default_fee,
               COALESCE(b.name, 'Unassigned') AS batch_name
        FROM fee_payments fp
        JOIN students s ON fp.student_id = s.id
        LEFT JOIN batches b ON s.batch_id = b.id
        WHERE fp.id = ?
        """,
        (payment_id,),
    ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Receipt not found.")

    effective_fee = get_effective_fee(
        conn, row["student_id"], float(row["student_default_fee"]), row["billing_month"]
    )
    total_paid_month = conn.execute(
        """
        SELECT COALESCE(SUM(amount_paid), 0) FROM fee_payments
        WHERE student_id = ? AND billing_month = ?
        """,
        (row["student_id"], row["billing_month"]),
    ).fetchone()[0]
    balance_remaining = max(0.0, round(effective_fee - float(total_paid_month or 0), 2))

    data = dict(row)
    data["effective_monthly_fee"] = round(effective_fee, 2)
    data["total_paid_for_month"] = round(float(total_paid_month or 0), 2)
    data["balance_remaining"] = balance_remaining
    data["month_status"] = "Paid" if balance_remaining <= 0 else "Pending"
    data["academy"] = get_settings_map(conn)
    return data


@app.get("/api/fees/receipt/{payment_id}")
def get_receipt(
    payment_id: int,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        return get_receipt_data(payment_id, conn)
    finally:
        conn.close()


# ---------------- TIMETABLE ----------------
@app.get("/api/timetable")
def list_timetable(
    weekday: Optional[str] = Query(None),
    batch_id: Optional[int] = Query(None),
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        query = """
            SELECT t.*, COALESCE(b.name, 'Open Batch') AS batch_name
            FROM timetable t
            LEFT JOIN batches b ON t.batch_id = b.id
            WHERE 1=1
        """
        params: List[Any] = []
        if weekday and weekday != "All":
            query += " AND t.weekday = ?"
            params.append(weekday)
        if batch_id is not None:
            query += " AND t.batch_id = ?"
            params.append(batch_id)

        rows = dict_rows(conn.execute(query, params).fetchall())
        order_map = {d: i for i, d in enumerate(WEEKDAYS)}
        rows.sort(key=lambda r: (order_map.get(r["weekday"], 99), r["start_time"]))

        today_weekday = date.today().strftime("%A")
        today_classes = [r for r in rows if r["weekday"] == today_weekday]
        return {
            "today_weekday": today_weekday,
            "today_classes": today_classes,
            "schedules": rows,
        }
    finally:
        conn.close()


@app.post("/api/timetable", status_code=201)
def create_timetable(
    payload: TimetableCreate,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    if payload.end_time <= payload.start_time:
        raise HTTPException(status_code=400, detail="End time must be after start time.")
    conn = get_connection()
    try:
        lbl = actor_label(actor)
        cur = conn.execute(
            """
            INSERT INTO timetable (
                weekday, start_time, end_time, batch_id, instructor, session_focus, room,
                created_by_role, created_by_id, created_by_name,
                updated_by_role, updated_by_id, updated_by_name
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                payload.weekday,
                payload.start_time,
                payload.end_time,
                payload.batch_id,
                payload.instructor.strip(),
                payload.session_focus.strip(),
                payload.room.strip(),
                actor["role"],
                actor["id"],
                lbl,
                actor["role"],
                actor["id"],
                lbl,
            ),
        )
        conn.commit()
        row = conn.execute(
            """
            SELECT t.*, COALESCE(b.name, 'Open Batch') AS batch_name
            FROM timetable t LEFT JOIN batches b ON t.batch_id = b.id
            WHERE t.id = ?
            """,
            (cur.lastrowid,),
        ).fetchone()
        return dict(row)
    finally:
        conn.close()


@app.put("/api/timetable/{schedule_id}")
def update_timetable(
    schedule_id: int,
    payload: TimetableUpdate,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    if payload.end_time <= payload.start_time:
        raise HTTPException(status_code=400, detail="End time must be after start time.")
    conn = get_connection()
    try:
        existing = conn.execute(
            "SELECT id FROM timetable WHERE id = ?", (schedule_id,)
        ).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Schedule not found.")
        conn.execute(
            """
            UPDATE timetable SET
                weekday = ?, start_time = ?, end_time = ?, batch_id = ?,
                instructor = ?, session_focus = ?, room = ?,
                updated_by_role = ?, updated_by_id = ?, updated_by_name = ?
            WHERE id = ?
            """,
            (
                payload.weekday,
                payload.start_time,
                payload.end_time,
                payload.batch_id,
                payload.instructor.strip(),
                payload.session_focus.strip(),
                payload.room.strip(),
                actor["role"],
                actor["id"],
                actor_label(actor),
                schedule_id,
            ),
        )
        conn.commit()
        row = conn.execute(
            """
            SELECT t.*, COALESCE(b.name, 'Open Batch') AS batch_name
            FROM timetable t LEFT JOIN batches b ON t.batch_id = b.id
            WHERE t.id = ?
            """,
            (schedule_id,),
        ).fetchone()
        return dict(row)
    finally:
        conn.close()


@app.delete("/api/timetable/{schedule_id}")
def delete_timetable(
    schedule_id: int,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, str]:
    conn = get_connection()
    try:
        cur = conn.execute("DELETE FROM timetable WHERE id = ?", (schedule_id,))
        conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Schedule not found.")
        return {"message": "Schedule deleted"}
    finally:
        conn.close()


# ---------------- CLASS RULES ----------------
@app.get("/api/rules")
def list_rules(
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> List[Dict[str, Any]]:
    conn = get_connection()
    try:
        rows = conn.execute(
            "SELECT * FROM class_rules ORDER BY rule_number ASC, id ASC"
        ).fetchall()
        return dict_rows(rows)
    finally:
        conn.close()


@app.post("/api/rules", status_code=201)
def create_rule(
    payload: ClassRuleCreate,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        rule_num = payload.rule_number
        if rule_num is None:
            max_num = conn.execute(
                "SELECT COALESCE(MAX(rule_number), 0) FROM class_rules"
            ).fetchone()[0]
            rule_num = int(max_num) + 1

        lbl = actor_label(actor)
        cur = conn.execute(
            """
            INSERT INTO class_rules (
                rule_number, title, description, category, is_active,
                created_by_role, created_by_id, created_by_name,
                updated_by_role, updated_by_id, updated_by_name
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                rule_num,
                payload.title.strip(),
                payload.description.strip(),
                payload.category.strip(),
                1 if payload.is_active else 0,
                actor["role"],
                actor["id"],
                lbl,
                actor["role"],
                actor["id"],
                lbl,
            ),
        )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM class_rules WHERE id = ?", (cur.lastrowid,)
        ).fetchone()
        return dict(row)
    finally:
        conn.close()


@app.put("/api/rules/{rule_id}")
def update_rule(
    rule_id: int,
    payload: ClassRuleUpdate,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        existing = conn.execute(
            "SELECT * FROM class_rules WHERE id = ?", (rule_id,)
        ).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Rule not found.")

        rule_num = payload.rule_number or existing["rule_number"]
        conn.execute(
            """
            UPDATE class_rules SET
                rule_number = ?, title = ?, description = ?, category = ?, is_active = ?,
                updated_by_role = ?, updated_by_id = ?, updated_by_name = ?
            WHERE id = ?
            """,
            (
                rule_num,
                payload.title.strip(),
                payload.description.strip(),
                payload.category.strip(),
                1 if payload.is_active else 0,
                actor["role"],
                actor["id"],
                actor_label(actor),
                rule_id,
            ),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM class_rules WHERE id = ?", (rule_id,)).fetchone()
        return dict(row)
    finally:
        conn.close()


@app.delete("/api/rules/{rule_id}")
def delete_rule(
    rule_id: int,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, str]:
    conn = get_connection()
    try:
        cur = conn.execute("DELETE FROM class_rules WHERE id = ?", (rule_id,))
        conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Rule not found.")
        return {"message": "Rule deleted"}
    finally:
        conn.close()


# ---------------- REPORTS & EXPORTS ----------------
def build_report_payload(
    conn: sqlite3.Connection,
    report_type: str,
    att_date: str,
    month: str,
    batch_id: Optional[int],
    search: Optional[str],
) -> Dict[str, Any]:
    settings = get_settings_map(conn)
    currency = settings.get("currency_symbol", "₹")

    if report_type == "daily-attendance":
        query = """
            SELECT s.student_code, s.name, COALESCE(b.name, 'Unassigned') AS batch_name,
                   s.belt_rank, COALESCE(a.status, 'Unmarked') AS status,
                   COALESCE(a.remarks, '') AS remarks
            FROM students s
            LEFT JOIN batches b ON s.batch_id = b.id
            LEFT JOIN attendance a ON a.student_id = s.id AND a.date = ?
            WHERE (s.status = 'Active' OR a.id IS NOT NULL)
        """
        params: List[Any] = [att_date]
        if batch_id is not None:
            query += " AND s.batch_id = ?"
            params.append(batch_id)
        if search:
            like = f"%{search.strip()}%"
            query += " AND (s.name LIKE ? OR s.student_code LIKE ?)"
            params.extend([like, like])
        query += " ORDER BY s.student_code ASC"
        rows = dict_rows(conn.execute(query, params).fetchall())
        present = sum(1 for r in rows if r["status"] == "Present")
        absent = sum(1 for r in rows if r["status"] == "Absent")
        unmarked = sum(1 for r in rows if r["status"] == "Unmarked")
        return {
            "report_type": report_type,
            "title": "Daily Attendance Report",
            "subtitle": f"Date: {att_date}",
            "columns": ["Student ID", "Student Name", "Batch", "Belt Rank", "Status", "Remarks"],
            "rows": [
                [r["student_code"], r["name"], r["batch_name"], r["belt_rank"], r["status"], r["remarks"] or "-"]
                for r in rows
            ],
            "summary": [
                {"label": "Total Students", "value": len(rows)},
                {"label": "Present", "value": present},
                {"label": "Absent", "value": absent},
                {"label": "Unmarked", "value": unmarked},
            ],
        }

    if report_type == "monthly-attendance":
        like_month = f"{month}-%"
        query = """
            SELECT s.student_code, s.name, COALESCE(b.name, 'Unassigned') AS batch_name,
                   s.belt_rank,
                   COALESCE(SUM(CASE WHEN a.status = 'Present' THEN 1 ELSE 0 END), 0) AS present_days,
                   COALESCE(SUM(CASE WHEN a.status = 'Absent' THEN 1 ELSE 0 END), 0) AS absent_days,
                   COUNT(a.id) AS total_marked
            FROM students s
            LEFT JOIN batches b ON s.batch_id = b.id
            LEFT JOIN attendance a ON a.student_id = s.id AND a.date LIKE ?
            WHERE s.status = 'Active'
        """
        params = [like_month]
        if batch_id is not None:
            query += " AND s.batch_id = ?"
            params.append(batch_id)
        if search:
            like = f"%{search.strip()}%"
            query += " AND (s.name LIKE ? OR s.student_code LIKE ?)"
            params.extend([like, like])
        query += " GROUP BY s.id ORDER BY s.student_code ASC"
        rows = dict_rows(conn.execute(query, params).fetchall())
        tot_p = sum(int(r["present_days"]) for r in rows)
        tot_a = sum(int(r["absent_days"]) for r in rows)
        tot_m = sum(int(r["total_marked"]) for r in rows)
        avg_pct = round((tot_p / tot_m) * 100, 1) if tot_m > 0 else 0.0
        table_rows = []
        for r in rows:
            m = int(r["total_marked"])
            p = int(r["present_days"])
            pct = f"{round((p / m) * 100, 1)}%" if m > 0 else "0.0%"
            table_rows.append(
                [r["student_code"], r["name"], r["batch_name"], p, int(r["absent_days"]), m, pct]
            )
        return {
            "report_type": report_type,
            "title": "Monthly Attendance Report",
            "subtitle": f"Billing/Training Month: {month}",
            "columns": ["Student ID", "Student Name", "Batch", "Present Days", "Absent Days", "Total Classes", "Attendance %"],
            "rows": table_rows,
            "summary": [
                {"label": "Students", "value": len(rows)},
                {"label": "Total Present", "value": tot_p},
                {"label": "Total Absent", "value": tot_a},
                {"label": "Average Attendance", "value": f"{avg_pct}%"},
            ],
        }

    if report_type == "monthly-fees":
        data = compute_monthly_fees_data(conn, month, batch_id, "All", search)
        s = data["summary"]
        return {
            "report_type": report_type,
            "title": "Monthly Fees Collection Report",
            "subtitle": f"Billing Month: {month}",
            "columns": [
                "Student ID", "Student Name", "Batch", "Monthly Fee",
                "Amount Paid", "Balance Due", "Status", "Receipt No",
            ],
            "rows": [
                [
                    r["student_code"], r["name"], r["batch_name"],
                    f"{currency}{r['monthly_fee']:,.2f}",
                    f"{currency}{r['amount_paid']:,.2f}",
                    f"{currency}{r['balance']:,.2f}",
                    r["status"], r["latest_receipt_no"] or "-",
                ]
                for r in data["records"]
            ],
            "summary": [
                {"label": "Expected Total", "value": f"{currency}{s['total_expected']:,.2f}"},
                {"label": "Collected", "value": f"{currency}{s['total_collected']:,.2f}"},
                {"label": "Pending", "value": f"{currency}{s['total_pending']:,.2f}"},
                {"label": "Paid / Pending", "value": f"{s['paid_count']} / {s['pending_count']}"},
            ],
        }

    if report_type == "pending-fees":
        data = compute_monthly_fees_data(conn, month, batch_id, "Pending", search)
        s = data["summary"]
        return {
            "report_type": report_type,
            "title": "Pending Fees Report",
            "subtitle": f"Billing Month: {month}",
            "columns": [
                "Student ID", "Student Name", "Phone", "Batch",
                "Monthly Fee", "Paid", "Pending Balance", "Status",
            ],
            "rows": [
                [
                    r["student_code"], r["name"], r["phone"], r["batch_name"],
                    f"{currency}{r['monthly_fee']:,.2f}",
                    f"{currency}{r['amount_paid']:,.2f}",
                    f"{currency}{r['balance']:,.2f}",
                    r["status"],
                ]
                for r in data["records"]
            ],
            "summary": [
                {"label": "Pending Students", "value": len(data["records"])},
                {"label": "Total Pending Amount", "value": f"{currency}{s['total_pending']:,.2f}"},
                {"label": "Month Collected", "value": f"{currency}{s['total_collected']:,.2f}"},
            ],
        }

    if report_type == "student-summary":
        like_month = f"{month}-%"
        query = """
            SELECT s.id, s.student_code, s.name, s.age, s.belt_rank, s.joining_date,
                   s.monthly_fee, COALESCE(b.name, 'Unassigned') AS batch_name
            FROM students s
            LEFT JOIN batches b ON s.batch_id = b.id
            WHERE s.status = 'Active'
        """
        params = []
        if batch_id is not None:
            query += " AND s.batch_id = ?"
            params.append(batch_id)
        if search:
            like = f"%{search.strip()}%"
            query += " AND (s.name LIKE ? OR s.student_code LIKE ?)"
            params.extend([like, like])
        query += " ORDER BY s.student_code ASC"
        students = dict_rows(conn.execute(query, params).fetchall())
        fees_map = {
            r["student_id"]: r
            for r in compute_monthly_fees_data(conn, month, batch_id, "All", search)["records"]
        }

        table_rows = []
        pct_sum = 0.0
        pct_count = 0
        for stu in students:
            att = conn.execute(
                """
                SELECT
                    COUNT(*) AS total,
                    SUM(CASE WHEN status = 'Present' THEN 1 ELSE 0 END) AS present
                FROM attendance
                WHERE student_id = ? AND date LIKE ?
                """,
                (stu["id"], like_month),
            ).fetchone()
            tot = int(att["total"] or 0)
            pres = int(att["present"] or 0)
            pct = round((pres / tot) * 100, 1) if tot > 0 else 0.0
            if tot > 0:
                pct_sum += pct
                pct_count += 1
            if pct >= 85:
                perf = "Excellent"
            elif pct >= 65:
                perf = "Good"
            elif tot == 0:
                perf = "No Classes Marked"
            else:
                perf = "Needs Attention"

            fee_info = fees_map.get(stu["id"], {})
            fee_status = fee_info.get("status", "Pending")
            table_rows.append(
                [
                    stu["student_code"],
                    stu["name"],
                    stu["batch_name"],
                    stu["belt_rank"],
                    f"{pres}/{tot}",
                    f"{pct}%",
                    perf,
                    fee_status,
                ]
            )
        avg_att = round(pct_sum / pct_count, 1) if pct_count > 0 else 0.0
        return {
            "report_type": report_type,
            "title": "Student Performance & Attendance Summary",
            "subtitle": f"Period: {month}",
            "columns": [
                "Student ID", "Student Name", "Batch", "Belt Rank",
                "Classes Attended", "Attendance %", "Standing", "Fee Status",
            ],
            "rows": table_rows,
            "summary": [
                {"label": "Active Students", "value": len(students)},
                {"label": "Avg Attendance", "value": f"{avg_pct_val}%" if (avg_pct_val := avg_att) >= 0 else "0%"},
                {"label": "Period", "value": month},
            ],
        }

    raise HTTPException(status_code=404, detail="Unknown report type.")


@app.get("/api/reports/{report_type}")
def get_report(
    report_type: str,
    att_date: str = Query(default_factory=lambda: date.today().isoformat(), alias="date"),
    month: str = Query(default_factory=lambda: date.today().strftime("%Y-%m")),
    batch_id: Optional[int] = Query(None),
    search: Optional[str] = Query(None),
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        payload = build_report_payload(conn, report_type, att_date, month, batch_id, search)
        settings = get_settings_map(conn)
        payload["academy"] = {
            "academy_name": settings.get("academy_name", "Karate Academy"),
            "currency_symbol": settings.get("currency_symbol", "₹"),
        }
        return payload
    finally:
        conn.close()


@app.get("/api/reports/{report_type}/excel")
def export_report_excel(
    report_type: str,
    att_date: str = Query(default_factory=lambda: date.today().isoformat(), alias="date"),
    month: str = Query(default_factory=lambda: date.today().strftime("%Y-%m")),
    batch_id: Optional[int] = Query(None),
    search: Optional[str] = Query(None),
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> StreamingResponse:
    conn = get_connection()
    try:
        payload = build_report_payload(conn, report_type, att_date, month, batch_id, search)
        settings = get_settings_map(conn)
        stream = build_excel_report(
            academy_name=settings.get("academy_name", "Karate Academy"),
            title=payload["title"],
            subtitle=payload["subtitle"],
            columns=payload["columns"],
            rows=payload["rows"],
            summary_items=payload["summary"],
        )
        filename = f"{report_type}-{month if report_type != 'daily-attendance' else att_date}.xlsx"
        return StreamingResponse(
            stream,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )
    finally:
        conn.close()


# ---------------- SCORECARD (KATA & KUMITE) ----------------
def calculate_kata_metrics(judges: List[float], method: str) -> Dict[str, float]:
    highest = max(judges)
    lowest = min(judges)
    sorted_scores = sorted(judges)
    middle_three = sorted_scores[1:4]

    if method == "drop_high_low_sum":
        final = sum(middle_three)
    elif method == "drop_high_low_avg":
        final = sum(middle_three) / 3.0
    elif method == "all_sum":
        final = sum(judges)
    elif method == "all_avg":
        final = sum(judges) / 5.0
    else:
        final = sum(middle_three)

    return {
        "highest_score": round(highest, 2),
        "lowest_score": round(lowest, 2),
        "final_score": round(final, 2),
    }


def get_scorecard_config_dict(conn: sqlite3.Connection) -> Dict[str, Any]:
    s = get_settings_map(conn)
    return {
        "kata_scoring_method": s.get("kata_scoring_method", "drop_high_low_sum"),
        "kata_min_score": float(s.get("kata_min_score", "0.0")),
        "kata_max_score": float(s.get("kata_max_score", "10.0")),
        "kumite_default_duration": int(float(s.get("kumite_default_duration", "120"))),
        "kumite_mercy_spread": int(float(s.get("kumite_mercy_spread", "8"))),
        "kumite_max_penalties": int(float(s.get("kumite_max_penalties", "4"))),
        "kumite_use_senshu": s.get("kumite_use_senshu", "1") == "1",
    }


@app.get("/api/scorecard/config")
def get_scorecard_config(
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        return get_scorecard_config_dict(conn)
    finally:
        conn.close()


@app.put("/api/scorecard/config")
def update_scorecard_config(
    payload: ScorecardConfigUpdate,
    actor: Dict[str, Any] = Depends(require_master_admin),
) -> Dict[str, Any]:
    if payload.kata_max_score <= payload.kata_min_score:
        raise HTTPException(
            status_code=400, detail="Maximum judge score must be greater than minimum score."
        )
    conn = get_connection()
    try:
        pairs = [
            ("kata_scoring_method", payload.kata_scoring_method),
            ("kata_min_score", str(payload.kata_min_score)),
            ("kata_max_score", str(payload.kata_max_score)),
            ("kumite_default_duration", str(payload.kumite_default_duration)),
            ("kumite_mercy_spread", str(payload.kumite_mercy_spread)),
            ("kumite_max_penalties", str(payload.kumite_max_penalties)),
            ("kumite_use_senshu", "1" if payload.kumite_use_senshu else "0"),
        ]
        conn.executemany(
            """
            INSERT INTO academy_settings (key, value) VALUES (?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value
            """,
            pairs,
        )
        conn.commit()
        return get_scorecard_config_dict(conn)
    finally:
        conn.close()


def fetch_kata_row(conn: sqlite3.Connection, kata_id: int) -> Dict[str, Any]:
    row = conn.execute(
        """
        SELECT k.*, s.name AS student_name, s.student_code, s.belt_rank AS student_belt,
               COALESCE(b.name, 'Unassigned') AS batch_name
        FROM kata_scores k
        JOIN students s ON k.student_id = s.id
        LEFT JOIN batches b ON s.batch_id = b.id
        WHERE k.id = ?
        """,
        (kata_id,),
    ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Kata scorecard not found.")
    return dict(row)


def _query_kata_scores(
    conn: sqlite3.Connection,
    student_id: Optional[int] = None,
    competition: Optional[str] = None,
    age_category: Optional[str] = None,
    belt_category: Optional[str] = None,
    search: Optional[str] = None,
    created_by_admin_id: Optional[int] = None,
) -> List[Dict[str, Any]]:
    query = """
        SELECT k.*, s.name AS student_name, s.student_code, s.belt_rank AS student_belt,
               COALESCE(b.name, 'Unassigned') AS batch_name
        FROM kata_scores k
        JOIN students s ON k.student_id = s.id
        LEFT JOIN batches b ON s.batch_id = b.id
        WHERE 1=1
    """
    params: List[Any] = []
    if student_id is not None:
        query += " AND k.student_id = ?"
        params.append(student_id)
    if competition:
        query += " AND k.competition_name LIKE ?"
        params.append(f"%{competition.strip()}%")
    if age_category and age_category != "All":
        query += " AND k.age_category = ?"
        params.append(age_category)
    if belt_category and belt_category != "All":
        query += " AND k.belt_category = ?"
        params.append(belt_category)
    if search:
        like = f"%{search.strip()}%"
        query += " AND (s.name LIKE ? OR s.student_code LIKE ? OR k.competition_name LIKE ? OR k.kata_name LIKE ?)"
        params.extend([like, like, like, like])
    if created_by_admin_id is not None:
        query += " AND k.created_by_role = 'admin' AND k.created_by_id = ?"
        params.append(created_by_admin_id)
    query += " ORDER BY k.event_date DESC, k.id DESC"
    return dict_rows(conn.execute(query, params).fetchall())


@app.get("/api/scorecard/kata")
def list_kata_scores(
    student_id: Optional[int] = Query(None),
    competition: Optional[str] = Query(None),
    age_category: Optional[str] = Query(None),
    belt_category: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    created_by_admin_id: Optional[int] = Query(None),
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> List[Dict[str, Any]]:
    conn = get_connection()
    try:
        admin_filter = created_by_admin_id if actor["role"] == "master_admin" else None
        return _query_kata_scores(
            conn, student_id, competition, age_category, belt_category, search, admin_filter
        )
    finally:
        conn.close()


@app.post("/api/scorecard/kata", status_code=201)
def create_kata_score(
    payload: KataScoreCreate,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        stu = conn.execute("SELECT id FROM students WHERE id = ?", (payload.student_id,)).fetchone()
        if not stu:
            raise HTTPException(status_code=404, detail="Selected student not found.")

        cfg = get_scorecard_config_dict(conn)
        judges = [
            round(float(payload.judge1), 2),
            round(float(payload.judge2), 2),
            round(float(payload.judge3), 2),
            round(float(payload.judge4), 2),
            round(float(payload.judge5), 2),
        ]
        for idx, j in enumerate(judges, start=1):
            if j < cfg["kata_min_score"] or j > cfg["kata_max_score"]:
                raise HTTPException(
                    status_code=400,
                    detail=f"Judge {idx} score ({j}) must be between {cfg['kata_min_score']} and {cfg['kata_max_score']}.",
                )

        metrics = calculate_kata_metrics(judges, payload.scoring_method)
        lbl = actor_label(actor)
        cur = conn.execute(
            """
            INSERT INTO kata_scores (
                student_id, competition_name, kata_name, age_category, belt_category,
                round_number, judge1, judge2, judge3, judge4, judge5,
                highest_score, lowest_score, final_score, scoring_method, notes, event_date,
                created_by_role, created_by_id, created_by_name,
                updated_by_role, updated_by_id, updated_by_name
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                payload.student_id,
                payload.competition_name.strip(),
                payload.kata_name.strip(),
                payload.age_category.strip(),
                payload.belt_category.strip(),
                payload.round_number.strip(),
                judges[0],
                judges[1],
                judges[2],
                judges[3],
                judges[4],
                metrics["highest_score"],
                metrics["lowest_score"],
                metrics["final_score"],
                payload.scoring_method,
                payload.notes.strip(),
                payload.event_date,
                actor["role"],
                actor["id"],
                lbl,
                actor["role"],
                actor["id"],
                lbl,
            ),
        )
        conn.commit()
        return fetch_kata_row(conn, cur.lastrowid)
    finally:
        conn.close()


@app.put("/api/scorecard/kata/{kata_id}")
def update_kata_score(
    kata_id: int,
    payload: KataScoreUpdate,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        existing = conn.execute("SELECT id FROM kata_scores WHERE id = ?", (kata_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Kata scorecard not found.")

        stu = conn.execute("SELECT id FROM students WHERE id = ?", (payload.student_id,)).fetchone()
        if not stu:
            raise HTTPException(status_code=404, detail="Selected student not found.")

        cfg = get_scorecard_config_dict(conn)
        judges = [
            round(float(payload.judge1), 2),
            round(float(payload.judge2), 2),
            round(float(payload.judge3), 2),
            round(float(payload.judge4), 2),
            round(float(payload.judge5), 2),
        ]
        for idx, j in enumerate(judges, start=1):
            if j < cfg["kata_min_score"] or j > cfg["kata_max_score"]:
                raise HTTPException(
                    status_code=400,
                    detail=f"Judge {idx} score ({j}) must be between {cfg['kata_min_score']} and {cfg['kata_max_score']}.",
                )

        metrics = calculate_kata_metrics(judges, payload.scoring_method)
        conn.execute(
            """
            UPDATE kata_scores SET
                student_id = ?, competition_name = ?, kata_name = ?, age_category = ?,
                belt_category = ?, round_number = ?,
                judge1 = ?, judge2 = ?, judge3 = ?, judge4 = ?, judge5 = ?,
                highest_score = ?, lowest_score = ?, final_score = ?,
                scoring_method = ?, notes = ?, event_date = ?,
                updated_by_role = ?, updated_by_id = ?, updated_by_name = ?
            WHERE id = ?
            """,
            (
                payload.student_id,
                payload.competition_name.strip(),
                payload.kata_name.strip(),
                payload.age_category.strip(),
                payload.belt_category.strip(),
                payload.round_number.strip(),
                judges[0],
                judges[1],
                judges[2],
                judges[3],
                judges[4],
                metrics["highest_score"],
                metrics["lowest_score"],
                metrics["final_score"],
                payload.scoring_method,
                payload.notes.strip(),
                payload.event_date,
                actor["role"],
                actor["id"],
                actor_label(actor),
                kata_id,
            ),
        )
        conn.commit()
        return fetch_kata_row(conn, kata_id)
    finally:
        conn.close()


@app.delete("/api/scorecard/kata/{kata_id}")
def delete_kata_score(
    kata_id: int,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, str]:
    conn = get_connection()
    try:
        cur = conn.execute("DELETE FROM kata_scores WHERE id = ?", (kata_id,))
        conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Kata scorecard not found.")
        return {"message": "Kata scorecard deleted"}
    finally:
        conn.close()


def fetch_kumite_row(conn: sqlite3.Connection, match_id: int) -> Dict[str, Any]:
    row = conn.execute(
        """
        SELECT km.*,
               rs.name AS red_student_name, rs.student_code AS red_student_code, rs.belt_rank AS red_belt,
               bs.name AS blue_student_name, bs.student_code AS blue_student_code, bs.belt_rank AS blue_belt
        FROM kumite_matches km
        JOIN students rs ON km.red_student_id = rs.id
        JOIN students bs ON km.blue_student_id = bs.id
        WHERE km.id = ?
        """,
        (match_id,),
    ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Kumite match not found.")
    return dict(row)


def _query_kumite_matches(
    conn: sqlite3.Connection,
    student_id: Optional[int] = None,
    competition: Optional[str] = None,
    winner_corner: Optional[str] = None,
    search: Optional[str] = None,
    created_by_admin_id: Optional[int] = None,
) -> List[Dict[str, Any]]:
    query = """
        SELECT km.*,
               rs.name AS red_student_name, rs.student_code AS red_student_code, rs.belt_rank AS red_belt,
               bs.name AS blue_student_name, bs.student_code AS blue_student_code, bs.belt_rank AS blue_belt
        FROM kumite_matches km
        JOIN students rs ON km.red_student_id = rs.id
        JOIN students bs ON km.blue_student_id = bs.id
        WHERE 1=1
    """
    params: List[Any] = []
    if student_id is not None:
        query += " AND (km.red_student_id = ? OR km.blue_student_id = ?)"
        params.extend([student_id, student_id])
    if competition:
        query += " AND km.competition_name LIKE ?"
        params.append(f"%{competition.strip()}%")
    if winner_corner and winner_corner != "All":
        query += " AND km.winner_corner = ?"
        params.append(winner_corner)
    if search:
        like = f"%{search.strip()}%"
        query += (
            " AND (rs.name LIKE ? OR bs.name LIKE ? OR rs.student_code LIKE ? "
            "OR bs.student_code LIKE ? OR km.competition_name LIKE ? OR km.category LIKE ?)"
        )
        params.extend([like, like, like, like, like, like])
    if created_by_admin_id is not None:
        query += " AND km.created_by_role = 'admin' AND km.created_by_id = ?"
        params.append(created_by_admin_id)
    query += " ORDER BY km.match_date DESC, km.id DESC"
    return dict_rows(conn.execute(query, params).fetchall())


@app.get("/api/scorecard/kumite")
def list_kumite_matches(
    student_id: Optional[int] = Query(None),
    competition: Optional[str] = Query(None),
    winner_corner: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    created_by_admin_id: Optional[int] = Query(None),
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> List[Dict[str, Any]]:
    conn = get_connection()
    try:
        admin_filter = created_by_admin_id if actor["role"] == "master_admin" else None
        return _query_kumite_matches(
            conn, student_id, competition, winner_corner, search, admin_filter
        )
    finally:
        conn.close()


@app.post("/api/scorecard/kumite", status_code=201)
def create_kumite_match(
    payload: KumiteMatchCreate,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    if payload.red_student_id == payload.blue_student_id:
        raise HTTPException(
            status_code=400, detail="Red Corner and Blue Corner must be different students."
        )
    conn = get_connection()
    try:
        red = conn.execute("SELECT id FROM students WHERE id = ?", (payload.red_student_id,)).fetchone()
        blue = conn.execute("SELECT id FROM students WHERE id = ?", (payload.blue_student_id,)).fetchone()
        if not red or not blue:
            raise HTTPException(status_code=404, detail="Selected student not found.")

        lbl = actor_label(actor)
        cur = conn.execute(
            """
            INSERT INTO kumite_matches (
                tournament_id, competition_name, category, round_number,
                red_student_id, blue_student_id,
                red_score, blue_score,
                red_yuko, red_wazaari, red_ippon,
                blue_yuko, blue_wazaari, blue_ippon,
                red_penalties, blue_penalties, senshu,
                duration_seconds, elapsed_seconds,
                winner_corner, win_reason, match_date, notes,
                created_by_role, created_by_id, created_by_name,
                updated_by_role, updated_by_id, updated_by_name
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                payload.tournament_id,
                payload.competition_name.strip(),
                payload.category.strip(),
                payload.round_number.strip(),
                payload.red_student_id,
                payload.blue_student_id,
                payload.red_score,
                payload.blue_score,
                payload.red_yuko,
                payload.red_wazaari,
                payload.red_ippon,
                payload.blue_yuko,
                payload.blue_wazaari,
                payload.blue_ippon,
                payload.red_penalties,
                payload.blue_penalties,
                payload.senshu,
                payload.duration_seconds,
                payload.elapsed_seconds,
                payload.winner_corner,
                payload.win_reason.strip(),
                payload.match_date,
                payload.notes.strip(),
                actor["role"],
                actor["id"],
                lbl,
                actor["role"],
                actor["id"],
                lbl,
            ),
        )
        conn.commit()
        return fetch_kumite_row(conn, cur.lastrowid)
    finally:
        conn.close()


@app.put("/api/scorecard/kumite/{match_id}")
def update_kumite_match(
    match_id: int,
    payload: KumiteMatchUpdate,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    if payload.red_student_id == payload.blue_student_id:
        raise HTTPException(
            status_code=400, detail="Red Corner and Blue Corner must be different students."
        )
    conn = get_connection()
    try:
        existing = conn.execute("SELECT id FROM kumite_matches WHERE id = ?", (match_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Kumite match not found.")
        conn.execute(
            """
            UPDATE kumite_matches SET
                tournament_id = ?, competition_name = ?, category = ?, round_number = ?,
                red_student_id = ?, blue_student_id = ?,
                red_score = ?, blue_score = ?,
                red_yuko = ?, red_wazaari = ?, red_ippon = ?,
                blue_yuko = ?, blue_wazaari = ?, blue_ippon = ?,
                red_penalties = ?, blue_penalties = ?, senshu = ?,
                duration_seconds = ?, elapsed_seconds = ?,
                winner_corner = ?, win_reason = ?, match_date = ?, notes = ?,
                updated_by_role = ?, updated_by_id = ?, updated_by_name = ?
            WHERE id = ?
            """,
            (
                payload.tournament_id,
                payload.competition_name.strip(),
                payload.category.strip(),
                payload.round_number.strip(),
                payload.red_student_id,
                payload.blue_student_id,
                payload.red_score,
                payload.blue_score,
                payload.red_yuko,
                payload.red_wazaari,
                payload.red_ippon,
                payload.blue_yuko,
                payload.blue_wazaari,
                payload.blue_ippon,
                payload.red_penalties,
                payload.blue_penalties,
                payload.senshu,
                payload.duration_seconds,
                payload.elapsed_seconds,
                payload.winner_corner,
                payload.win_reason.strip(),
                payload.match_date,
                payload.notes.strip(),
                actor["role"],
                actor["id"],
                actor_label(actor),
                match_id,
            ),
        )
        conn.commit()
        return fetch_kumite_row(conn, match_id)
    finally:
        conn.close()


@app.delete("/api/scorecard/kumite/{match_id}")
def delete_kumite_match(
    match_id: int,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, str]:
    conn = get_connection()
    try:
        cur = conn.execute("DELETE FROM kumite_matches WHERE id = ?", (match_id,))
        conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Kumite match not found.")
        return {"message": "Kumite match deleted"}
    finally:
        conn.close()


@app.get("/api/scorecard/reports")
def get_scorecard_reports(
    student_id: Optional[int] = Query(None),
    competition: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    created_by_admin_id: Optional[int] = Query(None),
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        admin_filter = created_by_admin_id if actor["role"] == "master_admin" else None
        kata_rows = _query_kata_scores(
            conn,
            student_id=student_id,
            competition=competition,
            search=search,
            created_by_admin_id=admin_filter,
        )
        kumite_rows = _query_kumite_matches(
            conn,
            student_id=student_id,
            competition=competition,
            search=search,
            created_by_admin_id=admin_filter,
        )

        # Build Competition Standings (Winner & Runner-up)
        competition_results: List[Dict[str, Any]] = []

        # Kata divisions
        kata_groups: Dict[tuple, List[Dict[str, Any]]] = {}
        for k in kata_rows:
            key = (k["competition_name"], k["age_category"], k["belt_category"])
            kata_groups.setdefault(key, []).append(k)

        for (comp_name, age_cat, belt_cat), entries in kata_groups.items():
            best_by_student: Dict[int, Dict[str, Any]] = {}
            for e in entries:
                sid = e["student_id"]
                if sid not in best_by_student or e["final_score"] > best_by_student[sid]["final_score"]:
                    best_by_student[sid] = e
            ranked = sorted(
                best_by_student.values(),
                key=lambda x: (x["final_score"], x["highest_score"]),
                reverse=True,
            )
            winner = ranked[0] if len(ranked) >= 1 else None
            runner_up = ranked[1] if len(ranked) >= 2 else None
            competition_results.append(
                {
                    "discipline": "Kata",
                    "competition_name": comp_name,
                    "division": f"{age_cat} • {belt_cat}",
                    "participants": len(ranked),
                    "winner_name": f"{winner['student_name']} ({winner['student_code']})" if winner else "-",
                    "winner_detail": f"Score: {winner['final_score']:.2f}" if winner else "-",
                    "runner_up_name": f"{runner_up['student_name']} ({runner_up['student_code']})" if runner_up else "-",
                    "runner_up_detail": f"Score: {runner_up['final_score']:.2f}" if runner_up else "-",
                    "event_date": entries[0]["event_date"],
                }
            )

        # Kumite divisions
        kumite_groups: Dict[tuple, List[Dict[str, Any]]] = {}
        for m in kumite_rows:
            key = (m["competition_name"], m["category"] or "Open Division")
            kumite_groups.setdefault(key, []).append(m)

        for (comp_name, cat), matches in kumite_groups.items():
            # Prefer an explicit Final round match if present, else latest decided match
            decided = [m for m in matches if m["winner_corner"] in ("Red", "Blue")]
            finals = [m for m in decided if "final" in m["round_number"].lower() and "semi" not in m["round_number"].lower()]
            deciding_match = finals[0] if finals else (decided[0] if decided else matches[0])

            if deciding_match["winner_corner"] == "Red":
                w_name = f"{deciding_match['red_student_name']} ({deciding_match['red_student_code']})"
                r_name = f"{deciding_match['blue_student_name']} ({deciding_match['blue_student_code']})"
                w_det = f"Red {deciding_match['red_score']} - {deciding_match['blue_score']} ({deciding_match['win_reason']})"
                r_det = f"Blue {deciding_match['blue_score']} - {deciding_match['red_score']}"
            elif deciding_match["winner_corner"] == "Blue":
                w_name = f"{deciding_match['blue_student_name']} ({deciding_match['blue_student_code']})"
                r_name = f"{deciding_match['red_student_name']} ({deciding_match['red_student_code']})"
                w_det = f"Blue {deciding_match['blue_score']} - {deciding_match['red_score']} ({deciding_match['win_reason']})"
                r_det = f"Red {deciding_match['red_score']} - {deciding_match['blue_score']}"
            else:
                w_name = "Draw"
                r_name = "-"
                w_det = f"{deciding_match['red_score']} - {deciding_match['blue_score']}"
                r_det = "-"

            participants = set()
            for m in matches:
                participants.add(m["red_student_id"])
                participants.add(m["blue_student_id"])

            competition_results.append(
                {
                    "discipline": "Kumite",
                    "competition_name": comp_name,
                    "division": cat,
                    "participants": len(participants),
                    "winner_name": w_name,
                    "winner_detail": w_det,
                    "runner_up_name": r_name,
                    "runner_up_detail": r_det,
                    "event_date": deciding_match["match_date"],
                }
            )

        competition_results.sort(key=lambda x: x["event_date"], reverse=True)

        return {
            "kata_history": kata_rows,
            "kumite_history": kumite_rows,
            "competition_results": competition_results,
            "academy": get_settings_map(conn),
        }
    finally:
        conn.close()


from .tournaments import router as tournaments_router
from .db_admin import router as db_admin_router
from .broadcast import router as broadcast_router

app.include_router(tournaments_router)
app.include_router(db_admin_router)
app.include_router(broadcast_router)

# ---------------- FRONTEND STATIC SERVING ----------------
FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API endpoint not found")
        target = FRONTEND_DIST / full_path
        if full_path and target.exists() and target.is_file():
            return FileResponse(str(target))
        return FileResponse(str(FRONTEND_DIST / "index.html"))
