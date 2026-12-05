import asyncio
import json
import os
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

import jwt
from fastapi import APIRouter, Depends, HTTPException, Query, WebSocket, WebSocketDisconnect

from .auth import get_current_actor, require_any_admin
from .database import get_connection
from .models import LiveBroadcastStartRequest, LiveBroadcastViewerPing
from .tournaments import (
    _actor_label,
    _broadcast_live_update,
    _compute_match_clock,
    _dict_rows,
    _recompute_round_statuses,
    _utc_now_iso,
)

router = APIRouter()

DEFAULT_ICE_SERVERS = [
    {"urls": "stun:stun.l.google.com:19302"},
    {"urls": "stun:stun1.l.google.com:19302"},
]


def _get_livekit_config() -> Dict[str, str]:
    return {
        "url": (os.environ.get("LIVEKIT_URL") or "").strip(),
        "api_key": (os.environ.get("LIVEKIT_API_KEY") or "").strip(),
        "api_secret": (os.environ.get("LIVEKIT_API_SECRET") or "").strip(),
    }


def _get_streaming_provider() -> str:
    lk = _get_livekit_config()
    if lk["url"] and lk["api_key"] and lk["api_secret"]:
        return "livekit"
    return "webrtc_signaling"


def _get_ice_servers() -> List[Dict[str, Any]]:
    raw = (os.environ.get("WEBRTC_ICE_SERVERS_JSON") or "").strip()
    if raw:
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, list) and parsed:
                return parsed
        except Exception:
            pass
    return DEFAULT_ICE_SERVERS


def _mint_livekit_token(
    room_name: str,
    identity: str,
    name: str,
    can_publish: bool,
    ttl_hours: int = 6,
) -> str:
    lk = _get_livekit_config()
    if not (lk["url"] and lk["api_key"] and lk["api_secret"]):
        return ""
    now = datetime.now(timezone.utc)
    payload = {
        "iss": lk["api_key"],
        "sub": identity,
        "name": name,
        "nbf": int(now.timestamp()),
        "exp": int((now + timedelta(hours=ttl_hours)).timestamp()),
        "video": {
            "room": room_name,
            "roomJoin": True,
            "canPublish": bool(can_publish),
            "canSubscribe": True,
            "canPublishData": bool(can_publish),
        },
    }
    return jwt.encode(payload, lk["api_secret"], algorithm="HS256")


# In-memory WebRTC signaling hub & viewer session presence (video never touches DB/Realtime)
class _BroadcastRoomHub:
    def __init__(self) -> None:
        self.publishers: Dict[str, WebSocket] = {}
        self.viewers: Dict[str, Dict[str, WebSocket]] = {}
        self.presence: Dict[int, Dict[str, float]] = {}  # broadcast_id -> {viewer_id: last_seen_ts}

    def room_viewer_count(self, room_id: str) -> int:
        return len(self.viewers.get(room_id, {}))

    def record_presence(self, broadcast_id: int, viewer_id: str) -> int:
        now = time.time()
        bucket = self.presence.setdefault(broadcast_id, {})
        bucket[viewer_id] = now
        stale = [vid for vid, ts in bucket.items() if now - ts > 30]
        for vid in stale:
            bucket.pop(vid, None)
        return len(bucket)

    def remove_presence(self, broadcast_id: int, viewer_id: str) -> int:
        bucket = self.presence.get(broadcast_id)
        if not bucket:
            return 0
        bucket.pop(viewer_id, None)
        now = time.time()
        stale = [vid for vid, ts in bucket.items() if now - ts > 30]
        for vid in stale:
            bucket.pop(vid, None)
        return len(bucket)

    async def notify_room_ended(self, room_id: str) -> None:
        msg = json.dumps({"type": "broadcast_ended", "room_id": room_id})
        pub = self.publishers.pop(room_id, None)
        if pub:
            try:
                await pub.send_text(msg)
            except Exception:
                pass
        vmap = self.viewers.pop(room_id, {})
        for vws in vmap.values():
            try:
                await vws.send_text(msg)
            except Exception:
                pass

    async def notify_status_changed(self, room_id: str, status: str) -> None:
        msg = json.dumps({"type": "broadcast_status", "room_id": room_id, "status": status})
        pub = self.publishers.get(room_id)
        if pub:
            try:
                await pub.send_text(msg)
            except Exception:
                pass
        for vws in self.viewers.get(room_id, {}).values():
            try:
                await vws.send_text(msg)
            except Exception:
                pass


ROOM_HUB = _BroadcastRoomHub()


def _schedule_coro(coro: Any) -> None:
    try:
        loop = asyncio.get_running_loop()
        loop.create_task(coro)
    except RuntimeError:
        try:
            coro.close()
        except Exception:
            pass


def _update_db_viewer_count(broadcast_id: int, count: int) -> None:
    conn = get_connection()
    try:
        conn.execute(
            "UPDATE live_broadcasts SET viewer_count = ? WHERE id = ?",
            (max(0, int(count)), broadcast_id),
        )
        conn.commit()
    finally:
        conn.close()


def _update_db_viewer_count_async(broadcast_id: int, count: int) -> None:
    def _run() -> None:
        try:
            _update_db_viewer_count(broadcast_id, count)
        except Exception:
            pass

    threading.Thread(target=_run, daemon=True).start()


def _enforce_broadcast_control(broadcast_row: Any, actor: Dict[str, Any]) -> None:
    if broadcast_row["started_by_role"] == "master_admin" and actor["role"] != "master_admin":
        raise HTTPException(
            status_code=403,
            detail="This live broadcast is controlled by Master Admin and cannot be overridden by Admin.",
        )


def _fetch_enriched_broadcast_row(conn: Any, broadcast_id: int) -> Optional[Dict[str, Any]]:
    row = conn.execute(
        """
        SELECT lb.*,
               t.name AS tournament_name,
               t.tournament_type,
               t.scheduled_date,
               t.status AS tournament_status,
               t.winning_gap,
               t.max_penalties,
               t.use_senshu,
               t.match_duration_seconds,
               m.round_number,
               m.match_order,
               m.bracket_slot,
               m.status AS match_status,
               m.winner_student_id,
               m.winner_corner,
               m.win_reason,
               COALESCE(tr.round_name, '') AS round_name,
               COALESCE(tc.name, 'Open Division') AS division_name,
               m.red_student_id,
               COALESCE(rs.name, '') AS red_name,
               COALESCE(rs.student_code, '') AS red_code,
               COALESCE(rs.belt_rank, '') AS red_belt,
               COALESCE(rs.photo_url, '') AS red_photo,
               m.blue_student_id,
               COALESCE(bs.name, '') AS blue_name,
               COALESCE(bs.student_code, '') AS blue_code,
               COALESCE(bs.belt_rank, '') AS blue_belt,
               COALESCE(bs.photo_url, '') AS blue_photo,
               COALESCE(ws.name, '') AS winner_name,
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
               COALESCE(ms.timer_started_at, '') AS timer_started_at
        FROM live_broadcasts lb
        JOIN tournaments t ON lb.tournament_id = t.id
        JOIN tournament_matches m ON lb.match_id = m.id
        LEFT JOIN tournament_rounds tr ON m.round_id = tr.id
        LEFT JOIN tournament_categories tc ON m.category_id = tc.id
        LEFT JOIN students rs ON m.red_student_id = rs.id
        LEFT JOIN students bs ON m.blue_student_id = bs.id
        LEFT JOIN students ws ON m.winner_student_id = ws.id
        LEFT JOIN tournament_match_scores ms ON m.id = ms.match_id
        WHERE lb.id = ?
        """,
        (broadcast_id,),
    ).fetchone()
    if not row:
        return None
    item = dict(row)
    item.update(_compute_match_clock(item, int(item.get("match_duration_seconds") or 120)))
    item["use_senshu"] = bool(item.get("use_senshu"))
    return item


def get_public_broadcast_snapshot(conn: Any) -> Dict[str, Optional[Dict[str, Any]]]:
    """Fetch active (LIVE/PAUSED) and most recent ENDED published broadcast for homepage display."""
    active_row = conn.execute(
        """
        SELECT lb.id
        FROM live_broadcasts lb
        JOIN tournaments t ON lb.tournament_id = t.id
        WHERE t.is_published = 1 AND t.is_enabled = 1
          AND lb.broadcast_status IN ('LIVE', 'PAUSED')
        ORDER BY CASE WHEN lb.broadcast_status = 'LIVE' THEN 0 ELSE 1 END ASC, lb.id DESC
        LIMIT 1
        """
    ).fetchone()
    active_broadcast = (
        _fetch_enriched_broadcast_row(conn, int(active_row["id"])) if active_row else None
    )

    ended_row = conn.execute(
        """
        SELECT lb.id
        FROM live_broadcasts lb
        JOIN tournaments t ON lb.tournament_id = t.id
        WHERE t.is_published = 1 AND t.is_enabled = 1
          AND lb.broadcast_status = 'ENDED'
        ORDER BY lb.id DESC
        LIMIT 1
        """
    ).fetchone()
    latest_ended_broadcast = (
        _fetch_enriched_broadcast_row(conn, int(ended_row["id"])) if ended_row else None
    )

    return {
        "active_broadcast": active_broadcast,
        "latest_ended_broadcast": latest_ended_broadcast,
    }


def end_match_broadcasts(conn: Any, match_id: int) -> List[str]:
    """Automatically end any active broadcast when its match result is confirmed."""
    rows = _dict_rows(
        conn.execute(
            "SELECT id, stream_room_id FROM live_broadcasts WHERE match_id = ? AND broadcast_status IN ('LIVE', 'PAUSED')",
            (match_id,),
        ).fetchall()
    )
    if not rows:
        return []
    now_iso = _utc_now_iso()
    conn.execute(
        "UPDATE live_broadcasts SET broadcast_status = 'ENDED', ended_at = ? WHERE match_id = ? AND broadcast_status IN ('LIVE', 'PAUSED')",
        (now_iso, match_id),
    )
    rooms = [r["stream_room_id"] for r in rows]
    for rm in rooms:
        _schedule_coro(ROOM_HUB.notify_room_ended(rm))
    return rooms


def _build_publisher_connection_info(broadcast: Dict[str, Any], actor: Dict[str, Any]) -> Dict[str, Any]:
    provider = broadcast.get("streaming_provider") or _get_streaming_provider()
    lk = _get_livekit_config()
    room_id = broadcast["stream_room_id"]
    token = ""
    if provider == "livekit" and lk["url"] and lk["api_key"] and lk["api_secret"]:
        token = _mint_livekit_token(
            room_name=room_id,
            identity=f"pub-{actor['role']}-{actor['id']}",
            name=actor["full_name"],
            can_publish=True,
        )
    return {
        "streaming_provider": provider,
        "stream_room_id": room_id,
        "livekit_url": lk["url"] if provider == "livekit" else "",
        "publisher_token": token,
        "ice_servers": _get_ice_servers(),
    }


# ---------------- ADMIN & MASTER ADMIN BROADCAST ROUTES ----------------


@router.get("/api/broadcasts")
def list_broadcasts(
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        provider = _get_streaming_provider()
        lk = _get_livekit_config()

        active_rows = _dict_rows(
            conn.execute(
                """
                SELECT id FROM live_broadcasts
                WHERE broadcast_status IN ('LIVE', 'PAUSED')
                ORDER BY id DESC
                """
            ).fetchall()
        )
        active_broadcasts = [
            item
            for r in active_rows
            if (item := _fetch_enriched_broadcast_row(conn, int(r["id"]))) is not None
        ]

        history_rows = _dict_rows(
            conn.execute(
                """
                SELECT lb.*, t.name AS tournament_name, t.tournament_type,
                       m.bracket_slot, COALESCE(tr.round_name, '') AS round_name,
                       COALESCE(rs.name, '') AS red_name, COALESCE(bs.name, '') AS blue_name,
                       COALESCE(ms.red_score, 0) AS red_score, COALESCE(ms.blue_score, 0) AS blue_score,
                       COALESCE(ws.name, '') AS winner_name
                FROM live_broadcasts lb
                JOIN tournaments t ON lb.tournament_id = t.id
                JOIN tournament_matches m ON lb.match_id = m.id
                LEFT JOIN tournament_rounds tr ON m.round_id = tr.id
                LEFT JOIN students rs ON m.red_student_id = rs.id
                LEFT JOIN students bs ON m.blue_student_id = bs.id
                LEFT JOIN students ws ON m.winner_student_id = ws.id
                LEFT JOIN tournament_match_scores ms ON m.id = ms.match_id
                ORDER BY lb.id DESC
                LIMIT 30
                """
            ).fetchall()
        )

        # Eligible tournaments and matches for starting a camera broadcast
        tournaments = _dict_rows(
            conn.execute(
                """
                SELECT id, name, tournament_type, scheduled_date, status, is_enabled, is_published
                FROM tournaments
                WHERE is_enabled = 1 AND status != 'Completed'
                ORDER BY CASE WHEN status = 'Active' THEN 0 ELSE 1 END ASC, scheduled_date DESC, id DESC
                """
            ).fetchall()
        )
        for t in tournaments:
            t["is_enabled"] = bool(t["is_enabled"])
            t["is_published"] = bool(t["is_published"])
            t["matches"] = _dict_rows(
                conn.execute(
                    """
                    SELECT m.id, m.round_number, m.match_order, m.bracket_slot, m.status,
                           COALESCE(tr.round_name, '') AS round_name,
                           m.red_student_id, COALESCE(rs.name, '') AS red_name, COALESCE(rs.student_code, '') AS red_code,
                           COALESCE(rs.belt_rank, '') AS red_belt, COALESCE(rs.photo_url, '') AS red_photo,
                           m.blue_student_id, COALESCE(bs.name, '') AS blue_name, COALESCE(bs.student_code, '') AS blue_code,
                           COALESCE(bs.belt_rank, '') AS blue_belt, COALESCE(bs.photo_url, '') AS blue_photo,
                           COALESCE(ms.red_score, 0) AS red_score, COALESCE(ms.blue_score, 0) AS blue_score
                    FROM tournament_matches m
                    LEFT JOIN tournament_rounds tr ON m.round_id = tr.id
                    LEFT JOIN students rs ON m.red_student_id = rs.id
                    LEFT JOIN students bs ON m.blue_student_id = bs.id
                    LEFT JOIN tournament_match_scores ms ON m.id = ms.match_id
                    WHERE m.tournament_id = ? AND m.is_bye = 0 AND m.status != 'Completed'
                      AND m.red_student_id IS NOT NULL AND m.blue_student_id IS NOT NULL
                    ORDER BY CASE WHEN m.status = 'Live' THEN 0 WHEN m.status = 'Paused' THEN 1 ELSE 2 END ASC,
                             m.round_number ASC, m.match_order ASC
                    """,
                    (t["id"],),
                ).fetchall()
            )

        return {
            "streaming_provider": provider,
            "livekit_configured": bool(lk["url"] and lk["api_key"] and lk["api_secret"]),
            "ice_servers": _get_ice_servers(),
            "active_broadcasts": active_broadcasts,
            "history": history_rows,
            "tournaments": tournaments,
        }
    finally:
        conn.close()


@router.post("/api/broadcasts/start", status_code=201)
def start_live_broadcast(
    payload: LiveBroadcastStartRequest,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        t = conn.execute("SELECT * FROM tournaments WHERE id = ?", (payload.tournament_id,)).fetchone()
        if not t:
            raise HTTPException(status_code=404, detail="Tournament not found.")
        if not bool(t["is_enabled"]):
            raise HTTPException(status_code=400, detail="Enable the tournament before starting live broadcast.")

        m = conn.execute(
            "SELECT * FROM tournament_matches WHERE id = ? AND tournament_id = ?",
            (payload.match_id, payload.tournament_id),
        ).fetchone()
        if not m:
            raise HTTPException(status_code=404, detail="Match not found in this tournament.")
        if m["is_bye"] or m["status"] == "Bye":
            raise HTTPException(status_code=400, detail="Cannot broadcast a Bye slot.")
        if m["status"] == "Completed":
            raise HTTPException(status_code=400, detail="Match is already completed.")
        if not m["red_student_id"] or not m["blue_student_id"]:
            raise HTTPException(
                status_code=400,
                detail="Both Red and Blue competitors must be assigned before broadcasting.",
            )

        # Enforce 1 active broadcast per match & Master Admin lock
        existing_for_match = conn.execute(
            """
            SELECT * FROM live_broadcasts
            WHERE match_id = ? AND broadcast_status IN ('LIVE', 'PAUSED')
            ORDER BY id DESC
            LIMIT 1
            """,
            (payload.match_id,),
        ).fetchone()
        if existing_for_match:
            _enforce_broadcast_control(existing_for_match, actor)
            raise HTTPException(
                status_code=400,
                detail="Only one active broadcast per match is allowed. Stop the existing broadcast first.",
            )

        provider = _get_streaming_provider()
        room_id = f"dojo-m{payload.match_id}-{uuid.uuid4().hex[:8]}"
        now_iso = _utc_now_iso()
        lbl = _actor_label(actor)

        cur = conn.execute(
            """
            INSERT INTO live_broadcasts (
                tournament_id, match_id, started_by_admin_id, started_by_role, started_by_name,
                stream_room_id, streaming_provider, camera_quality, broadcast_status,
                started_at, viewer_count, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'LIVE', ?, 0, ?)
            """,
            (
                payload.tournament_id,
                payload.match_id,
                actor["id"],
                actor["role"],
                lbl,
                room_id,
                provider,
                payload.camera_quality,
                now_iso,
                now_iso,
            ),
        )
        broadcast_id = int(cur.lastrowid)

        # Ensure match & tournament are LIVE and published on public homepage together with scoreboard
        conn.execute(
            """
            UPDATE tournaments
            SET status = 'Active', is_published = 1, updated_at = datetime('now'),
                updated_by_role = ?, updated_by_id = ?, updated_by_name = ?
            WHERE id = ? AND status != 'Completed'
            """,
            (actor["role"], actor["id"], lbl, payload.tournament_id),
        )
        conn.execute(
            """
            UPDATE tournament_matches
            SET status = 'Live', started_at = COALESCE(NULLIF(started_at, ''), ?), paused_at = '',
                updated_by_role = ?, updated_by_id = ?, updated_by_name = ?
            WHERE id = ?
            """,
            (now_iso, actor["role"], actor["id"], lbl, payload.match_id),
        )
        conn.execute(
            """
            INSERT INTO tournament_match_scores (match_id, duration_seconds, timer_state)
            VALUES (?, ?, 'Idle')
            ON CONFLICT(match_id) DO NOTHING
            """,
            (payload.match_id, int(t["match_duration_seconds"] or 120)),
        )
        _recompute_round_statuses(conn, payload.tournament_id)
        conn.commit()

        enriched = _fetch_enriched_broadcast_row(conn, broadcast_id)
        _broadcast_live_update(
            "broadcast_started",
            {"broadcast_id": broadcast_id, "tournament_id": payload.tournament_id, "match_id": payload.match_id},
        )
        return {
            "broadcast": enriched,
            **_build_publisher_connection_info(enriched, actor),
        }
    finally:
        conn.close()


@router.get("/api/broadcasts/{broadcast_id}/publisher-token")
def get_publisher_connection(
    broadcast_id: int,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        row = conn.execute("SELECT * FROM live_broadcasts WHERE id = ?", (broadcast_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Broadcast not found.")
        if row["broadcast_status"] == "ENDED":
            raise HTTPException(status_code=400, detail="Broadcast has already ended.")
        _enforce_broadcast_control(row, actor)
        return _build_publisher_connection_info(dict(row), actor)
    finally:
        conn.close()


@router.post("/api/broadcasts/{broadcast_id}/pause")
def pause_live_broadcast(
    broadcast_id: int,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        row = conn.execute("SELECT * FROM live_broadcasts WHERE id = ?", (broadcast_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Broadcast not found.")
        if row["broadcast_status"] == "ENDED":
            raise HTTPException(status_code=400, detail="Broadcast has already ended.")
        _enforce_broadcast_control(row, actor)

        conn.execute(
            "UPDATE live_broadcasts SET broadcast_status = 'PAUSED' WHERE id = ?",
            (broadcast_id,),
        )
        conn.commit()
        _schedule_coro(ROOM_HUB.notify_status_changed(row["stream_room_id"], "PAUSED"))
        _broadcast_live_update("broadcast_paused", {"broadcast_id": broadcast_id})
        return {"broadcast": _fetch_enriched_broadcast_row(conn, broadcast_id)}
    finally:
        conn.close()


@router.post("/api/broadcasts/{broadcast_id}/resume")
def resume_live_broadcast(
    broadcast_id: int,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        row = conn.execute("SELECT * FROM live_broadcasts WHERE id = ?", (broadcast_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Broadcast not found.")
        if row["broadcast_status"] == "ENDED":
            raise HTTPException(status_code=400, detail="Broadcast has already ended.")
        _enforce_broadcast_control(row, actor)

        conn.execute(
            "UPDATE live_broadcasts SET broadcast_status = 'LIVE' WHERE id = ?",
            (broadcast_id,),
        )
        conn.commit()
        _schedule_coro(ROOM_HUB.notify_status_changed(row["stream_room_id"], "LIVE"))
        _broadcast_live_update("broadcast_resumed", {"broadcast_id": broadcast_id})
        return {"broadcast": _fetch_enriched_broadcast_row(conn, broadcast_id)}
    finally:
        conn.close()


@router.post("/api/broadcasts/{broadcast_id}/stop")
def stop_live_broadcast(
    broadcast_id: int,
    actor: Dict[str, Any] = Depends(require_any_admin),
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        row = conn.execute("SELECT * FROM live_broadcasts WHERE id = ?", (broadcast_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Broadcast not found.")
        _enforce_broadcast_control(row, actor)

        now_iso = _utc_now_iso()
        conn.execute(
            "UPDATE live_broadcasts SET broadcast_status = 'ENDED', ended_at = COALESCE(NULLIF(ended_at, ''), ?) WHERE id = ?",
            (now_iso, broadcast_id),
        )
        conn.commit()
        _schedule_coro(ROOM_HUB.notify_room_ended(row["stream_room_id"]))
        _broadcast_live_update("broadcast_ended", {"broadcast_id": broadcast_id})
        return {"broadcast": _fetch_enriched_broadcast_row(conn, broadcast_id)}
    finally:
        conn.close()


# ---------------- PUBLIC READ-ONLY VIEWER STREAMING ROUTES ----------------


@router.get("/api/public/broadcasts/{broadcast_id}/viewer-config")
def get_public_viewer_config(broadcast_id: int) -> Dict[str, Any]:
    """Return read-only WebRTC / LiveKit subscriber credentials for public homepage viewers."""
    conn = get_connection()
    try:
        row = conn.execute(
            """
            SELECT lb.*, t.is_published, t.is_enabled
            FROM live_broadcasts lb
            JOIN tournaments t ON lb.tournament_id = t.id
            WHERE lb.id = ?
            """,
            (broadcast_id,),
        ).fetchone()
        if not row or not bool(row["is_published"]) or not bool(row["is_enabled"]):
            raise HTTPException(status_code=404, detail="Public broadcast not found.")

        provider = row["streaming_provider"] or _get_streaming_provider()
        lk = _get_livekit_config()
        viewer_id = f"viewer-{uuid.uuid4().hex[:10]}"
        token = ""
        if provider == "livekit" and lk["url"] and lk["api_key"] and lk["api_secret"]:
            token = _mint_livekit_token(
                room_name=row["stream_room_id"],
                identity=viewer_id,
                name="Public Spectator",
                can_publish=False,
            )
        return {
            "broadcast_id": int(row["id"]),
            "stream_room_id": row["stream_room_id"],
            "broadcast_status": row["broadcast_status"],
            "streaming_provider": provider,
            "livekit_url": lk["url"] if provider == "livekit" else "",
            "viewer_id": viewer_id,
            "viewer_token": token,
            "ice_servers": _get_ice_servers(),
        }
    finally:
        conn.close()


@router.post("/api/public/broadcasts/{broadcast_id}/viewer-ping")
def ping_public_viewer(broadcast_id: int, payload: LiveBroadcastViewerPing) -> Dict[str, int]:
    count = ROOM_HUB.record_presence(broadcast_id, payload.viewer_id)
    _update_db_viewer_count(broadcast_id, count)
    return {"viewer_count": count}


@router.post("/api/public/broadcasts/{broadcast_id}/viewer-leave")
def leave_public_viewer(broadcast_id: int, payload: LiveBroadcastViewerPing) -> Dict[str, int]:
    count = ROOM_HUB.remove_presence(broadcast_id, payload.viewer_id)
    _update_db_viewer_count(broadcast_id, count)
    return {"viewer_count": count}


# ---------------- WEBRTC MULTI-VIEWER SIGNALING WEBSOCKET ----------------


@router.websocket("/api/ws/broadcast/{room_id}")
async def broadcast_signaling_ws(
    websocket: WebSocket,
    room_id: str,
    role: str = Query("viewer"),
    token: str = Query(""),
    viewer_id: str = Query(""),
) -> None:
    conn = get_connection()
    try:
        b_row = conn.execute(
            "SELECT * FROM live_broadcasts WHERE stream_room_id = ?", (room_id,)
        ).fetchone()
    finally:
        conn.close()

    if not b_row or b_row["broadcast_status"] == "ENDED":
        await websocket.accept()
        await websocket.close(code=4404, reason="Broadcast not active")
        return

    broadcast_id = int(b_row["id"])
    b_dict = dict(b_row)

    if role == "publisher":
        if not token:
            await websocket.accept()
            await websocket.close(code=4401, reason="Authentication required")
            return
        try:
            actor = get_current_actor(authorization=f"Bearer {token}")
            _enforce_broadcast_control(b_dict, actor)
        except HTTPException:
            await websocket.accept()
            await websocket.close(code=4403, reason="Unauthorized publisher")
            return

        await websocket.accept()
        ROOM_HUB.publishers[room_id] = websocket

        # Notify already waiting viewers that publisher connected & ask publisher to offer each
        current_viewers = list(ROOM_HUB.viewers.get(room_id, {}).keys())
        for vid in current_viewers:
            vws = ROOM_HUB.viewers.get(room_id, {}).get(vid)
            if vws:
                try:
                    await vws.send_text(json.dumps({"type": "publisher_online", "publisher_online": True}))
                except Exception:
                    pass
            try:
                await websocket.send_text(json.dumps({"type": "viewer_joined", "viewer_id": vid}))
            except Exception:
                pass
        try:
            await websocket.send_text(
                json.dumps({"type": "viewer_count", "viewer_count": len(current_viewers)})
            )
        except Exception:
            pass

        try:
            while True:
                raw = await websocket.receive_text()
                msg = json.loads(raw)
                m_type = msg.get("type")
                target_vid = msg.get("viewer_id")
                if m_type in ("offer", "ice-candidate") and target_vid:
                    vws = ROOM_HUB.viewers.get(room_id, {}).get(target_vid)
                    if vws:
                        await vws.send_text(json.dumps(msg))
        except WebSocketDisconnect:
            pass
        except Exception:
            pass
        finally:
            if ROOM_HUB.publishers.get(room_id) is websocket:
                ROOM_HUB.publishers.pop(room_id, None)
                for vws in ROOM_HUB.viewers.get(room_id, {}).values():
                    try:
                        await vws.send_text(json.dumps({"type": "publisher_online", "publisher_online": False}))
                    except Exception:
                        pass
        return

    # Public viewer WebSocket (read-only signaling)
    vid = viewer_id.strip() or f"v-{uuid.uuid4().hex[:10]}"
    await websocket.accept()
    ROOM_HUB.viewers.setdefault(room_id, {})[vid] = websocket
    v_count = ROOM_HUB.room_viewer_count(room_id)
    _update_db_viewer_count_async(broadcast_id, v_count)
    _broadcast_live_update("viewer_count", {"broadcast_id": broadcast_id, "viewer_count": v_count})

    pub_ws = ROOM_HUB.publishers.get(room_id)
    if pub_ws:
        try:
            await pub_ws.send_text(json.dumps({"type": "viewer_joined", "viewer_id": vid}))
            await pub_ws.send_text(json.dumps({"type": "viewer_count", "viewer_count": v_count}))
        except Exception:
            pass

    try:
        await websocket.send_text(
            json.dumps(
                {
                    "type": "welcome",
                    "viewer_id": vid,
                    "viewer_count": v_count,
                    "broadcast_status": b_dict["broadcast_status"],
                    "publisher_online": pub_ws is not None,
                }
            )
        )
        while True:
            raw = await websocket.receive_text()
            msg = json.loads(raw)
            m_type = msg.get("type")
            if m_type in ("answer", "ice-candidate", "request_offer"):
                msg["viewer_id"] = vid
                p_ws = ROOM_HUB.publishers.get(room_id)
                if p_ws:
                    await p_ws.send_text(json.dumps(msg))
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        vmap = ROOM_HUB.viewers.get(room_id)
        if vmap and vmap.get(vid) is websocket:
            vmap.pop(vid, None)
        v_count = ROOM_HUB.room_viewer_count(room_id)
        _update_db_viewer_count_async(broadcast_id, v_count)
        _broadcast_live_update("viewer_count", {"broadcast_id": broadcast_id, "viewer_count": v_count})
        p_ws = ROOM_HUB.publishers.get(room_id)
        if p_ws:
            try:
                await p_ws.send_text(json.dumps({"type": "viewer_left", "viewer_id": vid}))
                await p_ws.send_text(json.dumps({"type": "viewer_count", "viewer_count": v_count}))
            except Exception:
                pass
