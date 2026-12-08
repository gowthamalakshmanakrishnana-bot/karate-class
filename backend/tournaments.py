import base64
import math
import os
import random
import re
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import httpx
from fastapi import APIRouter, Body, Depends, HTTPException, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from .auth import require_any_admin
from .database import DB_PATH, get_connection
from .models import (
    TournamentCategoryCreate,
    TournamentCreate,
    TournamentEnableUpdate,
    TournamentGenerateBracket,
    TournamentMatchConfirm,
    TournamentMatchCorrect,
    TournamentMatchScheduleUpdate,
    TournamentMatchScoreUpdate,
    TournamentPairingsUpdate,
    TournamentPublishUpdate,
    TournamentRegisterParticipants,
    TournamentSettingsUpdate,
    TournamentStartMatchRequest,
    TournamentUpdate,
)

router = APIRouter()

MEDIA_DIR = DB_PATH.parent / "uploads" / "students"


class StudentPhotoUpload(BaseModel):
    filename: str = Field(..., min_length=1, max_length=140)
    content_base64: str = Field(..., min_length=10)
    student_id: Optional[int] = None


def _actor_label(actor: Dict[str, Any]) -> str:
    return f"{actor['full_name']} (@{actor['username']})"


def _age_group_for(age: int) -> str:
    if age < 10:
        return "Under 10"
    if age <= 13:
        return "10-13 Years"
    if age <= 17:
        return "14-17 Years"
    return "18+ Senior"


def _round_name(round_number: int, total_rounds: int) -> str:
    remaining_from_end = total_rounds - round_number
    if remaining_from_end == 0:
        return "Final"
    if remaining_from_end == 1:
        return "Semi-Finals"
    if remaining_from_end == 2:
        return "Quarter-Finals"
    if remaining_from_end == 3:
        return "Round of 16"
    if remaining_from_end == 4:
        return "Round of 32"
    if remaining_from_end == 5:
        return "Round of 64"
    return f"Round {round_number}"


def _dict_rows(rows: List[sqlite3.Row]) -> List[Dict[str, Any]]:
    return [dict(r) for r in rows]


def _get_tournament_settings_map(conn: sqlite3.Connection) -> Dict[str, bool]:
    rows = conn.execute(
        "SELECT key, value FROM academy_settings WHERE key IN ('weekly_tournament_enabled', 'monthly_tournament_enabled')"
    ).fetchall()
    raw = {r["key"]: r["value"] for r in rows}
    return {
        "weekly_tournament_enabled": raw.get("weekly_tournament_enabled", "1") == "1",
        "monthly_tournament_enabled": raw.get("monthly_tournament_enabled", "1") == "1",
    }


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _parse_iso_utc(raw: Optional[str]) -> Optional[datetime]:
    if not raw:
        return None
    s = str(raw).strip()
    if not s:
        return None
    try:
        if s.endswith("Z"):
            s = s[:-1] + "+00:00"
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except Exception:
        return None


def _compute_match_clock(row: Dict[str, Any], default_duration: int = 120) -> Dict[str, Any]:
    duration = int(row.get("duration_seconds") if row.get("duration_seconds") is not None else default_duration)
    elapsed_base = max(0, int(row.get("elapsed_seconds") or 0))
    timer_state = str(row.get("timer_state") or "Idle")
    timer_started_at = str(row.get("timer_started_at") or "")
    effective_elapsed = float(elapsed_base)
    if timer_state == "Running":
        started_dt = _parse_iso_utc(timer_started_at)
        if started_dt is not None:
            delta = max(0.0, (datetime.now(timezone.utc) - started_dt).total_seconds())
            effective_elapsed = min(float(duration), float(elapsed_base) + delta)
    remaining = max(0, math.ceil(float(duration) - effective_elapsed))
    return {
        "duration_seconds": duration,
        "elapsed_seconds": elapsed_base,
        "effective_elapsed_seconds": int(min(duration, round(effective_elapsed))),
        "remaining_seconds": remaining,
        "timer_state": timer_state,
        "timer_started_at": timer_started_at,
    }


def _broadcast_live_update(event_name: str, payload: Optional[Dict[str, Any]] = None) -> None:
    """Push a real-time notification via Supabase Realtime Broadcast API without blocking request latency."""
    supabase_url = (os.environ.get("SUPABASE_URL") or "").strip().rstrip("/")
    service_key = (os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
    if not supabase_url or not service_key:
        return

    body = {
        "messages": [
            {
                "topic": "karate_live_tournaments",
                "event": "live_update",
                "payload": {
                    "event": event_name,
                    "sent_at": _utc_now_iso(),
                    **(payload or {}),
                },
            }
        ]
    }
    headers = {
        "apikey": service_key,
        "Authorization": f"Bearer {service_key}",
        "Content-Type": "application/json",
    }

    def _send() -> None:
        try:
            with httpx.Client(timeout=2.5) as client:
                client.post(f"{supabase_url}/realtime/v1/api/broadcast", headers=headers, json=body)
        except Exception:
            pass

    threading.Thread(target=_send, daemon=True).start()


def _recompute_round_statuses(conn: sqlite3.Connection, tournament_id: int) -> None:
    rounds = conn.execute(
        "SELECT id FROM tournament_rounds WHERE tournament_id = ? ORDER BY round_number ASC",
        (tournament_id,),
    ).fetchall()
    for rnd in rounds:
        matches = conn.execute(
            "SELECT status FROM tournament_matches WHERE round_id = ?",
            (rnd["id"],),
        ).fetchall()
        if not matches:
            continue
        statuses = {m["status"] for m in matches}
        if statuses.issubset({"Completed", "Bye"}):
            new_status = "Completed"
        elif "Live" in statuses or "Paused" in statuses or "Completed" in statuses:
            new_status = "In Progress"
        else:
            new_status = "Pending"
        conn.execute(
            "UPDATE tournament_rounds SET status = ? WHERE id = ?",
            (new_status, rnd["id"]),
        )


def _assign_default_match_schedules(conn: sqlite3.Connection, tournament_id: int) -> None:
    """Assign sequential match_number, default scheduled_time, weight_category, and age_category."""
    rows = _dict_rows(
        conn.execute(
            """
            SELECT m.id, m.match_number, m.scheduled_time, m.weight_category, m.age_category,
                   tc.name AS category_name, tc.age_group AS category_age_group,
                   rs.age AS red_age, bs.age AS blue_age
            FROM tournament_matches m
            LEFT JOIN tournament_categories tc ON m.category_id = tc.id
            LEFT JOIN students rs ON m.red_student_id = rs.id
            LEFT JOIN students bs ON m.blue_student_id = bs.id
            WHERE m.tournament_id = ? AND m.is_bye = 0
            ORDER BY m.round_number ASC, COALESCE(m.category_id, 0) ASC, m.match_order ASC, m.id ASC
            """,
            (tournament_id,),
        ).fetchall()
    )
    used_nums = {int(r["match_number"]) for r in rows if int(r.get("match_number") or 0) > 0}
    next_num = 1
    for r in rows:
        m_num = int(r.get("match_number") or 0)
        if m_num <= 0:
            while next_num in used_nums:
                next_num += 1
            m_num = next_num
            used_nums.add(m_num)

        sched_time = (r.get("scheduled_time") or "").strip()
        if not sched_time:
            total_mins = 9 * 60 + (m_num - 1) * 10
            hh = (total_mins // 60) % 24
            mm = total_mins % 60
            sched_time = f"{hh:02d}:{mm:02d}"

        weight_cat = (r.get("weight_category") or "").strip() or "Open Weight"

        age_cat = (r.get("age_category") or "").strip()
        if not age_cat or age_cat == "Open Age":
            cat_age = (r.get("category_age_group") or "").strip()
            if cat_age and cat_age != "All Ages":
                age_cat = cat_age
            elif r.get("red_age") is not None:
                age_cat = _age_group_for(int(r["red_age"]))
            elif r.get("blue_age") is not None:
                age_cat = _age_group_for(int(r["blue_age"]))
            else:
                age_cat = age_cat or "Open Age"

        conn.execute(
            """
            UPDATE tournament_matches
            SET match_number = ?, scheduled_time = ?, weight_category = ?, age_category = ?
            WHERE id = ?
            """,
            (m_num, sched_time, weight_cat, age_cat, r["id"]),
        )


def recompute_leaderboard_and_history(conn: sqlite3.Connection) -> None:
    """Recompute persistent Weekly, Monthly, and Overall leaderboards and tournament history."""
    tournaments = _dict_rows(
        conn.execute(
            """
            SELECT t.*, s.name AS champion_name
            FROM tournaments t
            LEFT JOIN students s ON t.champion_student_id = s.id
            """
        ).fetchall()
    )
    t_by_id = {t["id"]: t for t in tournaments}

    # Sync tournament_history for all completed tournaments
    for t in tournaments:
        tid = t["id"]
        if t["status"] != "Completed" or not t["champion_student_id"]:
            conn.execute("DELETE FROM tournament_history WHERE tournament_id = ?", (tid,))
            continue

        part_count = conn.execute(
            "SELECT COUNT(*) AS c FROM tournament_participants WHERE tournament_id = ?",
            (tid,),
        ).fetchone()["c"]
        completed_count = conn.execute(
            "SELECT COUNT(*) AS c FROM tournament_matches WHERE tournament_id = ? AND status = 'Completed' AND is_bye = 0",
            (tid,),
        ).fetchone()["c"]

        # Runner-up is loser of the Final match (next_match_id IS NULL)
        final_match = conn.execute(
            """
            SELECT m.loser_student_id, s.name AS loser_name
            FROM tournament_matches m
            LEFT JOIN students s ON m.loser_student_id = s.id
            WHERE m.tournament_id = ? AND m.next_match_id IS NULL AND m.status = 'Completed'
            ORDER BY m.id DESC
            LIMIT 1
            """,
            (tid,),
        ).fetchone()
        runner_up_id = final_match["loser_student_id"] if final_match else None
        runner_up_name = (final_match["loser_name"] or "") if final_match else ""

        completed_at = t["updated_at"] or t["scheduled_date"]
        conn.execute(
            """
            INSERT INTO tournament_history (
                tournament_id, tournament_name, tournament_type, scheduled_date,
                participant_count, matches_completed, champion_student_id, champion_name,
                runner_up_student_id, runner_up_name, is_published, completed_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
            ON CONFLICT(tournament_id) DO UPDATE SET
                tournament_name = excluded.tournament_name,
                tournament_type = excluded.tournament_type,
                scheduled_date = excluded.scheduled_date,
                participant_count = excluded.participant_count,
                matches_completed = excluded.matches_completed,
                champion_student_id = excluded.champion_student_id,
                champion_name = excluded.champion_name,
                runner_up_student_id = excluded.runner_up_student_id,
                runner_up_name = excluded.runner_up_name,
                is_published = excluded.is_published,
                completed_at = excluded.completed_at,
                updated_at = datetime('now')
            """,
            (
                tid,
                t["name"],
                t["tournament_type"],
                t["scheduled_date"],
                int(part_count),
                int(completed_count),
                t["champion_student_id"],
                t["champion_name"] or "",
                runner_up_id,
                runner_up_name,
                int(t["is_published"]),
                completed_at,
            ),
        )

    # Clear and recompute tournament_leaderboard from published tournaments only
    conn.execute("DELETE FROM tournament_leaderboard")

    published_tids = {t["id"] for t in tournaments if int(t["is_published"]) == 1}
    if not published_tids:
        return

    stats: Dict[str, Dict[int, Dict[str, Any]]] = {
        "Weekly": {},
        "Monthly": {},
        "Overall": {},
    }

    def ensure_entry(bucket: str, sid: int) -> Dict[str, Any]:
        if sid not in stats[bucket]:
            stats[bucket][sid] = {
                "tournaments": set(),
                "championships_won": 0,
                "matches_played": 0,
                "matches_won": 0,
                "matches_lost": 0,
                "total_points_scored": 0,
                "last_win_date": "",
            }
        return stats[bucket][sid]

    # Count participation from published tournaments
    part_rows = conn.execute(
        """
        SELECT tp.tournament_id, tp.student_id, t.tournament_type
        FROM tournament_participants tp
        JOIN tournaments t ON tp.tournament_id = t.id
        WHERE t.is_published = 1
        """
    ).fetchall()
    for p in part_rows:
        ttype = p["tournament_type"]
        sid = p["student_id"]
        tid = p["tournament_id"]
        ensure_entry(ttype, sid)["tournaments"].add(tid)
        ensure_entry("Overall", sid)["tournaments"].add(tid)

    # Count category/tournament championships from published completed tournaments
    for t in tournaments:
        if int(t["is_published"]) != 1:
            continue
        ttype = t["tournament_type"]
        # Count category champions if categories have champions, else tournament champion
        cat_champs = conn.execute(
            """
            SELECT champion_student_id FROM tournament_categories
            WHERE tournament_id = ? AND champion_student_id IS NOT NULL
            """,
            (t["id"],),
        ).fetchall()
        champ_ids = [r["champion_student_id"] for r in cat_champs]
        if not champ_ids and t["champion_student_id"]:
            champ_ids = [t["champion_student_id"]]
        for cid in champ_ids:
            for b in (ttype, "Overall"):
                ent = ensure_entry(b, cid)
                ent["championships_won"] += 1
                if t["scheduled_date"] > ent["last_win_date"]:
                    ent["last_win_date"] = t["scheduled_date"]

    # Count non-bye completed match wins, losses & scored points
    match_rows = conn.execute(
        """
        SELECT m.tournament_id, m.red_student_id, m.blue_student_id,
               m.winner_student_id, m.loser_student_id,
               COALESCE(ms.red_score, 0) AS red_score,
               COALESCE(ms.blue_score, 0) AS blue_score,
               t.tournament_type, t.scheduled_date
        FROM tournament_matches m
        JOIN tournaments t ON m.tournament_id = t.id
        LEFT JOIN tournament_match_scores ms ON m.id = ms.match_id
        WHERE t.is_published = 1
          AND m.status = 'Completed'
          AND m.is_bye = 0
          AND m.winner_student_id IS NOT NULL
          AND m.loser_student_id IS NOT NULL
        """
    ).fetchall()

    for m in match_rows:
        ttype = m["tournament_type"]
        wid = m["winner_student_id"]
        lid = m["loser_student_id"]
        sdate = m["scheduled_date"]

        for b in (ttype, "Overall"):
            w_ent = ensure_entry(b, wid)
            w_ent["matches_played"] += 1
            w_ent["matches_won"] += 1
            if sdate > w_ent["last_win_date"]:
                w_ent["last_win_date"] = sdate

            l_ent = ensure_entry(b, lid)
            l_ent["matches_played"] += 1
            l_ent["matches_lost"] += 1

            if m["red_student_id"]:
                pts = int(m["red_score"] or 0)
                ensure_entry(b, m["red_student_id"])["total_points_scored"] += pts
            if m["blue_student_id"]:
                pts = int(m["blue_score"] or 0)
                ensure_entry(b, m["blue_student_id"])["total_points_scored"] += pts

    for b, bucket_map in stats.items():
        ranked: List[Tuple[int, Dict[str, Any], int]] = []
        for sid, ent in bucket_map.items():
            # Only rank students with at least 1 match or championship, or participated
            pts = ent["matches_won"] * 3 + ent["championships_won"] * 10
            ranked.append((sid, ent, pts))

        ranked.sort(
            key=lambda x: (
                -x[1]["championships_won"],
                -x[1]["matches_won"],
                -x[2],
                -x[1]["total_points_scored"],
                x[1]["matches_lost"],
                x[0],
            )
        )

        for idx, (sid, ent, pts) in enumerate(ranked, start=1):
            conn.execute(
                """
                INSERT INTO tournament_leaderboard (
                    student_id, tournament_type, tournaments_played, championships_won,
                    matches_played, matches_won, matches_lost, total_points_scored,
                    ranking_points, current_rank, last_win_date, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
                """,
                (
                    sid,
                    b,
                    len(ent["tournaments"]),
                    ent["championships_won"],
                    ent["matches_played"],
                    ent["matches_won"],
                    ent["matches_lost"],
                    ent["total_points_scored"],
                    pts,
                    idx,
                    ent["last_win_date"],
                ),
            )


def _generate_bracket_for_group(
    conn: sqlite3.Connection,
    tournament: Dict[str, Any],
    participants: List[Dict[str, Any]],
    category_id: Optional[int],
    pairing_mode: str,
    ordered_student_ids: Optional[List[int]],
    actor: Dict[str, Any],
) -> int:
    """Create a complete single-elimination bracket with bye handling and return match count."""
    tid = tournament["id"]
    n = len(participants)
    if n < 2:
        raise HTTPException(
            status_code=400,
            detail="At least 2 participants are required to generate a knockout bracket.",
        )

    # Clear existing rounds & matches for this scope (only if none are completed)
    if category_id is not None:
        done_count = conn.execute(
            "SELECT COUNT(*) AS c FROM tournament_matches WHERE tournament_id = ? AND category_id = ? AND status = 'Completed'",
            (tid, category_id),
        ).fetchone()["c"]
        if done_count > 0:
            raise HTTPException(
                status_code=400,
                detail="Cannot regenerate bracket after matches have been completed in this category.",
            )
        conn.execute(
            "UPDATE tournament_matches SET next_match_id = NULL WHERE tournament_id = ? AND category_id = ?",
            (tid, category_id),
        )
        conn.execute(
            "DELETE FROM tournament_matches WHERE tournament_id = ? AND category_id = ?",
            (tid, category_id),
        )
        conn.execute(
            "DELETE FROM tournament_rounds WHERE tournament_id = ? AND category_id = ?",
            (tid, category_id),
        )
    else:
        done_count = conn.execute(
            "SELECT COUNT(*) AS c FROM tournament_matches WHERE tournament_id = ? AND category_id IS NULL AND status = 'Completed'",
            (tid,),
        ).fetchone()["c"]
        if done_count > 0:
            raise HTTPException(
                status_code=400,
                detail="Cannot regenerate bracket after matches have been completed.",
            )
        conn.execute(
            "UPDATE tournament_matches SET next_match_id = NULL WHERE tournament_id = ? AND category_id IS NULL",
            (tid,),
        )
        conn.execute(
            "DELETE FROM tournament_matches WHERE tournament_id = ? AND category_id IS NULL",
            (tid,),
        )
        conn.execute(
            "DELETE FROM tournament_rounds WHERE tournament_id = ? AND category_id IS NULL",
            (tid,),
        )

    # Order participants
    ordered = list(participants)
    if pairing_mode == "manual" and ordered_student_ids:
        pos_map = {sid: idx for idx, sid in enumerate(ordered_student_ids)}
        ordered.sort(key=lambda p: (pos_map.get(p["student_id"], 999999), p["id"]))
    elif pairing_mode == "random":
        random.shuffle(ordered)
    else:
        ordered.sort(key=lambda p: (p["seed_order"], p["id"]))

    # Reset participant statuses & update seed_order
    for idx, p in enumerate(ordered, start=1):
        conn.execute(
            "UPDATE tournament_participants SET seed_order = ?, status = 'Active' WHERE id = ?",
            (idx, p["id"]),
        )

    bracket_size = 1 << (n - 1).bit_length()
    total_rounds = int(math.log2(bracket_size))
    r1_matches = bracket_size // 2
    num_byes = bracket_size - n

    lbl = _actor_label(actor)
    round_ids: Dict[int, int] = {}
    matches_by_round: Dict[int, List[int]] = {}

    # Create rounds from Final down or 1..total_rounds; create matches top-down from Final to Round 1 so next_match_id exists!
    for r in range(1, total_rounds + 1):
        cur = conn.execute(
            """
            INSERT INTO tournament_rounds (tournament_id, category_id, round_number, round_name, status)
            VALUES (?, ?, ?, ?, ?)
            """,
            (
                tid,
                category_id,
                r,
                _round_name(r, total_rounds),
                "In Progress" if r == 1 else "Pending",
            ),
        )
        round_ids[r] = cur.lastrowid

    # Create matches from Final (total_rounds) down to Round 1
    for r in range(total_rounds, 0, -1):
        num_m = bracket_size // (2 ** r)
        matches_by_round[r] = []
        next_ids = matches_by_round.get(r + 1, [])
        for m_idx in range(num_m):
            next_mid = next_ids[m_idx // 2] if next_ids else None
            next_corner = ("Red" if m_idx % 2 == 0 else "Blue") if next_mid else ""
            slot = f"R{r}-M{m_idx + 1}"
            cur = conn.execute(
                """
                INSERT INTO tournament_matches (
                    tournament_id, category_id, round_id, round_number, match_order,
                    bracket_slot, next_match_id, next_corner, status,
                    created_by_role, created_by_id, created_by_name,
                    updated_by_role, updated_by_id, updated_by_name
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Scheduled', ?, ?, ?, ?, ?, ?)
                """,
                (
                    tid,
                    category_id,
                    round_ids[r],
                    r,
                    m_idx,
                    slot,
                    next_mid,
                    next_corner,
                    actor["role"],
                    actor["id"],
                    lbl,
                    actor["role"],
                    actor["id"],
                    lbl,
                ),
            )
            mid = cur.lastrowid
            matches_by_round[r].append(mid)
            conn.execute(
                """
                INSERT INTO tournament_match_scores (match_id, duration_seconds)
                VALUES (?, ?)
                """,
                (mid, int(tournament["match_duration_seconds"])),
            )

    # Distribute byes evenly across Round 1 matches (prefer odd indices first so pairs stay balanced)
    all_r1_indices = list(range(r1_matches))
    bye_order_candidates = [i for i in all_r1_indices if i % 2 == 1] + [
        i for i in all_r1_indices if i % 2 == 0
    ]
    bye_indices = set(bye_order_candidates[:num_byes])

    # Fill Round 1 Red slots first, then Blue slots for non-bye matches
    r1_mids = matches_by_round[1]
    red_players = ordered[:r1_matches]
    blue_players = ordered[r1_matches:]
    blue_cursor = 0

    for m_idx, mid in enumerate(r1_mids):
        red_sid = red_players[m_idx]["student_id"]
        if m_idx in bye_indices:
            # Bye match: Red player automatically advances!
            conn.execute(
                """
                UPDATE tournament_matches
                SET red_student_id = ?, blue_student_id = NULL,
                    winner_student_id = ?, loser_student_id = NULL,
                    winner_corner = 'Red', win_reason = 'Bye',
                    is_bye = 1, status = 'Bye', confirmed_at = datetime('now')
                WHERE id = ?
                """,
                (red_sid, red_sid, mid),
            )
            m_row = conn.execute(
                "SELECT next_match_id, next_corner FROM tournament_matches WHERE id = ?",
                (mid,),
            ).fetchone()
            if m_row and m_row["next_match_id"]:
                col = "red_student_id" if m_row["next_corner"] == "Red" else "blue_student_id"
                conn.execute(
                    f"UPDATE tournament_matches SET {col} = ? WHERE id = ?",
                    (red_sid, m_row["next_match_id"]),
                )
        else:
            blue_sid = blue_players[blue_cursor]["student_id"]
            blue_cursor += 1
            conn.execute(
                """
                UPDATE tournament_matches
                SET red_student_id = ?, blue_student_id = ?
                WHERE id = ?
                """,
                (red_sid, blue_sid, mid),
            )

    if category_id is not None:
        conn.execute(
            "UPDATE tournament_categories SET status = 'Bracket Generated', champion_student_id = NULL WHERE id = ?",
            (category_id,),
        )

    _recompute_round_statuses(conn, tid)
    total_created = sum(len(v) for v in matches_by_round.values())
    return total_created


# ---------------- STUDENT PHOTO UPLOAD & PUBLIC MEDIA ----------------


@router.post("/api/uploads/student-photo")
def upload_student_photo(
    payload: StudentPhotoUpload,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, str]:
    raw_b64 = payload.content_base64.strip()
    if raw_b64.startswith("data:"):
        match = re.match(r"^data:image/(png|jpeg|jpg|webp);base64,(.+)$", raw_b64, re.IGNORECASE | re.DOTALL)
        if not match:
            raise HTTPException(status_code=400, detail="Unsupported image format. Use PNG, JPG, or WEBP.")
        ext = match.group(1).lower().replace("jpeg", "jpg")
        b64_data = match.group(2)
    else:
        ext = Path(payload.filename).suffix.lower().lstrip(".") or "png"
        if ext == "jpeg":
            ext = "jpg"
        if ext not in ("png", "jpg", "webp"):
            raise HTTPException(status_code=400, detail="Unsupported image extension. Use PNG, JPG, or WEBP.")
        b64_data = raw_b64

    try:
        decoded = base64.b64decode(b64_data, validate=True)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid base64 image payload.")

    if len(decoded) > 3 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Photo file must be under 3 MB.")

    fname = f"{uuid.uuid4().hex}.{ext}"
    mime_type = f"image/{'jpeg' if ext == 'jpg' else ext}"

    supabase_url = (os.environ.get("SUPABASE_URL") or "").strip().rstrip("/")
    service_key = (os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
    bucket = (os.environ.get("SUPABASE_STORAGE_BUCKET") or "student-photos").strip()

    storage_backend = "local"
    if supabase_url and service_key:
        headers = {
            "Authorization": f"Bearer {service_key}",
            "apikey": service_key,
        }
        try:
            with httpx.Client(timeout=15.0) as client:
                # Ensure public storage bucket exists (idempotent; Supabase returns HTTP 400/409 when already created)
                b_check = client.get(
                    f"{supabase_url}/storage/v1/bucket/{bucket}",
                    headers=headers,
                )
                if b_check.status_code != 200:
                    b_resp = client.post(
                        f"{supabase_url}/storage/v1/bucket",
                        headers={**headers, "Content-Type": "application/json"},
                        json={"id": bucket, "name": bucket, "public": True},
                    )
                    if b_resp.status_code not in (200, 201, 409) and "already exists" not in b_resp.text.lower():
                        raise HTTPException(
                            status_code=502,
                            detail=f"Supabase Storage bucket error ({b_resp.status_code}): {b_resp.text}",
                        )
                up_resp = client.post(
                    f"{supabase_url}/storage/v1/object/{bucket}/{fname}",
                    headers={**headers, "Content-Type": mime_type, "x-upsert": "true"},
                    content=decoded,
                )
                if up_resp.status_code not in (200, 201):
                    raise HTTPException(
                        status_code=502,
                        detail=f"Supabase Storage upload failed ({up_resp.status_code}): {up_resp.text}",
                    )
            photo_url = f"{supabase_url}/storage/v1/object/public/{bucket}/{fname}"
            storage_backend = "supabase"
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Supabase Storage connection error: {exc}")
    else:
        MEDIA_DIR.mkdir(parents=True, exist_ok=True)
        out_path = MEDIA_DIR / fname
        out_path.write_bytes(decoded)
        photo_url = f"/api/public/media/students/{fname}"

    if payload.student_id is not None:
        conn = get_connection()
        try:
            conn.execute(
                "UPDATE students SET photo_url = ?, updated_by_role = ?, updated_by_id = ?, updated_by_name = ? WHERE id = ?",
                (photo_url, actor["role"], actor["id"], _actor_label(actor), payload.student_id),
            )
            conn.commit()
        finally:
            conn.close()

    return {"photo_url": photo_url, "storage": storage_backend}


@router.get("/api/public/media/students/{filename}")
def get_student_photo(filename: str):
    if Path(filename).name != filename or ".." in filename:
        raise HTTPException(status_code=400, detail="Invalid filename.")
    target = MEDIA_DIR / filename
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=404, detail="Photo not found.")
    return FileResponse(str(target))


# ---------------- TOURNAMENT GLOBAL TYPE SETTINGS ----------------


@router.get("/api/tournaments/settings")
def get_tournament_settings(
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, bool]:
    conn = get_connection()
    try:
        return _get_tournament_settings_map(conn)
    finally:
        conn.close()


@router.put("/api/tournaments/settings")
def update_tournament_settings(
    payload: TournamentSettingsUpdate,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, bool]:
    conn = get_connection()
    try:
        conn.executemany(
            "INSERT OR REPLACE INTO academy_settings (key, value) VALUES (?, ?)",
            [
                ("weekly_tournament_enabled", "1" if payload.weekly_tournament_enabled else "0"),
                ("monthly_tournament_enabled", "1" if payload.monthly_tournament_enabled else "0"),
            ],
        )
        conn.commit()
        return _get_tournament_settings_map(conn)
    finally:
        conn.close()


# ---------------- TOURNAMENT CRUD & DETAIL ----------------


@router.get("/api/tournaments")
def list_tournaments(
    tournament_type: Optional[str] = Query(None),
    status: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        query = """
            SELECT t.*,
                   s.name AS champion_name,
                   s.student_code AS champion_code,
                   s.photo_url AS champion_photo,
                   (SELECT COUNT(*) FROM tournament_participants tp WHERE tp.tournament_id = t.id) AS participant_count,
                   (SELECT COUNT(*) FROM tournament_matches tm WHERE tm.tournament_id = t.id AND tm.is_bye = 0) AS total_matches,
                   (SELECT COUNT(*) FROM tournament_matches tm WHERE tm.tournament_id = t.id AND tm.is_bye = 0 AND tm.status = 'Completed') AS completed_matches
            FROM tournaments t
            LEFT JOIN students s ON t.champion_student_id = s.id
            WHERE 1=1
        """
        params: List[Any] = []
        if tournament_type and tournament_type in ("Weekly", "Monthly"):
            query += " AND t.tournament_type = ?"
            params.append(tournament_type)
        if status and status != "All":
            query += " AND t.status = ?"
            params.append(status)
        if search and search.strip():
            like = f"%{search.strip()}%"
            query += " AND (t.name LIKE ? OR COALESCE(s.name, '') LIKE ?)"
            params.extend([like, like])

        query += " ORDER BY t.scheduled_date DESC, t.id DESC"
        rows = _dict_rows(conn.execute(query, params).fetchall())
        for r in rows:
            r["is_enabled"] = bool(r["is_enabled"])
            r["is_published"] = bool(r["is_published"])
            r["use_senshu"] = bool(r["use_senshu"])
        return {
            "settings": _get_tournament_settings_map(conn),
            "tournaments": rows,
        }
    finally:
        conn.close()


@router.post("/api/tournaments", status_code=201)
def create_tournament(
    payload: TournamentCreate,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        t_settings = _get_tournament_settings_map(conn)
        if payload.tournament_type == "Weekly" and not t_settings["weekly_tournament_enabled"]:
            raise HTTPException(
                status_code=400,
                detail="Weekly Kumite Tournaments are currently disabled. Enable them first to create one.",
            )
        if payload.tournament_type == "Monthly" and not t_settings["monthly_tournament_enabled"]:
            raise HTTPException(
                status_code=400,
                detail="Monthly Kumite Tournaments are currently disabled. Enable them first to create one.",
            )

        lbl = _actor_label(actor)
        cur = conn.execute(
            """
            INSERT INTO tournaments (
                name, tournament_type, scheduled_date, pairing_mode,
                status, is_enabled, is_published, match_duration_seconds,
                winning_gap, max_penalties, use_senshu, notes,
                created_by_role, created_by_id, created_by_name,
                updated_by_role, updated_by_id, updated_by_name
            ) VALUES (?, ?, ?, ?, 'Draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                payload.name.strip(),
                payload.tournament_type,
                payload.scheduled_date,
                payload.pairing_mode,
                1 if payload.is_enabled else 0,
                1 if payload.is_published else 0,
                payload.match_duration_seconds,
                payload.winning_gap,
                payload.max_penalties,
                1 if payload.use_senshu else 0,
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
        return get_tournament_detail(cur.lastrowid, actor=actor)
    finally:
        conn.close()


@router.get("/api/tournaments/{tournament_id}")
def get_tournament_detail(
    tournament_id: int,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        t_row = conn.execute(
            """
            SELECT t.*, s.name AS champion_name, s.student_code AS champion_code, s.photo_url AS champion_photo
            FROM tournaments t
            LEFT JOIN students s ON t.champion_student_id = s.id
            WHERE t.id = ?
            """,
            (tournament_id,),
        ).fetchone()
        if not t_row:
            raise HTTPException(status_code=404, detail="Tournament not found.")
        t = dict(t_row)
        t["is_enabled"] = bool(t["is_enabled"])
        t["is_published"] = bool(t["is_published"])
        t["use_senshu"] = bool(t["use_senshu"])

        categories = _dict_rows(
            conn.execute(
                """
                SELECT tc.*, s.name AS champion_name
                FROM tournament_categories tc
                LEFT JOIN students s ON tc.champion_student_id = s.id
                WHERE tc.tournament_id = ?
                ORDER BY tc.id ASC
                """,
                (tournament_id,),
            ).fetchall()
        )

        participants = _dict_rows(
            conn.execute(
                """
                SELECT tp.*, s.student_code, s.name, s.age, s.gender AS student_gender,
                       s.belt_rank AS student_belt, s.photo_url, COALESCE(tc.name, 'Open Division') AS category_name
                FROM tournament_participants tp
                JOIN students s ON tp.student_id = s.id
                LEFT JOIN tournament_categories tc ON tp.category_id = tc.id
                WHERE tp.tournament_id = ?
                ORDER BY tp.seed_order ASC, tp.id ASC
                """,
                (tournament_id,),
            ).fetchall()
        )

        rounds = _dict_rows(
            conn.execute(
                """
                SELECT * FROM tournament_rounds
                WHERE tournament_id = ?
                ORDER BY COALESCE(category_id, 0) ASC, round_number ASC
                """,
                (tournament_id,),
            ).fetchall()
        )

        matches = _dict_rows(
            conn.execute(
                """
                SELECT m.*,
                       COALESCE(tr.round_name, '') AS round_name,
                       COALESCE(tc.name, 'Open Division') AS division_name,
                       rs.name AS red_name, rs.student_code AS red_code, rs.belt_rank AS red_belt, rs.photo_url AS red_photo, rs.age AS red_age,
                       bs.name AS blue_name, bs.student_code AS blue_code, bs.belt_rank AS blue_belt, bs.photo_url AS blue_photo, bs.age AS blue_age,
                       ws.name AS winner_name,
                       COALESCE(ms.red_score, 0) AS red_score,
                       COALESCE(ms.blue_score, 0) AS blue_score,
                       COALESCE(ms.red_yuko, 0) AS red_yuko,
                       COALESCE(ms.red_wazaari, 0) AS red_wazaari,
                       COALESCE(ms.red_ippon, 0) AS red_ippon,
                       COALESCE(ms.blue_yuko, 0) AS blue_yuko,
                       COALESCE(ms.blue_wazaari, 0) AS blue_wazaari,
                       COALESCE(ms.blue_ippon, 0) AS blue_ippon,
                       COALESCE(ms.red_penalties, 0) AS red_penalties,
                       COALESCE(ms.blue_penalties, 0) AS blue_penalties,
                       COALESCE(ms.senshu, 'None') AS senshu,
                       COALESCE(ms.duration_seconds, ?) AS duration_seconds,
                       COALESCE(ms.elapsed_seconds, 0) AS elapsed_seconds,
                       COALESCE(ms.timer_state, 'Idle') AS timer_state,
                       COALESCE(ms.timer_started_at, '') AS timer_started_at,
                       COALESCE(ms.notes, '') AS score_notes
                FROM tournament_matches m
                LEFT JOIN tournament_rounds tr ON m.round_id = tr.id
                LEFT JOIN tournament_categories tc ON m.category_id = tc.id
                LEFT JOIN students rs ON m.red_student_id = rs.id
                LEFT JOIN students bs ON m.blue_student_id = bs.id
                LEFT JOIN students ws ON m.winner_student_id = ws.id
                LEFT JOIN tournament_match_scores ms ON m.id = ms.match_id
                WHERE m.tournament_id = ?
                ORDER BY CASE WHEN COALESCE(m.match_number, 0) > 0 THEN m.match_number ELSE 999999 END ASC,
                         COALESCE(m.category_id, 0) ASC, m.round_number ASC, m.match_order ASC
                """,
                (t["match_duration_seconds"], tournament_id),
            ).fetchall()
        )
        for m_item in matches:
            clk = _compute_match_clock(m_item, int(t["match_duration_seconds"]))
            m_item["remaining_seconds"] = clk["remaining_seconds"]
            m_item["timer_state"] = clk["timer_state"]
            m_item["timer_started_at"] = clk["timer_started_at"]
            m_item["match_number"] = int(m_item.get("match_number") or 0)
            m_item["scheduled_time"] = m_item.get("scheduled_time") or ""
            m_item["weight_category"] = (m_item.get("weight_category") or "").strip() or "Open Weight"
            m_item["age_category"] = (m_item.get("age_category") or "").strip() or "Open Age"

        next_up_match = next(
            (
                m_item
                for m_item in matches
                if not m_item["is_bye"]
                and m_item["status"] == "Scheduled"
                and m_item.get("red_student_id")
                and m_item.get("blue_student_id")
            ),
            None,
        )

        results_log = _dict_rows(
            conn.execute(
                """
                SELECT r.*, ws.name AS winner_name, ls.name AS loser_name,
                       tm.bracket_slot, tr.round_name
                FROM tournament_match_results r
                LEFT JOIN students ws ON r.winner_student_id = ws.id
                LEFT JOIN students ls ON r.loser_student_id = ls.id
                LEFT JOIN tournament_matches tm ON r.match_id = tm.id
                LEFT JOIN tournament_rounds tr ON tm.round_id = tr.id
                WHERE r.tournament_id = ?
                ORDER BY r.id DESC
                """,
                (tournament_id,),
            ).fetchall()
        )

        return {
            "server_time": _utc_now_iso(),
            "tournament": t,
            "categories": categories,
            "participants": participants,
            "rounds": rounds,
            "matches": matches,
            "next_up_match": next_up_match,
            "results_log": results_log,
        }
    finally:
        conn.close()


@router.put("/api/tournaments/{tournament_id}")
def update_tournament(
    tournament_id: int,
    payload: TournamentUpdate,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        existing = conn.execute(
            "SELECT * FROM tournaments WHERE id = ?", (tournament_id,)
        ).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Tournament not found.")

        conn.execute(
            """
            UPDATE tournaments SET
                name = ?, tournament_type = ?, scheduled_date = ?, pairing_mode = ?,
                is_enabled = ?, is_published = ?, match_duration_seconds = ?,
                winning_gap = ?, max_penalties = ?, use_senshu = ?, notes = ?,
                updated_at = datetime('now'),
                updated_by_role = ?, updated_by_id = ?, updated_by_name = ?
            WHERE id = ?
            """,
            (
                payload.name.strip(),
                payload.tournament_type,
                payload.scheduled_date,
                payload.pairing_mode,
                1 if payload.is_enabled else 0,
                1 if payload.is_published else 0,
                payload.match_duration_seconds,
                payload.winning_gap,
                payload.max_penalties,
                1 if payload.use_senshu else 0,
                payload.notes.strip(),
                actor["role"],
                actor["id"],
                _actor_label(actor),
                tournament_id,
            ),
        )
        recompute_leaderboard_and_history(conn)
        conn.commit()
        return get_tournament_detail(tournament_id, actor=actor)
    finally:
        conn.close()


@router.put("/api/tournaments/{tournament_id}/publish")
def toggle_tournament_publish(
    tournament_id: int,
    payload: TournamentPublishUpdate,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        cur = conn.execute(
            """
            UPDATE tournaments SET is_published = ?, updated_at = datetime('now'),
                updated_by_role = ?, updated_by_id = ?, updated_by_name = ?
            WHERE id = ?
            """,
            (
                1 if payload.is_published else 0,
                actor["role"],
                actor["id"],
                _actor_label(actor),
                tournament_id,
            ),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Tournament not found.")
        recompute_leaderboard_and_history(conn)
        conn.commit()
        _broadcast_live_update("tournament_publish", {"tournament_id": tournament_id})
        return {"id": tournament_id, "is_published": payload.is_published}
    finally:
        conn.close()


@router.put("/api/tournaments/{tournament_id}/enable")
def toggle_tournament_enable(
    tournament_id: int,
    payload: TournamentEnableUpdate,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        cur = conn.execute(
            """
            UPDATE tournaments SET is_enabled = ?, updated_at = datetime('now'),
                updated_by_role = ?, updated_by_id = ?, updated_by_name = ?
            WHERE id = ?
            """,
            (
                1 if payload.is_enabled else 0,
                actor["role"],
                actor["id"],
                _actor_label(actor),
                tournament_id,
            ),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Tournament not found.")
        conn.commit()
        _broadcast_live_update("tournament_enable", {"tournament_id": tournament_id})
        return {"id": tournament_id, "is_enabled": payload.is_enabled}
    finally:
        conn.close()


@router.post("/api/tournaments/{tournament_id}/start")
def start_tournament(
    tournament_id: int,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    """Activate tournament and put the first ready match live for immediate homepage scoreboard display."""
    conn = get_connection()
    try:
        t = conn.execute("SELECT * FROM tournaments WHERE id = ?", (tournament_id,)).fetchone()
        if not t:
            raise HTTPException(status_code=404, detail="Tournament not found.")
        if not bool(t["is_enabled"]):
            raise HTTPException(status_code=400, detail="Enable this tournament before starting it.")
        if t["status"] == "Completed":
            raise HTTPException(status_code=400, detail="Tournament is already completed.")

        total_bouts = conn.execute(
            "SELECT COUNT(*) AS c FROM tournament_matches WHERE tournament_id = ? AND is_bye = 0",
            (tournament_id,),
        ).fetchone()["c"]
        if total_bouts == 0:
            raise HTTPException(
                status_code=400,
                detail="Generate the knockout bracket before starting the tournament.",
            )

        lbl = _actor_label(actor)
        now_iso = _utc_now_iso()
        conn.execute(
            """
            UPDATE tournaments
            SET status = 'Active', is_published = 1, updated_at = datetime('now'),
                updated_by_role = ?, updated_by_id = ?, updated_by_name = ?
            WHERE id = ?
            """,
            (actor["role"], actor["id"], lbl, tournament_id),
        )

        # Ensure a match is Live/Paused so homepage live scoreboard appears right away
        active_match = conn.execute(
            """
            SELECT id FROM tournament_matches
            WHERE tournament_id = ? AND is_bye = 0 AND status IN ('Live', 'Paused')
            ORDER BY round_number ASC, match_order ASC
            LIMIT 1
            """,
            (tournament_id,),
        ).fetchone()
        started_match_id = active_match["id"] if active_match else None

        if not active_match:
            first_ready = conn.execute(
                """
                SELECT id FROM tournament_matches
                WHERE tournament_id = ? AND is_bye = 0 AND status = 'Scheduled'
                  AND red_student_id IS NOT NULL AND blue_student_id IS NOT NULL
                ORDER BY round_number ASC, match_order ASC
                LIMIT 1
                """,
                (tournament_id,),
            ).fetchone()
            if first_ready:
                started_match_id = first_ready["id"]
                conn.execute(
                    """
                    UPDATE tournament_matches
                    SET status = 'Live', started_at = ?, paused_at = '',
                        updated_by_role = ?, updated_by_id = ?, updated_by_name = ?
                    WHERE id = ?
                    """,
                    (now_iso, actor["role"], actor["id"], lbl, started_match_id),
                )
                conn.execute(
                    """
                    INSERT INTO tournament_match_scores (match_id, duration_seconds, timer_state)
                    VALUES (?, ?, 'Idle')
                    ON CONFLICT(match_id) DO NOTHING
                    """,
                    (started_match_id, int(t["match_duration_seconds"] or 120)),
                )

        _assign_default_match_schedules(conn, tournament_id)
        _recompute_round_statuses(conn, tournament_id)
        conn.commit()
        _broadcast_live_update(
            "tournament_started",
            {"tournament_id": tournament_id, "match_id": started_match_id},
        )
        detail = get_tournament_detail(tournament_id, actor=actor)
        detail["started_match_id"] = started_match_id
        return detail
    finally:
        conn.close()


@router.delete("/api/tournaments/{tournament_id}")
def delete_tournament(
    tournament_id: int,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, str]:
    conn = get_connection()
    try:
        conn.execute(
            "UPDATE tournament_matches SET next_match_id = NULL WHERE tournament_id = ?",
            (tournament_id,),
        )
        cur = conn.execute("DELETE FROM tournaments WHERE id = ?", (tournament_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Tournament not found.")
        recompute_leaderboard_and_history(conn)
        conn.commit()
        return {"message": "Tournament deleted"}
    finally:
        conn.close()


# ---------------- CATEGORIES & PARTICIPANTS ----------------


@router.post("/api/tournaments/{tournament_id}/categories", status_code=201)
def create_tournament_category(
    tournament_id: int,
    payload: TournamentCategoryCreate,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        t = conn.execute("SELECT id FROM tournaments WHERE id = ?", (tournament_id,)).fetchone()
        if not t:
            raise HTTPException(status_code=404, detail="Tournament not found.")
        cur = conn.execute(
            """
            INSERT INTO tournament_categories (
                tournament_id, name, age_group, min_age, max_age, gender, belt_group
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                tournament_id,
                payload.name.strip(),
                payload.age_group.strip(),
                payload.min_age,
                payload.max_age,
                payload.gender,
                payload.belt_group.strip(),
            ),
        )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM tournament_categories WHERE id = ?", (cur.lastrowid,)
        ).fetchone()
        return dict(row)
    finally:
        conn.close()


@router.post("/api/tournaments/{tournament_id}/auto-categorize")
def auto_categorize_participants(
    tournament_id: int,
    group_by: str = Query("age_gender_belt"),
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    """Automatically organize registered participants into age, gender, and belt categories."""
    conn = get_connection()
    try:
        done = conn.execute(
            "SELECT COUNT(*) AS c FROM tournament_matches WHERE tournament_id = ? AND status = 'Completed'",
            (tournament_id,),
        ).fetchone()["c"]
        if done > 0:
            raise HTTPException(
                status_code=400,
                detail="Cannot re-categorize participants after matches have started completing.",
            )

        parts = _dict_rows(
            conn.execute(
                """
                SELECT tp.id, s.age, s.gender, s.belt_rank
                FROM tournament_participants tp
                JOIN students s ON tp.student_id = s.id
                WHERE tp.tournament_id = ?
                """,
                (tournament_id,),
            ).fetchall()
        )
        if not parts:
            raise HTTPException(status_code=400, detail="Register participants first before categorizing.")

        # Reset old unstarted bracket & categories
        conn.execute(
            "UPDATE tournament_matches SET next_match_id = NULL WHERE tournament_id = ?",
            (tournament_id,),
        )
        conn.execute("DELETE FROM tournament_matches WHERE tournament_id = ?", (tournament_id,))
        conn.execute("DELETE FROM tournament_rounds WHERE tournament_id = ?", (tournament_id,))
        conn.execute("UPDATE tournament_participants SET category_id = NULL WHERE tournament_id = ?", (tournament_id,))
        conn.execute("DELETE FROM tournament_categories WHERE tournament_id = ?", (tournament_id,))

        cat_cache: Dict[str, int] = {}
        for p in parts:
            ag = _age_group_for(int(p["age"]))
            gen = p["gender"]
            belt = p["belt_rank"] or "White Belt"
            if group_by == "age_only":
                key = ag
                cname = ag
                c_gender = "All"
                c_belt = "All Belts"
            elif group_by == "age_gender":
                key = f"{ag}|{gen}"
                cname = f"{ag} • {gen}"
                c_gender = gen
                c_belt = "All Belts"
            else:
                key = f"{ag}|{gen}|{belt}"
                cname = f"{ag} • {gen} • {belt}"
                c_gender = gen
                c_belt = belt

            if key not in cat_cache:
                cur = conn.execute(
                    """
                    INSERT INTO tournament_categories (
                        tournament_id, name, age_group, gender, belt_group
                    ) VALUES (?, ?, ?, ?, ?)
                    """,
                    (tournament_id, cname, ag, c_gender, c_belt),
                )
                cat_cache[key] = cur.lastrowid

            conn.execute(
                "UPDATE tournament_participants SET category_id = ?, age_group = ?, gender = ?, belt_rank = ? WHERE id = ?",
                (cat_cache[key], ag, gen, belt, p["id"]),
            )

        conn.commit()
        return {"categories_created": len(cat_cache), "participants_grouped": len(parts)}
    finally:
        conn.close()


@router.delete("/api/tournaments/categories/{category_id}")
def delete_tournament_category(
    category_id: int,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, str]:
    conn = get_connection()
    try:
        conn.execute(
            "UPDATE tournament_participants SET category_id = NULL WHERE category_id = ?",
            (category_id,),
        )
        cur = conn.execute("DELETE FROM tournament_categories WHERE id = ?", (category_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Category not found.")
        conn.commit()
        return {"message": "Category deleted"}
    finally:
        conn.close()


@router.post("/api/tournaments/{tournament_id}/participants", status_code=201)
def register_participants(
    tournament_id: int,
    payload: TournamentRegisterParticipants,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        t = conn.execute("SELECT * FROM tournaments WHERE id = ?", (tournament_id,)).fetchone()
        if not t:
            raise HTTPException(status_code=404, detail="Tournament not found.")

        if payload.select_all_eligible:
            q = "SELECT * FROM students WHERE status = 'Active'"
            params: List[Any] = []
            if payload.min_age is not None:
                q += " AND age >= ?"
                params.append(payload.min_age)
            if payload.max_age is not None:
                q += " AND age <= ?"
                params.append(payload.max_age)
            if payload.gender and payload.gender != "All":
                q += " AND gender = ?"
                params.append(payload.gender)
            if payload.belt_rank and payload.belt_rank != "All Belts":
                q += " AND belt_rank = ?"
                params.append(payload.belt_rank)
            eligible = _dict_rows(conn.execute(q, params).fetchall())
        else:
            if not payload.student_ids:
                raise HTTPException(status_code=400, detail="Select at least one registered student.")
            placeholders = ",".join("?" for _ in payload.student_ids)
            eligible = _dict_rows(
                conn.execute(
                    f"SELECT * FROM students WHERE id IN ({placeholders}) AND status = 'Active'",
                    list(payload.student_ids),
                ).fetchall()
            )

        if not eligible:
            raise HTTPException(status_code=400, detail="No eligible active students matched your selection.")

        existing_sids = {
            r["student_id"]
            for r in conn.execute(
                "SELECT student_id FROM tournament_participants WHERE tournament_id = ?",
                (tournament_id,),
            ).fetchall()
        }
        max_seed_row = conn.execute(
            "SELECT COALESCE(MAX(seed_order), 0) AS m FROM tournament_participants WHERE tournament_id = ?",
            (tournament_id,),
        ).fetchone()
        next_seed = int(max_seed_row["m"] or 0) + 1

        lbl = _actor_label(actor)
        added = 0
        duplicates = []
        for s in eligible:
            if s["id"] in existing_sids:
                duplicates.append(s["name"])
                continue
            conn.execute(
                """
                INSERT INTO tournament_participants (
                    tournament_id, category_id, student_id, seed_order, status,
                    age_group, gender, belt_rank,
                    created_by_role, created_by_id, created_by_name,
                    updated_by_role, updated_by_id, updated_by_name
                ) VALUES (?, ?, ?, ?, 'Active', ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    tournament_id,
                    payload.category_id,
                    s["id"],
                    next_seed,
                    _age_group_for(int(s["age"])),
                    s["gender"],
                    s["belt_rank"],
                    actor["role"],
                    actor["id"],
                    lbl,
                    actor["role"],
                    actor["id"],
                    lbl,
                ),
            )
            existing_sids.add(s["id"])
            next_seed += 1
            added += 1

        if added == 0 and duplicates and not payload.select_all_eligible:
            raise HTTPException(
                status_code=400,
                detail=f"Duplicate registration prevented: {', '.join(duplicates)} already registered.",
            )

        conn.commit()
        return {
            "added": added,
            "skipped_duplicates": duplicates,
        }
    finally:
        conn.close()


@router.delete("/api/tournaments/{tournament_id}/participants/{participant_id}")
def remove_participant(
    tournament_id: int,
    participant_id: int,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, str]:
    conn = get_connection()
    try:
        p = conn.execute(
            "SELECT * FROM tournament_participants WHERE id = ? AND tournament_id = ?",
            (participant_id, tournament_id),
        ).fetchone()
        if not p:
            raise HTTPException(status_code=404, detail="Participant not found.")

        in_played_match = conn.execute(
            """
            SELECT COUNT(*) AS c FROM tournament_matches
            WHERE tournament_id = ? AND status = 'Completed'
              AND (red_student_id = ? OR blue_student_id = ?)
            """,
            (tournament_id, p["student_id"], p["student_id"]),
        ).fetchone()["c"]
        if in_played_match > 0:
            raise HTTPException(
                status_code=400,
                detail="Cannot remove a participant who has already completed a match.",
            )

        conn.execute("DELETE FROM tournament_participants WHERE id = ?", (participant_id,))
        conn.commit()
        return {"message": "Participant removed"}
    finally:
        conn.close()


# ---------------- KNOCKOUT BRACKET GENERATION & MANUAL PAIRINGS ----------------


@router.post("/api/tournaments/{tournament_id}/generate-bracket")
def generate_knockout_bracket(
    tournament_id: int,
    payload: TournamentGenerateBracket,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        t_row = conn.execute(
            "SELECT * FROM tournaments WHERE id = ?", (tournament_id,)
        ).fetchone()
        if not t_row:
            raise HTTPException(status_code=404, detail="Tournament not found.")
        t = dict(t_row)

        if not bool(t["is_enabled"]):
            raise HTTPException(
                status_code=400,
                detail="This tournament is disabled. Enable it before generating brackets.",
            )

        conn.execute(
            "UPDATE tournaments SET pairing_mode = ? WHERE id = ?",
            (payload.pairing_mode, tournament_id),
        )

        total_matches = 0
        if payload.category_id is not None:
            parts = _dict_rows(
                conn.execute(
                    "SELECT * FROM tournament_participants WHERE tournament_id = ? AND category_id = ?",
                    (tournament_id, payload.category_id),
                ).fetchall()
            )
            total_matches = _generate_bracket_for_group(
                conn,
                t,
                parts,
                payload.category_id,
                payload.pairing_mode,
                payload.ordered_student_ids,
                actor,
            )
        else:
            cats = _dict_rows(
                conn.execute(
                    "SELECT * FROM tournament_categories WHERE tournament_id = ?",
                    (tournament_id,),
                ).fetchall()
            )
            uncat_parts = _dict_rows(
                conn.execute(
                    "SELECT * FROM tournament_participants WHERE tournament_id = ? AND category_id IS NULL",
                    (tournament_id,),
                ).fetchall()
            )

            if cats and not uncat_parts:
                # Generate per category with >= 2 participants
                generated_any = False
                for c in cats:
                    c_parts = _dict_rows(
                        conn.execute(
                            "SELECT * FROM tournament_participants WHERE tournament_id = ? AND category_id = ?",
                            (tournament_id, c["id"]),
                        ).fetchall()
                    )
                    if len(c_parts) >= 2:
                        total_matches += _generate_bracket_for_group(
                            conn,
                            t,
                            c_parts,
                            c["id"],
                            payload.pairing_mode,
                            None,
                            actor,
                        )
                        generated_any = True
                if not generated_any:
                    raise HTTPException(
                        status_code=400,
                        detail="Need at least 2 participants in a category to generate a knockout bracket.",
                    )
            else:
                all_parts = _dict_rows(
                    conn.execute(
                        "SELECT * FROM tournament_participants WHERE tournament_id = ?",
                        (tournament_id,),
                    ).fetchall()
                )
                total_matches = _generate_bracket_for_group(
                    conn,
                    t,
                    all_parts,
                    None,
                    payload.pairing_mode,
                    payload.ordered_student_ids,
                    actor,
                )

        conn.execute(
            """
            UPDATE tournaments SET status = 'Active', champion_student_id = NULL,
                updated_at = datetime('now'),
                updated_by_role = ?, updated_by_id = ?, updated_by_name = ?
            WHERE id = ?
            """,
            (actor["role"], actor["id"], _actor_label(actor), tournament_id),
        )
        _assign_default_match_schedules(conn, tournament_id)
        conn.commit()
        return {"matches_generated": total_matches}
    finally:
        conn.close()


@router.put("/api/tournaments/{tournament_id}/pairings")
def update_manual_pairings(
    tournament_id: int,
    payload: TournamentPairingsUpdate,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, str]:
    """Allow Admin to manually arrange Round 1 match pairings before Round 1 matches complete."""
    conn = get_connection()
    try:
        completed_any = conn.execute(
            "SELECT COUNT(*) AS c FROM tournament_matches WHERE tournament_id = ? AND status = 'Completed'",
            (tournament_id,),
        ).fetchone()["c"]
        if completed_any > 0:
            raise HTTPException(
                status_code=400,
                detail="Manual pairing arrangement is locked once matches have been completed.",
            )

        # Validate no duplicate student across Round 1 submitted pairings
        seen_students = set()
        for item in payload.pairings:
            if item.red_student_id and item.blue_student_id and item.red_student_id == item.blue_student_id:
                raise HTTPException(status_code=400, detail="A student cannot face themselves in a match.")
            for sid in (item.red_student_id, item.blue_student_id):
                if sid is not None:
                    if sid in seen_students:
                        raise HTTPException(
                            status_code=400,
                            detail="Each participant can appear in only one Round 1 pairing.",
                        )
                    seen_students.add(sid)

        # Clear Round 2+ auto-advanced slots first before applying updated Round 1 pairings
        conn.execute(
            """
            UPDATE tournament_matches
            SET red_student_id = NULL, blue_student_id = NULL,
                winner_student_id = NULL, winner_corner = 'None'
            WHERE tournament_id = ? AND round_number > 1
            """,
            (tournament_id,),
        )

        for item in payload.pairings:
            m = conn.execute(
                "SELECT * FROM tournament_matches WHERE id = ? AND tournament_id = ? AND round_number = 1",
                (item.match_id, tournament_id),
            ).fetchone()
            if not m:
                raise HTTPException(status_code=404, detail=f"Round 1 match #{item.match_id} not found.")

            red_sid = item.red_student_id
            blue_sid = item.blue_student_id
            # If only Blue is populated, shift to Red for clean Bye representation
            if red_sid is None and blue_sid is not None:
                red_sid, blue_sid = blue_sid, None

            if red_sid is not None and blue_sid is None:
                # Automatic Bye
                conn.execute(
                    """
                    UPDATE tournament_matches
                    SET red_student_id = ?, blue_student_id = NULL,
                        winner_student_id = ?, loser_student_id = NULL,
                        winner_corner = 'Red', win_reason = 'Bye',
                        is_bye = 1, status = 'Bye', confirmed_at = datetime('now')
                    WHERE id = ?
                    """,
                    (red_sid, red_sid, item.match_id),
                )
                if m["next_match_id"]:
                    col = "red_student_id" if m["next_corner"] == "Red" else "blue_student_id"
                    conn.execute(
                        f"UPDATE tournament_matches SET {col} = ? WHERE id = ?",
                        (red_sid, m["next_match_id"]),
                    )
            else:
                conn.execute(
                    """
                    UPDATE tournament_matches
                    SET red_student_id = ?, blue_student_id = ?,
                        winner_student_id = NULL, loser_student_id = NULL,
                        winner_corner = 'None', win_reason = '',
                        is_bye = 0, status = 'Scheduled', confirmed_at = ''
                    WHERE id = ?
                    """,
                    (red_sid, blue_sid, item.match_id),
                )

        conn.execute(
            "UPDATE tournaments SET pairing_mode = 'manual', updated_at = datetime('now') WHERE id = ?",
            (tournament_id,),
        )
        _assign_default_match_schedules(conn, tournament_id)
        _recompute_round_statuses(conn, tournament_id)
        conn.commit()
        return {"message": "Manual pairings updated"}
    finally:
        conn.close()


# ---------------- MATCH SCORING, CONFIRMATION & CORRECTION ----------------


def _upsert_match_scores(
    conn: sqlite3.Connection, match_id: int, payload: TournamentMatchScoreUpdate
) -> None:
    timer_state = getattr(payload, "timer_state", None)
    now_iso = _utc_now_iso()
    existing = conn.execute(
        "SELECT timer_state, timer_started_at FROM tournament_match_scores WHERE match_id = ?",
        (match_id,),
    ).fetchone()

    resolved_state = timer_state or (existing["timer_state"] if existing and existing["timer_state"] else "Idle")
    if resolved_state == "Running":
        if existing and existing["timer_state"] == "Running" and existing["timer_started_at"] and timer_state is None:
            resolved_started = existing["timer_started_at"]
        else:
            resolved_started = now_iso
    else:
        resolved_started = ""

    conn.execute(
        """
        INSERT INTO tournament_match_scores (
            match_id, red_score, blue_score, red_yuko, red_wazaari, red_ippon,
            blue_yuko, blue_wazaari, blue_ippon, red_penalties, blue_penalties,
            senshu, duration_seconds, elapsed_seconds, timer_state, timer_started_at,
            notes, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(match_id) DO UPDATE SET
            red_score = excluded.red_score,
            blue_score = excluded.blue_score,
            red_yuko = excluded.red_yuko,
            red_wazaari = excluded.red_wazaari,
            red_ippon = excluded.red_ippon,
            blue_yuko = excluded.blue_yuko,
            blue_wazaari = excluded.blue_wazaari,
            blue_ippon = excluded.blue_ippon,
            red_penalties = excluded.red_penalties,
            blue_penalties = excluded.blue_penalties,
            senshu = excluded.senshu,
            duration_seconds = excluded.duration_seconds,
            elapsed_seconds = excluded.elapsed_seconds,
            timer_state = excluded.timer_state,
            timer_started_at = excluded.timer_started_at,
            notes = excluded.notes,
            updated_at = datetime('now')
        """,
        (
            match_id,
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
            resolved_state,
            resolved_started,
            payload.notes.strip(),
        ),
    )


def _sync_tournament_completion(conn: sqlite3.Connection, tournament_id: int) -> None:
    """Check category & tournament completion and set champion when finals finish."""
    cats = conn.execute(
        """
        SELECT tc.id FROM tournament_categories tc
        WHERE tc.tournament_id = ?
          AND EXISTS (
              SELECT 1 FROM tournament_matches tm
              WHERE tm.tournament_id = ? AND tm.category_id = tc.id
          )
        """,
        (tournament_id, tournament_id),
    ).fetchall()

    if cats:
        all_cats_done = True
        last_champ_id = None
        for c in cats:
            fin = conn.execute(
                """
                SELECT winner_student_id, status FROM tournament_matches
                WHERE tournament_id = ? AND category_id = ? AND next_match_id IS NULL
                ORDER BY round_number DESC, id DESC
                LIMIT 1
                """,
                (tournament_id, c["id"]),
            ).fetchone()
            if fin and fin["status"] == "Completed" and fin["winner_student_id"]:
                conn.execute(
                    "UPDATE tournament_categories SET status = 'Completed', champion_student_id = ? WHERE id = ?",
                    (fin["winner_student_id"], c["id"]),
                )
                last_champ_id = fin["winner_student_id"]
            else:
                all_cats_done = False

        if all_cats_done and last_champ_id:
            conn.execute(
                "UPDATE tournaments SET status = 'Completed', champion_student_id = ?, updated_at = datetime('now') WHERE id = ?",
                (last_champ_id, tournament_id),
            )
        else:
            conn.execute(
                "UPDATE tournaments SET status = 'Active', champion_student_id = NULL, updated_at = datetime('now') WHERE id = ?",
                (tournament_id,),
            )
    else:
        fin = conn.execute(
            """
            SELECT winner_student_id, status FROM tournament_matches
            WHERE tournament_id = ? AND category_id IS NULL AND next_match_id IS NULL
            ORDER BY round_number DESC, id DESC
            LIMIT 1
            """,
            (tournament_id,),
        ).fetchone()
        if fin and fin["status"] == "Completed" and fin["winner_student_id"]:
            conn.execute(
                "UPDATE tournaments SET status = 'Completed', champion_student_id = ?, updated_at = datetime('now') WHERE id = ?",
                (fin["winner_student_id"], tournament_id),
            )
        else:
            conn.execute(
                "UPDATE tournaments SET status = 'Active', champion_student_id = NULL, updated_at = datetime('now') WHERE id = ?",
                (tournament_id,),
            )


def _resolve_next_match(
    conn: sqlite3.Connection, m: sqlite3.Row
) -> Tuple[Optional[sqlite3.Row], str]:
    """Identify the exact next-round match and target slot ('Red' or 'Blue') from bracket position."""
    expected_corner = m["next_corner"] if m["next_corner"] in ("Red", "Blue") else (
        "Red" if int(m["match_order"]) % 2 == 0 else "Blue"
    )
    if m["next_match_id"]:
        nxt = conn.execute(
            """
            SELECT m.*, tr.round_name
            FROM tournament_matches m
            LEFT JOIN tournament_rounds tr ON m.round_id = tr.id
            WHERE m.id = ? AND m.tournament_id = ?
            """,
            (m["next_match_id"], m["tournament_id"]),
        ).fetchone()
        if nxt:
            return nxt, expected_corner

    # Fallback lookup by exact bracket topology (prevents orphaned or duplicate rounds)
    target_round = int(m["round_number"]) + 1
    target_order = int(m["match_order"]) // 2
    if m["category_id"] is not None:
        nxt = conn.execute(
            """
            SELECT m.*, tr.round_name
            FROM tournament_matches m
            LEFT JOIN tournament_rounds tr ON m.round_id = tr.id
            WHERE m.tournament_id = ? AND m.category_id = ?
              AND m.round_number = ? AND m.match_order = ?
            LIMIT 1
            """,
            (m["tournament_id"], m["category_id"], target_round, target_order),
        ).fetchone()
    else:
        nxt = conn.execute(
            """
            SELECT m.*, tr.round_name
            FROM tournament_matches m
            LEFT JOIN tournament_rounds tr ON m.round_id = tr.id
            WHERE m.tournament_id = ? AND m.category_id IS NULL
              AND m.round_number = ? AND m.match_order = ?
            LIMIT 1
            """,
            (m["tournament_id"], target_round, target_order),
        ).fetchone()

    if nxt:
        conn.execute(
            "UPDATE tournament_matches SET next_match_id = ?, next_corner = ? WHERE id = ?",
            (nxt["id"], expected_corner, m["id"]),
        )
        return nxt, expected_corner

    return None, ""


def _determine_match_winner(
    payload: TournamentMatchConfirm, tournament_row: sqlite3.Row
) -> Tuple[str, str]:
    """Automatically determine official winner corner & reason from scores, penalties, and rules."""
    max_pen = int(tournament_row["max_penalties"] or 4)
    use_senshu = bool(tournament_row["use_senshu"])
    winning_gap = int(tournament_row["winning_gap"] or 0)

    kiken = getattr(payload, "kiken_corner", "None") or "None"
    hantei = getattr(payload, "hantei_winner", "None") or "None"

    computed_corner: Optional[str] = None
    auto_reason: str = payload.win_reason.strip() or "Points"

    if kiken == "Red":
        computed_corner, auto_reason = "Blue", "Kiken (Red Forfeit)"
    elif kiken == "Blue":
        computed_corner, auto_reason = "Red", "Kiken (Blue Forfeit)"
    elif payload.red_penalties >= max_pen and payload.blue_penalties < max_pen:
        computed_corner, auto_reason = "Blue", "Hansoku (Red Disqualified)"
    elif payload.blue_penalties >= max_pen and payload.red_penalties < max_pen:
        computed_corner, auto_reason = "Red", "Hansoku (Blue Disqualified)"
    elif payload.red_score > payload.blue_score:
        computed_corner = "Red"
        if winning_gap > 0 and payload.red_score - payload.blue_score >= winning_gap:
            auto_reason = f"Winning Gap ({winning_gap} pts)"
        else:
            auto_reason = payload.win_reason.strip() or "Points"
    elif payload.blue_score > payload.red_score:
        computed_corner = "Blue"
        if winning_gap > 0 and payload.blue_score - payload.red_score >= winning_gap:
            auto_reason = f"Winning Gap ({winning_gap} pts)"
        else:
            auto_reason = payload.win_reason.strip() or "Points"
    elif use_senshu and payload.senshu in ("Red", "Blue"):
        computed_corner, auto_reason = payload.senshu, "Senshu (First Point Advantage)"
    elif hantei in ("Red", "Blue"):
        computed_corner, auto_reason = hantei, "Hantei (Referees' Decision)"

    if payload.winner_corner in ("Red", "Blue"):
        # Guard against contradicting deterministic rules unless Hantei/custom tie break
        if computed_corner and payload.winner_corner != computed_corner:
            raise HTTPException(
                status_code=400,
                detail=f"Submitted winner ({payload.winner_corner}) does not match official match score/rules ({computed_corner} wins).",
            )
        final_corner = payload.winner_corner
        final_reason = payload.win_reason.strip() or auto_reason
    elif computed_corner:
        final_corner = computed_corner
        final_reason = auto_reason
    else:
        raise HTTPException(
            status_code=400,
            detail="Match score is tied without Senshu or Hantei decision. Determine a winner to advance.",
        )

    return final_corner, final_reason


@router.put("/api/tournaments/matches/{match_id}/score")
def save_live_match_score(
    match_id: int,
    payload: TournamentMatchScoreUpdate,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        m = conn.execute("SELECT * FROM tournament_matches WHERE id = ?", (match_id,)).fetchone()
        if not m:
            raise HTTPException(status_code=404, detail="Match not found.")
        if m["status"] == "Bye":
            raise HTTPException(status_code=400, detail="Cannot score a Bye slot.")
        _upsert_match_scores(conn, match_id, payload)
        lbl = _actor_label(actor)
        if m["status"] == "Scheduled":
            conn.execute(
                """
                UPDATE tournament_matches
                SET status = 'Live', started_at = COALESCE(NULLIF(started_at, ''), ?),
                    updated_by_role = ?, updated_by_id = ?, updated_by_name = ?
                WHERE id = ?
                """,
                (_utc_now_iso(), actor["role"], actor["id"], lbl, match_id),
            )
            conn.execute(
                "UPDATE tournaments SET status = 'Active', updated_at = datetime('now') WHERE id = ? AND status = 'Draft'",
                (m["tournament_id"],),
            )
            _recompute_round_statuses(conn, m["tournament_id"])
        conn.commit()
        _broadcast_live_update("score_updated", {"tournament_id": m["tournament_id"], "match_id": match_id})
        ms_row = conn.execute(
            "SELECT * FROM tournament_match_scores WHERE match_id = ?", (match_id,)
        ).fetchone()
        clk = _compute_match_clock(dict(ms_row) if ms_row else {}, int(payload.duration_seconds or 120))
        return {"message": "Live match score saved", "server_time": _utc_now_iso(), **clk}
    finally:
        conn.close()


def _pause_other_live_matches(conn: sqlite3.Connection, tournament_id: int, keep_match_id: int, actor: Dict[str, Any]) -> None:
    others = conn.execute(
        """
        SELECT m.id, ms.duration_seconds, ms.elapsed_seconds, ms.timer_state, ms.timer_started_at
        FROM tournament_matches m
        LEFT JOIN tournament_match_scores ms ON m.id = ms.match_id
        WHERE m.tournament_id = ? AND m.id != ? AND m.status = 'Live'
        """,
        (tournament_id, keep_match_id),
    ).fetchall()
    now_iso = _utc_now_iso()
    lbl = _actor_label(actor)
    for o in others:
        clk = _compute_match_clock(dict(o))
        conn.execute(
            """
            UPDATE tournament_match_scores
            SET elapsed_seconds = ?, timer_state = 'Paused', timer_started_at = '', updated_at = datetime('now')
            WHERE match_id = ?
            """,
            (clk["effective_elapsed_seconds"], o["id"]),
        )
        conn.execute(
            """
            UPDATE tournament_matches
            SET status = 'Paused', paused_at = ?, updated_by_role = ?, updated_by_id = ?, updated_by_name = ?
            WHERE id = ?
            """,
            (now_iso, actor["role"], actor["id"], lbl, o["id"]),
        )


@router.post("/api/tournaments/matches/{match_id}/start")
def start_tournament_match(
    match_id: int,
    payload: Optional[TournamentStartMatchRequest] = Body(default=None),
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        m = conn.execute("SELECT * FROM tournament_matches WHERE id = ?", (match_id,)).fetchone()
        if not m:
            raise HTTPException(status_code=404, detail="Match not found.")
        if m["is_bye"] or m["status"] == "Bye":
            raise HTTPException(status_code=400, detail="Cannot start a Bye slot.")
        if m["status"] == "Completed":
            raise HTTPException(status_code=400, detail="Match is already completed.")
        if not m["red_student_id"] or not m["blue_student_id"]:
            raise HTTPException(status_code=400, detail="Both Red and Blue competitors must be assigned before starting.")

        t = conn.execute("SELECT * FROM tournaments WHERE id = ?", (m["tournament_id"],)).fetchone()
        if not t or not bool(t["is_enabled"]):
            raise HTTPException(status_code=400, detail="Tournament is disabled.")

        req = payload or TournamentStartMatchRequest()
        lbl = _actor_label(actor)
        now_iso = _utc_now_iso()

        _pause_other_live_matches(conn, m["tournament_id"], match_id, actor)

        conn.execute(
            """
            UPDATE tournaments
            SET status = 'Active', is_published = 1, updated_at = datetime('now'),
                updated_by_role = ?, updated_by_id = ?, updated_by_name = ?
            WHERE id = ? AND status != 'Completed'
            """,
            (actor["role"], actor["id"], lbl, m["tournament_id"]),
        )
        conn.execute(
            """
            UPDATE tournament_matches
            SET status = 'Live', started_at = COALESCE(NULLIF(started_at, ''), ?), paused_at = '',
                updated_by_role = ?, updated_by_id = ?, updated_by_name = ?
            WHERE id = ?
            """,
            (now_iso, actor["role"], actor["id"], lbl, match_id),
        )

        ms = conn.execute(
            "SELECT * FROM tournament_match_scores WHERE match_id = ?", (match_id,)
        ).fetchone()
        duration = int(req.duration_seconds or (ms["duration_seconds"] if ms else None) or t["match_duration_seconds"] or 120)
        next_timer_state = "Running" if req.start_timer else (ms["timer_state"] if ms and ms["timer_state"] == "Running" else "Idle")
        next_started_at = now_iso if next_timer_state == "Running" else ""

        if ms:
            conn.execute(
                """
                UPDATE tournament_match_scores
                SET duration_seconds = ?, timer_state = ?, timer_started_at = ?, updated_at = datetime('now')
                WHERE match_id = ?
                """,
                (duration, next_timer_state, next_started_at, match_id),
            )
        else:
            conn.execute(
                """
                INSERT INTO tournament_match_scores (match_id, duration_seconds, timer_state, timer_started_at)
                VALUES (?, ?, ?, ?)
                """,
                (match_id, duration, next_timer_state, next_started_at),
            )

        _recompute_round_statuses(conn, m["tournament_id"])
        conn.commit()
        _broadcast_live_update("match_started", {"tournament_id": m["tournament_id"], "match_id": match_id})

        ms_after = conn.execute(
            "SELECT * FROM tournament_match_scores WHERE match_id = ?", (match_id,)
        ).fetchone()
        clk = _compute_match_clock(dict(ms_after) if ms_after else {}, duration)
        return {
            "message": "Match is live",
            "match_id": match_id,
            "status": "Live",
            "server_time": _utc_now_iso(),
            **clk,
        }
    finally:
        conn.close()


@router.put("/api/tournaments/matches/{match_id}/schedule")
def update_tournament_match_schedule(
    match_id: int,
    payload: TournamentMatchScheduleUpdate,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    """Update match number, match time, weight/age categories, or match status (Upcoming/Live/Postponed)."""
    conn = get_connection()
    try:
        m = conn.execute("SELECT * FROM tournament_matches WHERE id = ?", (match_id,)).fetchone()
        if not m:
            raise HTTPException(status_code=404, detail="Match not found.")
        if m["is_bye"] or m["status"] == "Bye":
            raise HTTPException(status_code=400, detail="Cannot edit schedule of a Bye slot.")

        lbl = _actor_label(actor)
        now_iso = _utc_now_iso()
        new_num = int(payload.match_number) if payload.match_number is not None else int(m["match_number"] or 0)
        new_time = payload.scheduled_time.strip() if payload.scheduled_time is not None else (m["scheduled_time"] or "")
        new_weight = (
            (payload.weight_category.strip() or "Open Weight")
            if payload.weight_category is not None
            else ((m["weight_category"] or "").strip() or "Open Weight")
        )
        new_age = (
            (payload.age_category.strip() or "Open Age")
            if payload.age_category is not None
            else ((m["age_category"] or "").strip() or "Open Age")
        )

        new_status = m["status"]
        if payload.status is not None:
            requested = "Scheduled" if payload.status == "Upcoming" else payload.status
            if m["status"] == "Completed" and requested != "Completed":
                raise HTTPException(
                    status_code=400,
                    detail="Completed matches cannot change status here. Use Match Correction if needed.",
                )
            if requested == "Live":
                if not m["red_student_id"] or not m["blue_student_id"]:
                    raise HTTPException(
                        status_code=400,
                        detail="Both competitors must be assigned before setting a match Live.",
                    )
                t = conn.execute("SELECT * FROM tournaments WHERE id = ?", (m["tournament_id"],)).fetchone()
                if not t or not bool(t["is_enabled"]):
                    raise HTTPException(status_code=400, detail="Tournament is disabled.")
                _pause_other_live_matches(conn, m["tournament_id"], match_id, actor)
                conn.execute(
                    """
                    UPDATE tournaments
                    SET status = 'Active', is_published = 1, updated_at = datetime('now'),
                        updated_by_role = ?, updated_by_id = ?, updated_by_name = ?
                    WHERE id = ? AND status != 'Completed'
                    """,
                    (actor["role"], actor["id"], lbl, m["tournament_id"]),
                )
                conn.execute(
                    """
                    INSERT INTO tournament_match_scores (match_id, duration_seconds, timer_state)
                    VALUES (?, ?, 'Idle')
                    ON CONFLICT(match_id) DO NOTHING
                    """,
                    (match_id, int(t["match_duration_seconds"] or 120)),
                )
            new_status = requested

        conn.execute(
            """
            UPDATE tournament_matches
            SET match_number = ?, scheduled_time = ?, weight_category = ?, age_category = ?, status = ?,
                started_at = CASE WHEN ? = 'Live' THEN COALESCE(NULLIF(started_at, ''), ?) ELSE started_at END,
                paused_at = CASE WHEN ? = 'Paused' THEN ? WHEN ? IN ('Live', 'Scheduled', 'Postponed') THEN '' ELSE paused_at END,
                updated_by_role = ?, updated_by_id = ?, updated_by_name = ?
            WHERE id = ?
            """,
            (
                new_num,
                new_time,
                new_weight,
                new_age,
                new_status,
                new_status,
                now_iso,
                new_status,
                now_iso,
                new_status,
                actor["role"],
                actor["id"],
                lbl,
                match_id,
            ),
        )

        _recompute_round_statuses(conn, m["tournament_id"])
        conn.commit()
        _broadcast_live_update(
            "schedule_updated",
            {"tournament_id": m["tournament_id"], "match_id": match_id, "status": new_status},
        )
        return {
            "message": "Match schedule updated",
            "match_id": match_id,
            "match_number": new_num,
            "scheduled_time": new_time,
            "weight_category": new_weight,
            "age_category": new_age,
            "status": new_status,
        }
    finally:
        conn.close()


@router.post("/api/tournaments/matches/{match_id}/pause")
def pause_tournament_match(
    match_id: int,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        m = conn.execute("SELECT * FROM tournament_matches WHERE id = ?", (match_id,)).fetchone()
        if not m:
            raise HTTPException(status_code=404, detail="Match not found.")
        if m["status"] == "Completed" or m["is_bye"]:
            raise HTTPException(status_code=400, detail="Match cannot be paused.")

        ms = conn.execute(
            "SELECT * FROM tournament_match_scores WHERE match_id = ?", (match_id,)
        ).fetchone()
        clk = _compute_match_clock(dict(ms) if ms else {})
        now_iso = _utc_now_iso()
        lbl = _actor_label(actor)

        conn.execute(
            """
            UPDATE tournament_matches
            SET status = 'Paused', paused_at = ?, updated_by_role = ?, updated_by_id = ?, updated_by_name = ?
            WHERE id = ?
            """,
            (now_iso, actor["role"], actor["id"], lbl, match_id),
        )
        if ms:
            conn.execute(
                """
                UPDATE tournament_match_scores
                SET elapsed_seconds = ?, timer_state = 'Paused', timer_started_at = '', updated_at = datetime('now')
                WHERE match_id = ?
                """,
                (clk["effective_elapsed_seconds"], match_id),
            )
        else:
            conn.execute(
                """
                INSERT INTO tournament_match_scores (match_id, elapsed_seconds, timer_state, timer_started_at)
                VALUES (?, 0, 'Paused', '')
                """,
                (match_id,),
            )

        _recompute_round_statuses(conn, m["tournament_id"])
        conn.commit()
        _broadcast_live_update("match_paused", {"tournament_id": m["tournament_id"], "match_id": match_id})
        return {
            "message": "Match paused",
            "match_id": match_id,
            "status": "Paused",
            "server_time": _utc_now_iso(),
            "duration_seconds": clk["duration_seconds"],
            "elapsed_seconds": clk["effective_elapsed_seconds"],
            "remaining_seconds": max(0, clk["duration_seconds"] - clk["effective_elapsed_seconds"]),
            "timer_state": "Paused",
            "timer_started_at": "",
        }
    finally:
        conn.close()


@router.post("/api/tournaments/matches/{match_id}/resume")
def resume_tournament_match(
    match_id: int,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    return start_tournament_match(
        match_id,
        TournamentStartMatchRequest(start_timer=True),
        actor=actor,
    )


@router.post("/api/tournaments/matches/{match_id}/finish")
def finish_tournament_match_timer(
    match_id: int,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    """Stop the match clock and mark timer Finished while keeping match visible until result confirmation."""
    conn = get_connection()
    try:
        m = conn.execute("SELECT * FROM tournament_matches WHERE id = ?", (match_id,)).fetchone()
        if not m:
            raise HTTPException(status_code=404, detail="Match not found.")
        ms = conn.execute(
            "SELECT * FROM tournament_match_scores WHERE match_id = ?", (match_id,)
        ).fetchone()
        clk = _compute_match_clock(dict(ms) if ms else {})
        if ms:
            conn.execute(
                """
                UPDATE tournament_match_scores
                SET elapsed_seconds = ?, timer_state = 'Finished', timer_started_at = '', updated_at = datetime('now')
                WHERE match_id = ?
                """,
                (clk["effective_elapsed_seconds"], match_id),
            )
        conn.commit()
        _broadcast_live_update("match_timer_finished", {"tournament_id": m["tournament_id"], "match_id": match_id})
        return {
            "message": "Match timer finished — confirm winner to advance",
            "match_id": match_id,
            "server_time": _utc_now_iso(),
            "duration_seconds": clk["duration_seconds"],
            "elapsed_seconds": clk["effective_elapsed_seconds"],
            "remaining_seconds": max(0, clk["duration_seconds"] - clk["effective_elapsed_seconds"]),
            "timer_state": "Finished",
            "timer_started_at": "",
        }
    finally:
        conn.close()


@router.post("/api/tournaments/matches/{match_id}/confirm")
def confirm_tournament_match(
    match_id: int,
    payload: TournamentMatchConfirm,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        conn.execute("BEGIN IMMEDIATE;")
        m = conn.execute("SELECT * FROM tournament_matches WHERE id = ?", (match_id,)).fetchone()
        if not m:
            raise HTTPException(status_code=404, detail="Match not found.")
        if m["is_bye"] or m["status"] == "Bye":
            raise HTTPException(status_code=400, detail="Bye match is already auto-advanced.")
        if m["status"] == "Completed":
            raise HTTPException(
                status_code=400,
                detail="Match result already confirmed. Duplicate submission prevented.",
            )
        if not m["red_student_id"] or not m["blue_student_id"]:
            raise HTTPException(
                status_code=400,
                detail="Both Red and Blue competitors must be assigned before confirming this match.",
            )
        if m["red_student_id"] == m["blue_student_id"]:
            raise HTTPException(status_code=400, detail="Invalid match pairing: same student in both corners.")

        tournament_row = conn.execute(
            "SELECT * FROM tournaments WHERE id = ?", (m["tournament_id"],)
        ).fetchone()
        if not tournament_row:
            raise HTTPException(status_code=404, detail="Parent tournament not found.")

        # Validate point breakdown consistency when breakdown fields are supplied
        red_calc = payload.red_yuko * 1 + payload.red_wazaari * 2 + payload.red_ippon * 3
        blue_calc = payload.blue_yuko * 1 + payload.blue_wazaari * 2 + payload.blue_ippon * 3
        if (red_calc > 0 and payload.red_score != red_calc) or (
            blue_calc > 0 and payload.blue_score != blue_calc
        ):
            raise HTTPException(
                status_code=400,
                detail="Point totals do not match Yuko/Wazaari/Ippon breakdown.",
            )

        winner_corner, win_reason = _determine_match_winner(payload, tournament_row)
        winner_sid = m["red_student_id"] if winner_corner == "Red" else m["blue_student_id"]
        loser_sid = m["blue_student_id"] if winner_corner == "Red" else m["red_student_id"]

        # Prevent any eliminated student from playing or advancing
        for sid_check, label in ((winner_sid, "Winner"), (loser_sid, "Opponent")):
            part = conn.execute(
                "SELECT status FROM tournament_participants WHERE tournament_id = ? AND student_id = ?",
                (m["tournament_id"], sid_check),
            ).fetchone()
            if part and part["status"] == "Eliminated":
                raise HTTPException(
                    status_code=400,
                    detail=f"{label} was already eliminated and cannot participate or advance.",
                )

        nxt_match, target_corner = _resolve_next_match(conn, m)
        if nxt_match is not None:
            if nxt_match["status"] == "Completed":
                raise HTTPException(
                    status_code=400,
                    detail="Next-round match is already completed; cannot overwrite bracket.",
                )

        payload.timer_state = "Finished"
        _upsert_match_scores(conn, match_id, payload)

        lbl = _actor_label(actor)
        conn.execute(
            """
            UPDATE tournament_matches
            SET winner_student_id = ?, loser_student_id = ?, winner_corner = ?,
                win_reason = ?, status = 'Completed', confirmed_at = datetime('now'),
                updated_by_role = ?, updated_by_id = ?, updated_by_name = ?
            WHERE id = ?
            """,
            (
                winner_sid,
                loser_sid,
                winner_corner,
                win_reason,
                actor["role"],
                actor["id"],
                lbl,
                match_id,
            ),
        )

        # Mark loser permanently Eliminated for this tournament
        conn.execute(
            "UPDATE tournament_participants SET status = 'Eliminated' WHERE tournament_id = ? AND student_id = ?",
            (m["tournament_id"], loser_sid),
        )

        # Advance winner to next-round slot or declare Tournament Champion
        next_match_ready = False
        next_round_name = None
        champion_declared = False

        if nxt_match is not None:
            col = "red_student_id" if target_corner == "Red" else "blue_student_id"
            conn.execute(
                f"""
                UPDATE tournament_matches
                SET {col} = ?, status = 'Scheduled',
                    updated_by_role = ?, updated_by_id = ?, updated_by_name = ?
                WHERE id = ?
                """,
                (winner_sid, actor["role"], actor["id"], lbl, nxt_match["id"]),
            )
            updated_nxt = conn.execute(
                "SELECT red_student_id, blue_student_id FROM tournament_matches WHERE id = ?",
                (nxt_match["id"],),
            ).fetchone()
            next_match_ready = bool(
                updated_nxt and updated_nxt["red_student_id"] and updated_nxt["blue_student_id"]
            )
            next_round_name = nxt_match["round_name"] or f"Round {nxt_match['round_number']}"
        else:
            conn.execute(
                "UPDATE tournament_participants SET status = 'Champion' WHERE tournament_id = ? AND student_id = ?",
                (m["tournament_id"], winner_sid),
            )
            champion_declared = True

        conn.execute(
            """
            INSERT INTO tournament_match_results (
                match_id, tournament_id, winner_student_id, loser_student_id,
                winner_corner, red_score, blue_score, win_reason, is_correction,
                confirmed_by_role, confirmed_by_id, confirmed_by_name
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
            """,
            (
                match_id,
                m["tournament_id"],
                winner_sid,
                loser_sid,
                winner_corner,
                payload.red_score,
                payload.blue_score,
                win_reason,
                actor["role"],
                actor["id"],
                lbl,
            ),
        )

        _assign_default_match_schedules(conn, m["tournament_id"])
        _recompute_round_statuses(conn, m["tournament_id"])
        _sync_tournament_completion(conn, m["tournament_id"])
        recompute_leaderboard_and_history(conn)

        next_ready_match = None
        nxt_ready_row = conn.execute(
            """
            SELECT m.id, m.round_number, m.match_order, m.bracket_slot, tr.round_name,
                   rs.name AS red_name, bs.name AS blue_name
            FROM tournament_matches m
            LEFT JOIN tournament_rounds tr ON m.round_id = tr.id
            LEFT JOIN students rs ON m.red_student_id = rs.id
            LEFT JOIN students bs ON m.blue_student_id = bs.id
            WHERE m.tournament_id = ? AND m.is_bye = 0 AND m.status IN ('Scheduled', 'Paused')
              AND m.red_student_id IS NOT NULL AND m.blue_student_id IS NOT NULL
            ORDER BY m.round_number ASC, m.match_order ASC
            LIMIT 1
            """,
            (m["tournament_id"],),
        ).fetchone()
        if nxt_ready_row:
            next_ready_match = dict(nxt_ready_row)

        conn.commit()
        _broadcast_live_update(
            "match_confirmed",
            {
                "tournament_id": m["tournament_id"],
                "match_id": match_id,
                "champion_declared": champion_declared,
            },
        )

        winner_row = conn.execute(
            "SELECT name FROM students WHERE id = ?", (winner_sid,)
        ).fetchone()
        winner_name = winner_row["name"] if winner_row else ""

        return {
            "message": (
                f"{winner_name} crowned Tournament Champion!"
                if champion_declared
                else f"{winner_name} advanced to {next_round_name} ({target_corner} Corner)"
            ),
            "match_id": match_id,
            "winner_student_id": winner_sid,
            "loser_student_id": loser_sid,
            "winner_corner": winner_corner,
            "win_reason": win_reason,
            "next_match_id": nxt_match["id"] if nxt_match else None,
            "next_corner": target_corner if nxt_match else "",
            "next_round_name": next_round_name,
            "next_match_ready": next_match_ready,
            "next_ready_match": next_ready_match,
            "champion_declared": champion_declared,
        }
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


@router.post("/api/tournaments/matches/{match_id}/correct")
def correct_tournament_match(
    match_id: int,
    payload: TournamentMatchCorrect,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    """Correct a confirmed match result with audit log & automatic bracket update."""
    conn = get_connection()
    try:
        m = conn.execute("SELECT * FROM tournament_matches WHERE id = ?", (match_id,)).fetchone()
        if not m:
            raise HTTPException(status_code=404, detail="Match not found.")
        if m["status"] != "Completed" or m["is_bye"]:
            raise HTTPException(status_code=400, detail="Only completed non-bye matches can be corrected.")
        if not m["red_student_id"] or not m["blue_student_id"]:
            raise HTTPException(status_code=400, detail="Match competitors missing.")

        old_scores = conn.execute(
            "SELECT red_score, blue_score FROM tournament_match_scores WHERE match_id = ?",
            (match_id,),
        ).fetchone()
        prev_summary = (
            f"Winner: {m['winner_corner']} | Score: "
            f"{old_scores['red_score'] if old_scores else 0}-{old_scores['blue_score'] if old_scores else 0} | "
            f"Reason: {m['win_reason']}"
        )

        new_winner_sid = m["red_student_id"] if payload.winner_corner == "Red" else m["blue_student_id"]
        new_loser_sid = m["blue_student_id"] if payload.winner_corner == "Red" else m["red_student_id"]
        winner_changed = new_winner_sid != m["winner_student_id"]

        if winner_changed and m["next_match_id"]:
            nxt = conn.execute(
                "SELECT status FROM tournament_matches WHERE id = ?",
                (m["next_match_id"],),
            ).fetchone()
            if nxt and nxt["status"] == "Completed":
                raise HTTPException(
                    status_code=400,
                    detail="Cannot change the winner because the next-round match is already completed.",
                )

        _upsert_match_scores(conn, match_id, payload)
        lbl = _actor_label(actor)

        conn.execute(
            """
            UPDATE tournament_matches
            SET winner_student_id = ?, loser_student_id = ?, winner_corner = ?,
                win_reason = ?, confirmed_at = datetime('now'),
                updated_by_role = ?, updated_by_id = ?, updated_by_name = ?
            WHERE id = ?
            """,
            (
                new_winner_sid,
                new_loser_sid,
                payload.winner_corner,
                payload.win_reason.strip(),
                actor["role"],
                actor["id"],
                lbl,
                match_id,
            ),
        )

        if winner_changed:
            conn.execute(
                "UPDATE tournament_participants SET status = 'Eliminated' WHERE tournament_id = ? AND student_id = ?",
                (m["tournament_id"], new_loser_sid),
            )
            conn.execute(
                "UPDATE tournament_participants SET status = ? WHERE tournament_id = ? AND student_id = ?",
                ("Active" if m["next_match_id"] else "Champion", m["tournament_id"], new_winner_sid),
            )
            if m["next_match_id"]:
                col = "red_student_id" if m["next_corner"] == "Red" else "blue_student_id"
                conn.execute(
                    f"UPDATE tournament_matches SET {col} = ? WHERE id = ?",
                    (new_winner_sid, m["next_match_id"]),
                )

        conn.execute(
            """
            INSERT INTO tournament_match_results (
                match_id, tournament_id, winner_student_id, loser_student_id,
                winner_corner, red_score, blue_score, win_reason, is_correction,
                correction_reason, previous_summary,
                confirmed_by_role, confirmed_by_id, confirmed_by_name
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
            """,
            (
                match_id,
                m["tournament_id"],
                new_winner_sid,
                new_loser_sid,
                payload.winner_corner,
                payload.red_score,
                payload.blue_score,
                payload.win_reason.strip(),
                payload.correction_reason.strip(),
                prev_summary,
                actor["role"],
                actor["id"],
                lbl,
            ),
        )

        _assign_default_match_schedules(conn, m["tournament_id"])
        _recompute_round_statuses(conn, m["tournament_id"])
        _sync_tournament_completion(conn, m["tournament_id"])
        recompute_leaderboard_and_history(conn)
        conn.commit()
        _broadcast_live_update("match_corrected", {"tournament_id": m["tournament_id"], "match_id": match_id})
        return {"message": "Match result corrected and audit history recorded"}
    finally:
        conn.close()


# ---------------- ADMIN & PUBLIC LEADERBOARD ----------------


def _fetch_leaderboard_rows(
    conn: sqlite3.Connection,
    tournament_type: str = "Overall",
    limit: Optional[int] = None,
    age_group: Optional[str] = None,
    gender: Optional[str] = None,
    belt_rank: Optional[str] = None,
    search: Optional[str] = None,
) -> List[Dict[str, Any]]:
    query = """
        SELECT lb.*, s.student_code, s.name, s.age, s.gender, s.belt_rank, s.photo_url
        FROM tournament_leaderboard lb
        JOIN students s ON lb.student_id = s.id
        WHERE lb.tournament_type = ?
    """
    params: List[Any] = [tournament_type]
    if gender and gender != "All":
        query += " AND s.gender = ?"
        params.append(gender)
    if belt_rank and belt_rank != "All":
        query += " AND s.belt_rank = ?"
        params.append(belt_rank)
    if search and search.strip():
        like = f"%{search.strip()}%"
        query += " AND (s.name LIKE ? OR s.student_code LIKE ?)"
        params.extend([like, like])

    query += " ORDER BY lb.current_rank ASC"
    rows = _dict_rows(conn.execute(query, params).fetchall())
    for r in rows:
        r["age_group"] = _age_group_for(int(r["age"]))
        played = int(r["matches_played"] or 0)
        r["win_rate"] = round((int(r["matches_won"]) / played) * 100, 1) if played > 0 else 0.0

    if age_group and age_group != "All":
        rows = [r for r in rows if r["age_group"] == age_group]

    if limit is not None:
        rows = rows[:limit]
    return rows


@router.get("/api/leaderboard/admin")
def get_admin_leaderboard(
    tournament_type: str = Query("Overall"),
    age_group: Optional[str] = Query(None),
    gender: Optional[str] = Query(None),
    belt_rank: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        rankings = _fetch_leaderboard_rows(
            conn,
            tournament_type=tournament_type if tournament_type in ("Overall", "Weekly", "Monthly") else "Overall",
            age_group=age_group,
            gender=gender,
            belt_rank=belt_rank,
            search=search,
        )
        tournaments = _dict_rows(
            conn.execute(
                """
                SELECT t.id, t.name, t.tournament_type, t.scheduled_date, t.status, t.is_published,
                       s.name AS champion_name
                FROM tournaments t
                LEFT JOIN students s ON t.champion_student_id = s.id
                ORDER BY t.scheduled_date DESC, t.id DESC
                """
            ).fetchall()
        )
        for t in tournaments:
            t["is_published"] = bool(t["is_published"])

        match_history = _dict_rows(
            conn.execute(
                """
                SELECT m.id, m.tournament_id, t.name AS tournament_name, t.tournament_type,
                       t.scheduled_date, t.is_published, tr.round_name, m.bracket_slot,
                       m.red_student_id, rs.name AS red_name, rs.photo_url AS red_photo,
                       m.blue_student_id, bs.name AS blue_name, bs.photo_url AS blue_photo,
                       m.winner_student_id, m.winner_corner, ws.name AS winner_name,
                       m.win_reason, m.confirmed_at,
                       COALESCE(ms.red_score, 0) AS red_score,
                       COALESCE(ms.blue_score, 0) AS blue_score,
                       COALESCE(ms.red_yuko, 0) AS red_yuko,
                       COALESCE(ms.red_wazaari, 0) AS red_wazaari,
                       COALESCE(ms.red_ippon, 0) AS red_ippon,
                       COALESCE(ms.blue_yuko, 0) AS blue_yuko,
                       COALESCE(ms.blue_wazaari, 0) AS blue_wazaari,
                       COALESCE(ms.blue_ippon, 0) AS blue_ippon,
                       COALESCE(ms.red_penalties, 0) AS red_penalties,
                       COALESCE(ms.blue_penalties, 0) AS blue_penalties,
                       COALESCE(ms.senshu, 'None') AS senshu,
                       COALESCE(ms.duration_seconds, 120) AS duration_seconds,
                       COALESCE(ms.elapsed_seconds, 0) AS elapsed_seconds
                FROM tournament_matches m
                JOIN tournaments t ON m.tournament_id = t.id
                JOIN tournament_rounds tr ON m.round_id = tr.id
                LEFT JOIN students rs ON m.red_student_id = rs.id
                LEFT JOIN students bs ON m.blue_student_id = bs.id
                LEFT JOIN students ws ON m.winner_student_id = ws.id
                LEFT JOIN tournament_match_scores ms ON m.id = ms.match_id
                WHERE m.status = 'Completed' AND m.is_bye = 0
                ORDER BY m.confirmed_at DESC, m.id DESC
                LIMIT 100
                """
            ).fetchall()
        )

        audit_logs = _dict_rows(
            conn.execute(
                """
                SELECT r.*, t.name AS tournament_name, t.tournament_type,
                       tm.bracket_slot, ws.name AS winner_name
                FROM tournament_match_results r
                JOIN tournaments t ON r.tournament_id = t.id
                LEFT JOIN tournament_matches tm ON r.match_id = tm.id
                LEFT JOIN students ws ON r.winner_student_id = ws.id
                WHERE r.is_correction = 1
                ORDER BY r.id DESC
                LIMIT 100
                """
            ).fetchall()
        )

        return {
            "rankings": rankings,
            "tournaments": tournaments,
            "match_history": match_history,
            "audit_logs": audit_logs,
        }
    finally:
        conn.close()


@router.get("/api/public/leaderboard")
def get_public_leaderboard() -> Dict[str, Any]:
    """Publicly visible homepage leaderboard (only published tournaments, zero private PII)."""
    conn = get_connection()
    try:
        top_overall = _fetch_leaderboard_rows(conn, "Overall", limit=10)
        top_weekly = _fetch_leaderboard_rows(conn, "Weekly", limit=10)
        top_monthly = _fetch_leaderboard_rows(conn, "Monthly", limit=10)

        # Strip sensitive fields before returning publicly
        def sanitize(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
            return [
                {
                    "student_id": r["student_id"],
                    "student_code": r["student_code"],
                    "name": r["name"],
                    "belt_rank": r["belt_rank"],
                    "photo_url": r["photo_url"],
                    "current_rank": r["current_rank"],
                    "tournaments_played": r["tournaments_played"],
                    "championships_won": r["championships_won"],
                    "matches_played": r["matches_played"],
                    "matches_won": r["matches_won"],
                    "matches_lost": r["matches_lost"],
                    "ranking_points": r["ranking_points"],
                    "win_rate": r["win_rate"],
                }
                for r in items
            ]

        weekly_champions = _dict_rows(
            conn.execute(
                """
                SELECT th.tournament_id, th.tournament_name, th.scheduled_date,
                       th.participant_count, th.champion_student_id, th.champion_name,
                       th.runner_up_name, COALESCE(s.photo_url, '') AS champion_photo,
                       COALESCE(s.belt_rank, '') AS champion_belt
                FROM tournament_history th
                LEFT JOIN students s ON th.champion_student_id = s.id
                WHERE th.is_published = 1 AND th.tournament_type = 'Weekly'
                ORDER BY th.scheduled_date DESC, th.id DESC
                LIMIT 8
                """
            ).fetchall()
        )

        monthly_champions = _dict_rows(
            conn.execute(
                """
                SELECT th.tournament_id, th.tournament_name, th.scheduled_date,
                       th.participant_count, th.champion_student_id, th.champion_name,
                       th.runner_up_name, COALESCE(s.photo_url, '') AS champion_photo,
                       COALESCE(s.belt_rank, '') AS champion_belt
                FROM tournament_history th
                LEFT JOIN students s ON th.champion_student_id = s.id
                WHERE th.is_published = 1 AND th.tournament_type = 'Monthly'
                ORDER BY th.scheduled_date DESC, th.id DESC
                LIMIT 8
                """
            ).fetchall()
        )

        history = _dict_rows(
            conn.execute(
                """
                SELECT th.id, th.tournament_id, th.tournament_name, th.tournament_type,
                       th.scheduled_date, th.participant_count, th.matches_completed,
                       th.champion_name, th.runner_up_name,
                       COALESCE(s.photo_url, '') AS champion_photo
                FROM tournament_history th
                LEFT JOIN students s ON th.champion_student_id = s.id
                WHERE th.is_published = 1
                ORDER BY th.scheduled_date DESC, th.id DESC
                LIMIT 20
                """
            ).fetchall()
        )

        return {
            "top_overall": sanitize(top_overall),
            "top_weekly": sanitize(top_weekly),
            "top_monthly": sanitize(top_monthly),
            "weekly_champions": weekly_champions,
            "monthly_champions": monthly_champions,
            "history": history,
        }
    finally:
        conn.close()


# ---------------- PUBLIC CONFIG & LIVE TOURNAMENTS SCORECARD ----------------


@router.get("/api/public/config")
def get_public_client_config() -> Dict[str, Any]:
    """Return safe public-only client configuration (never exposes secrets or database URIs)."""
    supabase_url = (os.environ.get("SUPABASE_URL") or "").strip().rstrip("/")
    supabase_anon_key = (os.environ.get("SUPABASE_ANON_KEY") or "").strip()
    return {
        "supabase_url": supabase_url,
        "supabase_anon_key": supabase_anon_key,
        "realtime_enabled": bool(supabase_url and supabase_anon_key),
        "realtime_channel": "karate_live_tournaments",
    }


@router.get("/api/public/live-tournaments")
def get_public_live_tournaments() -> Dict[str, Any]:
    """Return sanitized public live match scorecard, upcoming/active brackets, and completed tournaments."""
    conn = get_connection()
    try:
        t_settings = _get_tournament_settings_map(conn)

        raw_tournaments = _dict_rows(
            conn.execute(
                """
                SELECT t.id, t.name, t.tournament_type, t.scheduled_date, t.status,
                       t.match_duration_seconds, t.winning_gap, t.max_penalties, t.use_senshu,
                       t.champion_student_id, t.notes, t.updated_at,
                       COALESCE(s.name, '') AS champion_name,
                       COALESCE(s.student_code, '') AS champion_code,
                       COALESCE(s.belt_rank, '') AS champion_belt,
                       COALESCE(s.photo_url, '') AS champion_photo
                FROM tournaments t
                LEFT JOIN students s ON t.champion_student_id = s.id
                WHERE t.is_published = 1 AND t.is_enabled = 1
                ORDER BY
                    CASE WHEN t.status = 'Active' THEN 0 WHEN t.status = 'Draft' THEN 1 ELSE 2 END ASC,
                    t.scheduled_date DESC, t.id DESC
                """
            ).fetchall()
        )

        t_ids = [t["id"] for t in raw_tournaments]
        rounds_by_t: Dict[int, List[Dict[str, Any]]] = {}
        matches_by_t: Dict[int, List[Dict[str, Any]]] = {}
        live_matches: List[Dict[str, Any]] = []
        completed_matches_flat: List[Dict[str, Any]] = []

        if t_ids:
            placeholders = ",".join("?" for _ in t_ids)
            all_rounds = _dict_rows(
                conn.execute(
                    f"""
                    SELECT id, tournament_id, category_id, round_number, round_name, status
                    FROM tournament_rounds
                    WHERE tournament_id IN ({placeholders})
                    ORDER BY COALESCE(category_id, 0) ASC, round_number ASC
                    """,
                    t_ids,
                ).fetchall()
            )
            for rnd in all_rounds:
                rounds_by_t.setdefault(rnd["tournament_id"], []).append(rnd)

            all_matches = _dict_rows(
                conn.execute(
                    f"""
                    SELECT m.id, m.tournament_id, m.category_id, m.round_id, m.round_number,
                           m.match_order, m.match_number, m.scheduled_time, m.weight_category, m.age_category,
                           m.bracket_slot, m.next_match_id, m.next_corner,
                           m.red_student_id, m.blue_student_id,
                           m.winner_student_id, m.loser_student_id, m.winner_corner,
                           m.win_reason, m.is_bye, m.status, m.started_at, m.paused_at, m.confirmed_at,
                           COALESCE(tr.round_name, '') AS round_name,
                           COALESCE(tc.name, 'Open Division') AS division_name,
                           COALESCE(rs.name, '') AS red_name,
                           COALESCE(rs.student_code, '') AS red_code,
                           COALESCE(rs.belt_rank, '') AS red_belt,
                           COALESCE(rs.photo_url, '') AS red_photo,
                           COALESCE(bs.name, '') AS blue_name,
                           COALESCE(bs.student_code, '') AS blue_code,
                           COALESCE(bs.belt_rank, '') AS blue_belt,
                           COALESCE(bs.photo_url, '') AS blue_photo,
                           COALESCE(ws.name, '') AS winner_name,
                           COALESCE(ws.student_code, '') AS winner_code,
                           COALESCE(ws.photo_url, '') AS winner_photo,
                           COALESCE(ms.red_score, 0) AS red_score,
                           COALESCE(ms.blue_score, 0) AS blue_score,
                           COALESCE(ms.red_yuko, 0) AS red_yuko,
                           COALESCE(ms.red_wazaari, 0) AS red_wazaari,
                           COALESCE(ms.red_ippon, 0) AS red_ippon,
                           COALESCE(ms.blue_yuko, 0) AS blue_yuko,
                           COALESCE(ms.blue_wazaari, 0) AS blue_wazaari,
                           COALESCE(ms.blue_ippon, 0) AS blue_ippon,
                           COALESCE(ms.red_penalties, 0) AS red_penalties,
                           COALESCE(ms.blue_penalties, 0) AS blue_penalties,
                           COALESCE(ms.senshu, 'None') AS senshu,
                           COALESCE(ms.duration_seconds, t.match_duration_seconds) AS duration_seconds,
                           COALESCE(ms.elapsed_seconds, 0) AS elapsed_seconds,
                           COALESCE(ms.timer_state, 'Idle') AS timer_state,
                           COALESCE(ms.timer_started_at, '') AS timer_started_at,
                           t.name AS tournament_name,
                           t.tournament_type,
                           t.scheduled_date,
                           t.status AS tournament_status,
                           t.winning_gap,
                           t.max_penalties,
                           t.use_senshu
                    FROM tournament_matches m
                    JOIN tournaments t ON m.tournament_id = t.id
                    LEFT JOIN tournament_rounds tr ON m.round_id = tr.id
                    LEFT JOIN tournament_categories tc ON m.category_id = tc.id
                    LEFT JOIN students rs ON m.red_student_id = rs.id
                    LEFT JOIN students bs ON m.blue_student_id = bs.id
                    LEFT JOIN students ws ON m.winner_student_id = ws.id
                    LEFT JOIN tournament_match_scores ms ON m.id = ms.match_id
                    WHERE m.tournament_id IN ({placeholders})
                    ORDER BY CASE WHEN COALESCE(m.match_number, 0) > 0 THEN m.match_number ELSE 999999 END ASC,
                             COALESCE(m.category_id, 0) ASC, m.round_number ASC, m.match_order ASC
                    """,
                    t_ids,
                ).fetchall()
            )

            for m_item in all_matches:
                clk = _compute_match_clock(m_item)
                m_item.update(clk)
                m_item["is_bye"] = bool(m_item["is_bye"])
                m_item["use_senshu"] = bool(m_item["use_senshu"])
                m_item["match_number"] = int(m_item.get("match_number") or 0)
                m_item["scheduled_time"] = m_item.get("scheduled_time") or ""
                m_item["weight_category"] = (m_item.get("weight_category") or "").strip() or "Open Weight"
                m_item["age_category"] = (m_item.get("age_category") or "").strip() or "Open Age"
                matches_by_t.setdefault(m_item["tournament_id"], []).append(m_item)
                if m_item["status"] in ("Live", "Paused") and not m_item["is_bye"]:
                    live_matches.append(m_item)
                elif m_item["status"] == "Completed" and not m_item["is_bye"]:
                    completed_matches_flat.append(m_item)

        # Sort live matches so actively running Live bouts appear first
        live_matches.sort(
            key=lambda m: (
                0 if m["status"] == "Live" and m["timer_state"] == "Running" else 1 if m["status"] == "Live" else 2,
                m.get("started_at") or "",
                m["id"],
            )
        )

        hist_rows = _dict_rows(
            conn.execute(
                """
                SELECT tournament_id, runner_up_name, participant_count, matches_completed
                FROM tournament_history
                """
            ).fetchall()
        )
        hist_map = {h["tournament_id"]: h for h in hist_rows}

        enriched_tournaments: List[Dict[str, Any]] = []
        for t in raw_tournaments:
            tid = t["id"]
            t_matches = matches_by_t.get(tid, [])
            t_rounds = rounds_by_t.get(tid, [])
            non_bye = [m for m in t_matches if not m["is_bye"]]
            h_info = hist_map.get(tid, {})
            enriched_tournaments.append(
                {
                    "id": tid,
                    "name": t["name"],
                    "tournament_type": t["tournament_type"],
                    "scheduled_date": t["scheduled_date"],
                    "status": t["status"],
                    "match_duration_seconds": t["match_duration_seconds"],
                    "winning_gap": t["winning_gap"],
                    "max_penalties": t["max_penalties"],
                    "use_senshu": bool(t["use_senshu"]),
                    "champion_student_id": t["champion_student_id"],
                    "champion_name": t["champion_name"],
                    "champion_code": t["champion_code"],
                    "champion_belt": t["champion_belt"],
                    "champion_photo": t["champion_photo"],
                    "runner_up_name": h_info.get("runner_up_name", ""),
                    "total_matches": len(non_bye),
                    "completed_matches": sum(1 for m in non_bye if m["status"] == "Completed"),
                    "live_match": next((m for m in non_bye if m["status"] in ("Live", "Paused")), None),
                    "next_up_match": next(
                        (
                            m
                            for m in non_bye
                            if m["status"] == "Scheduled"
                            and m.get("red_student_id")
                            and m.get("blue_student_id")
                        ),
                        None,
                    ),
                    "upcoming_matches": [
                        m for m in non_bye if m["status"] in ("Scheduled", "Postponed")
                    ],
                    "postponed_matches": [
                        m for m in non_bye if m["status"] == "Postponed"
                    ],
                    "completed_matches_list": [
                        m for m in non_bye if m["status"] == "Completed"
                    ],
                    "rounds": t_rounds,
                    "matches": t_matches,
                }
            )

        completed_matches_flat.sort(
            key=lambda m: (m.get("confirmed_at") or "", m["id"]),
            reverse=True,
        )

        weekly_tournaments = [t for t in enriched_tournaments if t["tournament_type"] == "Weekly"]
        monthly_tournaments = [t for t in enriched_tournaments if t["tournament_type"] == "Monthly"]
        completed_tournaments = [t for t in enriched_tournaments if t["status"] == "Completed"]

        return {
            "server_time": _utc_now_iso(),
            "settings": t_settings,
            "live_matches": live_matches,
            "primary_live_match": live_matches[0] if live_matches else None,
            "latest_completed_match": completed_matches_flat[0] if completed_matches_flat else None,
            "weekly_tournaments": weekly_tournaments,
            "monthly_tournaments": monthly_tournaments,
            "completed_tournaments": completed_tournaments,
        }
    finally:
        conn.close()
