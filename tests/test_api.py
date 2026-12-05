import os
import tempfile
from pathlib import Path

import pytest
from fastapi import HTTPException

# Point DB to a temporary isolated file for tests
TEST_DB_DIR = tempfile.mkdtemp(prefix="karate_rbac_test_")
os.environ["KARATE_DB_PATH"] = str(Path(TEST_DB_DIR) / "test_academy.db")

from backend import auth as auth_mod  # noqa: E402
from backend import db_admin  # noqa: E402
from backend import main as api  # noqa: E402
from backend import tournaments as tour_api  # noqa: E402
from backend.database import get_connection  # noqa: E402

# Keep unit tests strictly isolated from any .env Supabase Storage credentials
os.environ.pop("SUPABASE_URL", None)
os.environ.pop("SUPABASE_SERVICE_ROLE_KEY", None)
os.environ.pop("DATABASE_URL", None)
os.environ.pop("SUPABASE_DB_URL", None)
from backend.models import (  # noqa: E402
    AcademySettingsUpdate,
    AdminAccountCreate,
    AdminAccountUpdate,
    AttendanceBulkMark,
    AttendanceItem,
    BatchCreate,
    ClassRuleCreate,
    FeePaymentCreate,
    ForgotPasswordRequest,
    KataScoreCreate,
    KumiteMatchCreate,
    LoginRequest,
    MasterSetupRequest,
    ScorecardConfigUpdate,
    StudentCreate,
    StudentFeeSet,
    StudentUpdate,
    TimetableCreate,
    TournamentCreate,
    TournamentGenerateBracket,
    TournamentMatchConfirm,
    TournamentMatchCorrect,
    TournamentPublishUpdate,
    TournamentRegisterParticipants,
    TournamentSettingsUpdate,
)


def _actor_from_token(token: str):
    return auth_mod.get_current_actor(authorization=f"Bearer {token}")


def test_unauthenticated_blocked_and_single_master_setup():
    assert api.health()["status"] == "ok"
    pub = api.public_home_data()
    assert "academy" in pub
    assert pub["batches"] == []
    assert pub["timetable"] == []
    assert pub["rules"] == []
    assert "students" not in pub
    assert "fee_payments" not in pub
    assert "jwt_secret" not in pub["academy"]

    status = api.auth_status()
    assert status["master_configured"] is False

    # Unauthenticated access must fail with 401
    with pytest.raises(HTTPException) as exc:
        auth_mod.get_current_actor(authorization=None)
    assert exc.value.status_code == 401

    # One-time Master Admin setup succeeds
    setup_res = api.setup_master_admin(
        MasterSetupRequest(
            username="master1",
            full_name="Grand Master",
            password="MasterPassword123",
            recovery_key="dojo-recover-99",
        )
    )
    assert setup_res["user"]["role"] == "master_admin"
    assert api.auth_status()["master_configured"] is True

    # Verify bcrypt hashing in SQLite
    conn = get_connection()
    row = conn.execute("SELECT password_hash, recovery_key_hash FROM master_admin WHERE id = 1").fetchone()
    conn.close()
    assert row["password_hash"].startswith("$2b$")
    assert row["recovery_key_hash"].startswith("$2b$")

    # Second Master Admin setup MUST be blocked (only one Master Admin allowed)
    with pytest.raises(HTTPException) as exc2:
        api.setup_master_admin(
            MasterSetupRequest(
                username="master2",
                full_name="Fake Master",
                password="Password123",
                recovery_key="key123",
            )
        )
    assert exc2.value.status_code == 403


def test_two_level_login_rbac_and_audit_tracking():
    # Master Login works; Admin Login rejects Master credentials
    master_res = api.master_login(LoginRequest(username="master1", password="MasterPassword123"))
    master_actor = _actor_from_token(master_res["token"])
    assert master_actor["role"] == "master_admin"

    with pytest.raises(HTTPException) as wrong_portal:
        api.admin_login(LoginRequest(username="master1", password="MasterPassword123"))
    assert wrong_portal.value.status_code == 401

    # Starts completely empty of sample data
    dash = api.get_dashboard(created_by_admin_id=None, actor=master_actor)
    assert dash["stats"]["total_students"] == 0
    assert dash["today_classes"] == []
    assert dash["rules"] == []

    # Master creates an Admin account
    admin_row = api.create_admin_account(
        AdminAccountCreate(
            username="coach_admin",
            full_name="Coach Admin",
            password="AdminPassword123",
            recovery_key="admin-pin-42",
            is_active=True,
        ),
        actor=master_actor,
    )
    admin_id = admin_row["id"]
    assert admin_row["username"] == "coach_admin"

    # Admin Login works; Master Login rejects Admin credentials
    admin_res = api.admin_login(LoginRequest(username="coach_admin", password="AdminPassword123"))
    admin_actor = _actor_from_token(admin_res["token"])
    assert admin_actor["role"] == "admin"

    with pytest.raises(HTTPException) as wrong_portal2:
        api.master_login(LoginRequest(username="coach_admin", password="AdminPassword123"))
    assert wrong_portal2.value.status_code == 401

    # Admin MUST be blocked (403) from Master-only endpoints
    with pytest.raises(HTTPException) as e1:
        auth_mod.require_master_admin(admin_actor)
    assert e1.value.status_code == 403

    with pytest.raises(HTTPException) as e2:
        api.list_admin_accounts(actor=auth_mod.require_master_admin(admin_actor))
    assert e2.value.status_code == 403

    with pytest.raises(HTTPException) as e3:
        api.update_settings(
            AcademySettingsUpdate(academy_name="Hacked"),
            actor=auth_mod.require_master_admin(admin_actor),
        )
    assert e3.value.status_code == 403

    with pytest.raises(HTTPException) as e4:
        api.update_scorecard_config(
            ScorecardConfigUpdate(),
            actor=auth_mod.require_master_admin(admin_actor),
        )
    assert e4.value.status_code == 403

    # Admin CAN add/edit/view students, attendance, fees, timetable, rules, Kata & Kumite
    batch = api.create_batch(
        BatchCreate(name="Evening Batch", description="", default_fee=1500),
        actor=admin_actor,
    )
    s1 = api.create_student(
        StudentCreate(
            student_code="KRT-001",
            name="Student One",
            age=14,
            gender="Male",
            phone="9000011111",
            address="10 Dojo Road",
            joining_date="2026-11-01",
            batch_id=batch["id"],
            belt_rank="Green Belt",
            monthly_fee=1500,
            status="Active",
            notes="",
        ),
        actor=admin_actor,
    )
    assert s1["created_by_role"] == "admin"
    assert s1["created_by_id"] == admin_id
    assert "coach_admin" in s1["created_by_name"]

    s2 = api.create_student(
        StudentCreate(
            student_code="KRT-002",
            name="Student Two",
            age=15,
            gender="Female",
            phone="9000011112",
            address="11 Dojo Road",
            joining_date="2026-11-01",
            batch_id=batch["id"],
            belt_rank="Blue Belt",
            monthly_fee=1500,
            status="Active",
            notes="",
        ),
        actor=admin_actor,
    )

    api.update_student(
        s1["id"],
        StudentUpdate(
            student_code="KRT-001",
            name="Student One Edited",
            age=14,
            gender="Male",
            phone="9000011111",
            address="10 Dojo Road",
            joining_date="2026-11-01",
            batch_id=batch["id"],
            belt_rank="Blue Belt",
            monthly_fee=1500,
            status="Active",
            notes="",
        ),
        actor=admin_actor,
    )

    # Admin marks attendance, fees, timetable, rules, Kata, Kumite
    api.mark_attendance(
        AttendanceBulkMark(
            date="2026-11-29",
            records=[AttendanceItem(student_id=s1["id"], status="Present", remarks="")],
        ),
        actor=admin_actor,
    )
    api.set_student_monthly_fee(
        StudentFeeSet(student_id=s1["id"], monthly_fee=1500, billing_month="2026-11", apply_mode="month_only"),
        actor=admin_actor,
    )
    receipt = api.record_fee_payment(
        FeePaymentCreate(
            student_id=s1["id"],
            billing_month="2026-11",
            amount_paid=1500,
            payment_date="2026-11-29",
            payment_method="Cash",
            notes="",
        ),
        actor=admin_actor,
    )
    assert receipt["month_status"] == "Paid"

    tt = api.create_timetable(
        TimetableCreate(
            weekday="Sunday",
            start_time="08:00",
            end_time="09:00",
            batch_id=batch["id"],
            instructor="Coach",
            session_focus="Kata",
            room="Main Hall",
        ),
        actor=admin_actor,
    )
    rule = api.create_rule(
        ClassRuleCreate(
            rule_number=1,
            title="Respect",
            description="Bow on entry",
            category="Dojo Etiquette",
            is_active=True,
        ),
        actor=admin_actor,
    )
    kata = api.create_kata_score(
        KataScoreCreate(
            student_id=s1["id"],
            competition_name="Dojo Cup",
            kata_name="Heian Nidan",
            age_category="Cadet (14-15)",
            belt_category="Blue - Purple",
            round_number="Final",
            judge1=7.5,
            judge2=7.8,
            judge3=8.0,
            judge4=7.7,
            judge5=7.6,
            scoring_method="drop_high_low_sum",
            notes="",
            event_date="2026-11-29",
        ),
        actor=admin_actor,
    )
    kumite = api.create_kumite_match(
        KumiteMatchCreate(
            competition_name="Dojo Cup",
            category="Cadet",
            round_number="Final",
            red_student_id=s1["id"],
            blue_student_id=s2["id"],
            red_score=4,
            blue_score=2,
            red_yuko=2,
            red_wazaari=1,
            red_ippon=0,
            blue_yuko=0,
            blue_wazaari=1,
            blue_ippon=0,
            red_penalties=0,
            blue_penalties=1,
            senshu="Red",
            duration_seconds=120,
            elapsed_seconds=120,
            winner_corner="Red",
            win_reason="Points (Full Time)",
            match_date="2026-11-29",
            notes="",
        ),
        actor=admin_actor,
    )

    # Master Admin sees all Admin-entered data + oversight activity
    master_dash = api.get_dashboard(created_by_admin_id=None, actor=master_actor)
    assert "master_overview" in master_dash
    assert master_dash["master_overview"]["total_admins"] == 1
    assert len(master_dash["master_overview"]["admin_activity"]) >= 3

    admin_dash = api.get_dashboard(created_by_admin_id=None, actor=admin_actor)
    assert "master_overview" not in admin_dash

    # Master Admin filters students by created_by_admin_id
    by_admin = api.list_students(
        search=None, batch_id=None, gender=None, status=None,
        created_by_admin_id=admin_id, actor=master_actor
    )
    assert len(by_admin) == 2

    # Forgot Password flows
    api.admin_forgot_password(
        ForgotPasswordRequest(
            username="coach_admin",
            recovery_key="admin-pin-42",
            new_password="NewAdminPassword123",
        )
    )
    # Old Admin token must now be invalidated
    with pytest.raises(HTTPException) as old_tok:
        _actor_from_token(admin_res["token"])
    assert old_tok.value.status_code == 401

    # New password works
    new_admin_res = api.admin_login(
        LoginRequest(username="coach_admin", password="NewAdminPassword123")
    )
    assert new_admin_res["user"]["role"] == "admin"

    # Master Admin disables Admin account -> Admin cannot log in
    api.update_admin_account(
        admin_id,
        AdminAccountUpdate(
            username="coach_admin",
            full_name="Coach Admin",
            is_active=False,
        ),
        actor=master_actor,
    )
    with pytest.raises(HTTPException) as disabled_login:
        api.admin_login(LoginRequest(username="coach_admin", password="NewAdminPassword123"))
    assert disabled_login.value.status_code == 403

    # Master Admin cleans up
    api.delete_kata_score(kata["id"], actor=master_actor)
    api.delete_kumite_match(kumite["id"], actor=master_actor)
    api.delete_timetable(tt["id"], actor=master_actor)
    api.delete_rule(rule["id"], actor=master_actor)
    api.delete_student(s1["id"], actor=master_actor)
    api.delete_student(s2["id"], actor=master_actor)
    api.delete_batch(batch["id"], actor=master_actor)
    api.delete_admin_account(admin_id, actor=master_actor)


def test_kumite_tournament_bracket_scoring_and_leaderboard():
    master_res = api.master_login(LoginRequest(username="master1", password="MasterPassword123"))
    master_actor = _actor_from_token(master_res["token"])

    # Public leaderboard must start empty
    pub_lb = tour_api.get_public_leaderboard()
    assert pub_lb["top_overall"] == []
    assert pub_lb["history"] == []

    # Disable Weekly type -> creation blocked; Enable -> creation succeeds
    tour_api.update_tournament_settings(
        TournamentSettingsUpdate(weekly_tournament_enabled=False, monthly_tournament_enabled=True),
        actor=master_actor,
    )
    with pytest.raises(HTTPException) as blocked_weekly:
        tour_api.create_tournament(
            TournamentCreate(
                name="Blocked Weekly",
                tournament_type="Weekly",
                scheduled_date="2026-12-04",
            ),
            actor=master_actor,
        )
    assert blocked_weekly.value.status_code == 400

    tour_api.update_tournament_settings(
        TournamentSettingsUpdate(weekly_tournament_enabled=True, monthly_tournament_enabled=True),
        actor=master_actor,
    )

    # Create 3 real students
    f1 = api.create_student(
        StudentCreate(
            student_code="KRT-T01",
            name="Fighter Alpha",
            age=15,
            gender="Male",
            phone="9000010001",
            joining_date="2026-12-01",
            belt_rank="Brown Belt",
        ),
        actor=master_actor,
    )
    f2 = api.create_student(
        StudentCreate(
            student_code="KRT-T02",
            name="Fighter Beta",
            age=16,
            gender="Male",
            phone="9000010002",
            joining_date="2026-12-01",
            belt_rank="Brown Belt",
        ),
        actor=master_actor,
    )
    f3 = api.create_student(
        StudentCreate(
            student_code="KRT-T03",
            name="Fighter Gamma",
            age=15,
            gender="Male",
            phone="9000010003",
            joining_date="2026-12-01",
            belt_rank="Black Belt",
        ),
        actor=master_actor,
    )

    weekly_detail = tour_api.create_tournament(
        TournamentCreate(
            name="Weekly Open Kumite #1",
            tournament_type="Weekly",
            scheduled_date="2026-12-04",
            pairing_mode="manual",
        ),
        actor=master_actor,
    )
    tid = weekly_detail["tournament"]["id"]

    # Register all 3 fighters & verify duplicate registration prevention
    reg = tour_api.register_participants(
        tid,
        TournamentRegisterParticipants(
            select_all_eligible=False,
            student_ids=[f1["id"], f2["id"], f3["id"]],
        ),
        actor=master_actor,
    )
    assert reg["added"] == 3

    with pytest.raises(HTTPException) as dup_exc:
        tour_api.register_participants(
            tid,
            TournamentRegisterParticipants(student_ids=[f1["id"]]),
            actor=master_actor,
        )
    assert dup_exc.value.status_code == 400

    # Generate bracket for 3 fighters -> 1 Semi-Final match + 1 Bye auto-advanced to Final
    gen = tour_api.generate_knockout_bracket(
        tid,
        TournamentGenerateBracket(pairing_mode="manual"),
        actor=master_actor,
    )
    assert gen["matches_generated"] == 3

    det = tour_api.get_tournament_detail(tid, actor=master_actor)
    r1_playable = [m for m in det["matches"] if m["round_number"] == 1 and not m["is_bye"]]
    r1_bye = [m for m in det["matches"] if m["round_number"] == 1 and m["is_bye"]]
    assert len(r1_playable) == 1
    assert len(r1_bye) == 1

    # Confirm Round 1 playable match -> Red wins and advances to Final
    m1 = r1_playable[0]
    tour_api.confirm_tournament_match(
        m1["id"],
        TournamentMatchConfirm(
            red_score=5,
            blue_score=2,
            red_yuko=2,
            red_ippon=1,
            blue_wazaari=1,
            winner_corner="Red",
            win_reason="Points (Full Time)",
        ),
        actor=master_actor,
    )

    det2 = tour_api.get_tournament_detail(tid, actor=master_actor)
    final_match = [m for m in det2["matches"] if m["next_match_id"] is None][0]
    assert final_match["red_student_id"] == m1["red_student_id"]
    assert final_match["blue_student_id"] == r1_bye[0]["red_student_id"]

    # Confirm Final -> Champion declared + Leaderboard updated
    tour_api.confirm_tournament_match(
        final_match["id"],
        TournamentMatchConfirm(
            red_score=8,
            blue_score=0,
            red_ippon=2,
            red_wazaari=1,
            winner_corner="Red",
            win_reason="Winning Gap (8 pts)",
        ),
        actor=master_actor,
    )

    det3 = tour_api.get_tournament_detail(tid, actor=master_actor)
    assert det3["tournament"]["status"] == "Completed"
    assert det3["tournament"]["champion_student_id"] == final_match["red_student_id"]

    # Result correction on Final with audit log
    tour_api.correct_tournament_match(
        final_match["id"],
        TournamentMatchCorrect(
            red_score=3,
            blue_score=4,
            winner_corner="Blue",
            win_reason="Scoring Correction",
            correction_reason="Video review awarded AO late waza-ari",
        ),
        actor=master_actor,
    )
    admin_lb = tour_api.get_admin_leaderboard(
        tournament_type="Weekly", age_group=None, gender=None, belt_rank=None, search=None, actor=master_actor
    )
    assert len(admin_lb["audit_logs"]) == 1
    assert admin_lb["rankings"][0]["student_id"] == final_match["blue_student_id"]
    assert admin_lb["rankings"][0]["championships_won"] == 1

    # Weekly vs Monthly separation: Monthly leaderboard must still be empty
    pub_lb2 = tour_api.get_public_leaderboard()
    assert len(pub_lb2["top_weekly"]) == 3
    assert pub_lb2["top_monthly"] == []
    assert len(pub_lb2["weekly_champions"]) == 1
    assert pub_lb2["weekly_champions"][0]["champion_student_id"] == final_match["blue_student_id"]

    # Unpublish hides tournament from public homepage leaderboard
    tour_api.toggle_tournament_publish(
        tid, TournamentPublishUpdate(is_published=False), actor=master_actor
    )
    pub_lb3 = tour_api.get_public_leaderboard()
    assert pub_lb3["top_overall"] == []
    assert pub_lb3["weekly_champions"] == []

    # Clean up test tournament & fighters
    tour_api.delete_tournament(tid, actor=master_actor)
    api.delete_student(f1["id"], actor=master_actor)
    api.delete_student(f2["id"], actor=master_actor)
    api.delete_student(f3["id"], actor=master_actor)


def test_eight_student_full_knockout_progression():
    """Verify full 8-player bracket: 4 Quarter-Finals -> 2 Semi-Finals -> 1 Final -> 1 Champion."""
    assert tour_api._round_name(1, 5) == "Round of 32"
    assert tour_api._round_name(2, 5) == "Round of 16"
    assert tour_api._round_name(3, 5) == "Quarter-Finals"
    assert tour_api._round_name(4, 5) == "Semi-Finals"
    assert tour_api._round_name(5, 5) == "Final"

    master_res = api.master_login(LoginRequest(username="master1", password="MasterPassword123"))
    master_actor = _actor_from_token(master_res["token"])

    fighters = []
    for i in range(1, 9):
        fighters.append(
            api.create_student(
                StudentCreate(
                    student_code=f"KRT-8P-{i:02d}",
                    name=f"Fighter {i}",
                    age=16,
                    gender="Male",
                    phone=f"910000000{i}",
                    joining_date="2026-12-01",
                    belt_rank="Black Belt",
                ),
                actor=master_actor,
            )
        )

    t_detail = tour_api.create_tournament(
        TournamentCreate(
            name="Monthly 8-Fighter Knockout Championship",
            tournament_type="Monthly",
            scheduled_date="2026-12-04",
            pairing_mode="manual",
        ),
        actor=master_actor,
    )
    tid = t_detail["tournament"]["id"]

    reg = tour_api.register_participants(
        tid,
        TournamentRegisterParticipants(student_ids=[f["id"] for f in fighters]),
        actor=master_actor,
    )
    assert reg["added"] == 8

    gen = tour_api.generate_knockout_bracket(
        tid,
        TournamentGenerateBracket(
            pairing_mode="manual",
            ordered_student_ids=[f["id"] for f in fighters],
        ),
        actor=master_actor,
    )
    assert gen["matches_generated"] == 7  # 4 QF + 2 SF + 1 Final

    det = tour_api.get_tournament_detail(tid, actor=master_actor)
    assert [r["round_name"] for r in det["rounds"]] == [
        "Quarter-Finals",
        "Semi-Finals",
        "Final",
    ]
    qfs = [m for m in det["matches"] if m["round_number"] == 1]
    sfs = [m for m in det["matches"] if m["round_number"] == 2]
    finals = [m for m in det["matches"] if m["round_number"] == 3]
    assert len(qfs) == 4
    assert len(sfs) == 2
    assert len(finals) == 1
    assert all(not m["is_bye"] for m in qfs)

    # Confirm all 4 Quarter-Final matches using automatic winner detection (winner_corner=None)
    # QF1 & QF3 -> Blue wins; QF2 & QF4 -> Red wins
    expected_sf_players = {}
    for idx, qf in enumerate(qfs):
        if idx % 2 == 0:
            # Blue wins automatically
            res = tour_api.confirm_tournament_match(
                qf["id"],
                TournamentMatchConfirm(
                    red_score=1,
                    blue_score=5,
                    red_yuko=1,
                    blue_ippon=1,
                    blue_wazaari=1,
                    win_reason="Points (Full Time)",
                ),
                actor=master_actor,
            )
            winner_id = qf["blue_student_id"]
            loser_id = qf["red_student_id"]
        else:
            # Red wins automatically
            res = tour_api.confirm_tournament_match(
                qf["id"],
                TournamentMatchConfirm(
                    red_score=4,
                    blue_score=2,
                    red_wazaari=2,
                    blue_wazaari=1,
                    win_reason="Points (Full Time)",
                ),
                actor=master_actor,
            )
            winner_id = qf["red_student_id"]
            loser_id = qf["blue_student_id"]

        assert res["winner_student_id"] == winner_id
        assert res["loser_student_id"] == loser_id
        assert res["next_match_id"] == sfs[idx // 2]["id"]
        assert res["next_corner"] == ("Red" if idx % 2 == 0 else "Blue")
        assert res["next_match_ready"] is (idx % 2 == 1)

        expected_sf_players[(idx // 2, res["next_corner"])] = winner_id

        # Duplicate confirmation must be blocked
        with pytest.raises(HTTPException) as dup_confirm:
            tour_api.confirm_tournament_match(
                qf["id"],
                TournamentMatchConfirm(red_score=4, blue_score=2),
                actor=master_actor,
            )
        assert dup_confirm.value.status_code == 400

    det_after_qf = tour_api.get_tournament_detail(tid, actor=master_actor)
    sfs_ready = [m for m in det_after_qf["matches"] if m["round_number"] == 2]
    assert sfs_ready[0]["red_student_id"] == expected_sf_players[(0, "Red")]
    assert sfs_ready[0]["blue_student_id"] == expected_sf_players[(0, "Blue")]
    assert sfs_ready[1]["red_student_id"] == expected_sf_players[(1, "Red")]
    assert sfs_ready[1]["blue_student_id"] == expected_sf_players[(1, "Blue")]

    # Confirm both Semi-Finals -> Red wins SF1, Blue wins SF2
    sf1_res = tour_api.confirm_tournament_match(
        sfs_ready[0]["id"],
        TournamentMatchConfirm(red_score=6, blue_score=3),
        actor=master_actor,
    )
    assert sf1_res["next_corner"] == "Red"
    assert sf1_res["next_match_ready"] is False

    sf2_res = tour_api.confirm_tournament_match(
        sfs_ready[1]["id"],
        TournamentMatchConfirm(red_score=2, blue_score=5),
        actor=master_actor,
    )
    assert sf2_res["next_corner"] == "Blue"
    assert sf2_res["next_match_ready"] is True

    det_after_sf = tour_api.get_tournament_detail(tid, actor=master_actor)
    final_ready = [m for m in det_after_sf["matches"] if m["round_number"] == 3][0]
    assert final_ready["red_student_id"] == sf1_res["winner_student_id"]
    assert final_ready["blue_student_id"] == sf2_res["winner_student_id"]

    # Contradicting winner_corner vs score must fail with 400
    with pytest.raises(HTTPException) as mismatch_exc:
        tour_api.confirm_tournament_match(
            final_ready["id"],
            TournamentMatchConfirm(red_score=7, blue_score=1, winner_corner="Blue"),
            actor=master_actor,
        )
    assert mismatch_exc.value.status_code == 400

    # Confirm Final -> Red wins & is crowned Champion
    final_res = tour_api.confirm_tournament_match(
        final_ready["id"],
        TournamentMatchConfirm(red_score=8, blue_score=0, win_reason="Winning Gap (8 pts)"),
        actor=master_actor,
    )
    assert final_res["champion_declared"] is True
    assert final_res["next_match_id"] is None

    det_final = tour_api.get_tournament_detail(tid, actor=master_actor)
    assert det_final["tournament"]["status"] == "Completed"
    assert det_final["tournament"]["champion_student_id"] == final_ready["red_student_id"]

    statuses = {p["student_id"]: p["status"] for p in det_final["participants"]}
    assert statuses[final_ready["red_student_id"]] == "Champion"
    eliminated_count = sum(1 for st in statuses.values() if st == "Eliminated")
    assert eliminated_count == 7

    # Clean up 8-player test records
    tour_api.delete_tournament(tid, actor=master_actor)
    for f in fighters:
        api.delete_student(f["id"], actor=master_actor)


def test_master_only_database_backup_and_restore():
    import base64
    from backend.database import _translate_sqlite_sql_to_pg, _should_append_returning_id

    # Verify PostgreSQL SQL translator rules
    assert "%s" in _translate_sqlite_sql_to_pg("SELECT * FROM students WHERE id = ? AND notes != '?'")
    assert "'?'" in _translate_sqlite_sql_to_pg("SELECT * FROM students WHERE id = ? AND notes != '?'")
    assert "ON CONFLICT DO NOTHING" in _translate_sqlite_sql_to_pg(
        "INSERT OR IGNORE INTO academy_settings (key, value) VALUES (?, ?)"
    )
    assert "ON CONFLICT (key) DO UPDATE" in _translate_sqlite_sql_to_pg(
        "INSERT OR REPLACE INTO academy_settings (key, value) VALUES (?, ?)"
    )
    assert _should_append_returning_id("INSERT INTO students (name) VALUES (%s)") is True
    assert _should_append_returning_id("INSERT INTO academy_settings (key, value) VALUES (%s, %s)") is False

    master_res = api.master_login(LoginRequest(username="master1", password="MasterPassword123"))
    master_actor = _actor_from_token(master_res["token"])

    # Verify system role definitions, account creation history, and recovery tables
    conn = get_connection()
    roles_cnt = conn.execute("SELECT COUNT(*) FROM user_roles_permissions").fetchone()[0]
    hist_cnt = conn.execute("SELECT COUNT(*) FROM account_creation_history").fetchone()[0]
    rec_cnt = conn.execute("SELECT COUNT(*) FROM password_recovery_records").fetchone()[0]
    conn.close()
    assert roles_cnt == 2
    assert hist_cnt >= 1
    assert rec_cnt >= 1

    # Create an Admin and verify Admin is blocked (403) from Master-only database routes
    adm = api.create_admin_account(
        AdminAccountCreate(
            username="db_test_admin",
            full_name="DB Test Admin",
            password="AdminPassword123",
            is_active=True,
        ),
        actor=master_actor,
    )
    adm_res = api.admin_login(LoginRequest(username="db_test_admin", password="AdminPassword123"))
    adm_actor = _actor_from_token(adm_res["token"])
    with pytest.raises(HTTPException) as e_db_forbidden:
        db_admin.get_database_status(actor=auth_mod.require_master_admin(adm_actor))
    assert e_db_forbidden.value.status_code == 403

    # Master Admin gets live DB status & creates a snapshot
    st = db_admin.get_database_status(actor=master_actor)
    assert st["exists"] is True
    assert st["size_bytes"] > 0

    bkp = db_admin.create_database_backup(actor=master_actor)
    bkp_name = bkp["backup"]["filename"]

    # Download live backup returns valid SQLite file
    dl_resp = db_admin.download_database(filename=None, actor=master_actor)
    dl_bytes = Path(dl_resp.path).read_bytes()
    assert dl_bytes.startswith(b"SQLite format 3\x00")
    if dl_resp.background is not None:
        dl_resp.background.func()

    # Add a student with DOB & guardian contact AFTER the backup
    temp_stu = api.create_student(
        StudentCreate(
            student_code="KRT-BKP-1",
            name="Post Backup Student",
            date_of_birth="2013-05-14",
            age=13,
            gender="Male",
            phone="9000099999",
            parent_guardian_contact="Guardian 9000088888",
            joining_date="2026-12-04",
        ),
        actor=master_actor,
    )
    assert temp_stu["date_of_birth"] == "2013-05-14"
    assert temp_stu["parent_guardian_contact"] == "Guardian 9000088888"
    assert len(api.list_students(search="Post Backup Student", batch_id=None, gender=None, status=None, created_by_admin_id=None, actor=master_actor)) == 1

    # Invalid file upload must be rejected (400)
    with pytest.raises(HTTPException) as bad_db:
        db_admin.restore_database(
            db_admin.DatabaseRestoreRequest(
                filename="bad.db",
                content_base64=base64.b64encode(b"not a sqlite file at all" * 20).decode(),
            ),
            actor=master_actor,
        )
    assert bad_db.value.status_code == 400

    # Restore from the pre-student snapshot -> student disappears & safety backup is created
    res_restore = db_admin.restore_database(
        db_admin.DatabaseRestoreRequest(backup_filename=bkp_name),
        actor=master_actor,
    )
    assert "safety_backup" in res_restore
    assert len(api.list_students(search="Post Backup Student", batch_id=None, gender=None, status=None, created_by_admin_id=None, actor=master_actor)) == 0

    # Clean up backups and test admin
    db_admin.delete_database_backup(bkp_name, actor=master_actor)
    db_admin.delete_database_backup(res_restore["safety_backup"], actor=master_actor)
    api.delete_admin_account(adm["id"], actor=master_actor)


def test_student_photo_upload_and_camera_payload():
    import base64

    master_res = api.master_login(LoginRequest(username="master1", password="MasterPassword123"))
    master_actor = _actor_from_token(master_res["token"])

    # Simulate camera JPEG data URL capture
    fake_jpg = b"\xff\xd8\xff\xe0" + b"0" * 64 + b"\xff\xd9"
    data_url = f"data:image/jpeg;base64,{base64.b64encode(fake_jpg).decode()}"
    res = tour_api.upload_student_photo(
        tour_api.StudentPhotoUpload(filename="camera_test.jpg", content_base64=data_url),
        actor=master_actor,
    )
    assert res["photo_url"].startswith("/api/public/media/students/")
    assert res["photo_url"].endswith(".jpg")

    fname = Path(res["photo_url"]).name
    media_resp = tour_api.get_student_photo(fname)
    assert Path(media_resp.path).read_bytes() == fake_jpg

    # Clean up uploaded test file
    Path(media_resp.path).unlink(missing_ok=True)


def test_live_kumite_homepage_timer_and_progression():
    from backend.models import TournamentMatchScoreUpdate, TournamentStartMatchRequest

    master_res = api.master_login(LoginRequest(username="master1", password="MasterPassword123"))
    master_actor = _actor_from_token(master_res["token"])

    # Public config must never expose service key or database credentials
    pub_cfg = tour_api.get_public_client_config()
    assert "service_role" not in str(pub_cfg).lower()
    assert "realtime_channel" in pub_cfg

    # Ensure 4 active students exist for Weekly & Monthly tests
    existing_students = api.list_students(
        search=None, batch_id=None, gender=None, status="Active", created_by_admin_id=None, actor=master_actor
    )
    need = max(0, 4 - len(existing_students))
    batches = api.list_batches(actor=master_actor)
    bid = batches[0]["id"] if batches else None
    for idx in range(need):
        api.create_student(
            StudentCreate(
                student_code=f"LIVE-9{idx}",
                name=f"Live Fighter {idx}",
                age=17,
                gender="Male",
                phone=f"911110000{idx}",
                joining_date="2026-12-01",
                batch_id=bid,
                belt_rank="Black Belt",
                monthly_fee=1500,
                status="Active",
            ),
            actor=master_actor,
        )
    fighters = api.list_students(
        search=None, batch_id=None, gender=None, status="Active", created_by_admin_id=None, actor=master_actor
    )[:4]
    f_ids = [s["id"] for s in fighters]

    # Create independent Weekly and Monthly tournaments
    weekly = tour_api.create_tournament(
        TournamentCreate(
            name="Weekly Live Cup",
            tournament_type="Weekly",
            scheduled_date="2026-12-05",
            pairing_mode="manual",
            is_enabled=True,
            is_published=True,
        ),
        actor=master_actor,
    )
    monthly = tour_api.create_tournament(
        TournamentCreate(
            name="Monthly Live Championship",
            tournament_type="Monthly",
            scheduled_date="2026-12-05",
            pairing_mode="manual",
            is_enabled=True,
            is_published=True,
        ),
        actor=master_actor,
    )
    w_id = weekly["tournament"]["id"]
    m_id = monthly["tournament"]["id"]

    for tid in (w_id, m_id):
        tour_api.register_participants(
            tid,
            TournamentRegisterParticipants(student_ids=f_ids),
            actor=master_actor,
        )
        tour_api.generate_knockout_bracket(
            tid,
            TournamentGenerateBracket(pairing_mode="manual", ordered_student_ids=f_ids),
            actor=master_actor,
        )

    # Initially no match is Live or Paused -> top homepage live_matches empty
    pub0 = tour_api.get_public_live_tournaments()
    assert pub0["live_matches"] == []
    assert pub0["primary_live_match"] is None
    assert any(t["id"] == w_id for t in pub0["weekly_tournaments"])
    assert any(t["id"] == m_id for t in pub0["monthly_tournaments"])

    # Admin clicks START TOURNAMENT on Weekly -> first Semi-Final goes LIVE on Homepage immediately
    w_started = tour_api.start_tournament(w_id, actor=master_actor)
    sf1_id = w_started["started_match_id"]
    assert sf1_id is not None

    pub1 = tour_api.get_public_live_tournaments()
    assert len(pub1["live_matches"]) == 1
    assert pub1["primary_live_match"]["id"] == sf1_id
    assert pub1["primary_live_match"]["status"] == "Live"

    # Admin resumes timer & adds points + penalty -> immediately persisted in live public feed
    tour_api.resume_tournament_match(sf1_id, actor=master_actor)
    tour_api.save_live_match_score(
        sf1_id,
        TournamentMatchScoreUpdate(
            red_score=3,
            blue_score=1,
            red_ippon=1,
            blue_yuko=1,
            red_penalties=1,
            senshu="Red",
            duration_seconds=120,
            elapsed_seconds=5,
        ),
        actor=master_actor,
    )
    pub2 = tour_api.get_public_live_tournaments()
    live_m = pub2["primary_live_match"]
    assert live_m["red_score"] == 3
    assert live_m["blue_score"] == 1
    assert live_m["red_penalties"] == 1
    assert live_m["senshu"] == "Red"
    assert live_m["timer_state"] == "Running"
    assert live_m["timer_started_at"] != ""

    # Admin pauses match -> stays visible on Homepage with PAUSED status & preserved timer
    paused_res = tour_api.pause_tournament_match(sf1_id, actor=master_actor)
    assert paused_res["status"] == "Paused"
    pub3 = tour_api.get_public_live_tournaments()
    assert len(pub3["live_matches"]) == 1
    assert pub3["primary_live_match"]["status"] == "Paused"
    assert pub3["primary_live_match"]["timer_state"] == "Paused"

    # Confirm SF1 -> winner advances, next_ready_match (SF2) is returned, live banner hides until SF2 starts
    conf1 = tour_api.confirm_tournament_match(
        sf1_id,
        TournamentMatchConfirm(
            red_score=3,
            blue_score=1,
            red_ippon=1,
            blue_yuko=1,
            win_reason="Points (Full Time)",
        ),
        actor=master_actor,
    )
    assert conf1["next_ready_match"] is not None
    sf2_id = conf1["next_ready_match"]["id"]
    pub4 = tour_api.get_public_live_tournaments()
    assert pub4["live_matches"] == []
    assert pub4["latest_completed_match"]["id"] == sf1_id

    # Admin starts Monthly match independently -> Monthly bout goes live!
    m_detail = tour_api.get_tournament_detail(m_id, actor=master_actor)
    m_sf1 = [m for m in m_detail["matches"] if m["round_number"] == 1][0]
    tour_api.start_tournament_match(
        m_sf1["id"],
        TournamentStartMatchRequest(start_timer=True),
        actor=master_actor,
    )
    pub5 = tour_api.get_public_live_tournaments()
    assert len(pub5["live_matches"]) == 1
    assert pub5["primary_live_match"]["tournament_type"] == "Monthly"

    # Clean up temporary test tournaments
    tour_api.delete_tournament(w_id, actor=master_actor)
    tour_api.delete_tournament(m_id, actor=master_actor)


def test_live_camera_broadcast_rbac_signaling_and_lifecycle():
    from collections import deque
    import json
    import types
    from fastapi import WebSocketDisconnect
    import jwt as pyjwt
    from backend import broadcast as b_api
    from backend.models import LiveBroadcastStartRequest

    master_res = api.master_login(LoginRequest(username="master1", password="MasterPassword123"))
    master_actor = _actor_from_token(master_res["token"])

    adm = api.create_admin_account(
        AdminAccountCreate(
            username="cam_admin",
            full_name="Camera Staff",
            password="CamPassword123",
            recovery_key="cam-rec-1",
            is_active=True,
        ),
        actor=master_actor,
    )
    adm_res = api.admin_login(LoginRequest(username="cam_admin", password="CamPassword123"))
    admin_actor = _actor_from_token(adm_res["token"])

    existing_students = api.list_students(
        search=None, batch_id=None, gender=None, status="Active", created_by_admin_id=None, actor=master_actor
    )
    need = max(0, 2 - len(existing_students))
    for idx in range(need):
        api.create_student(
            StudentCreate(
                student_code=f"CAM-8{idx}",
                name=f"Cam Fighter {idx}",
                age=18,
                gender="Male",
                phone=f"922220000{idx}",
                joining_date="2026-12-01",
                belt_rank="Black Belt",
                monthly_fee=1500,
                status="Active",
            ),
            actor=master_actor,
        )
    fighters = api.list_students(
        search=None, batch_id=None, gender=None, status="Active", created_by_admin_id=None, actor=master_actor
    )[:2]
    f_ids = [s["id"] for s in fighters]

    t_det = tour_api.create_tournament(
        TournamentCreate(
            name="Broadcast Cup",
            tournament_type="Weekly",
            scheduled_date="2026-12-05",
            pairing_mode="manual",
            is_enabled=True,
            is_published=True,
        ),
        actor=master_actor,
    )
    tid = t_det["tournament"]["id"]
    tour_api.register_participants(tid, TournamentRegisterParticipants(student_ids=f_ids), actor=master_actor)
    tour_api.generate_knockout_bracket(
        tid, TournamentGenerateBracket(pairing_mode="manual", ordered_student_ids=f_ids), actor=master_actor
    )
    detail = tour_api.get_tournament_detail(tid, actor=master_actor)
    mid = [m for m in detail["matches"] if not m["is_bye"]][0]["id"]

    # Master Admin starts broadcast -> match automatically becomes Live & visible on homepage
    b_started = b_api.start_live_broadcast(
        LiveBroadcastStartRequest(tournament_id=tid, match_id=mid, camera_quality="720p"),
        actor=master_actor,
    )
    bid = b_started["broadcast"]["id"]
    room_id = b_started["stream_room_id"]
    assert b_started["broadcast"]["broadcast_status"] == "LIVE"
    assert b_started["broadcast"]["match_status"] == "Live"

    pub_live = tour_api.get_public_live_tournaments()
    assert pub_live["active_broadcast"]["id"] == bid
    assert pub_live["active_broadcast"]["broadcast_status"] == "LIVE"

    # Admin cannot override or stop Master Admin's active broadcast (403)
    with pytest.raises(HTTPException) as exc_lock:
        b_api.pause_live_broadcast(bid, actor=admin_actor)
    assert exc_lock.value.status_code == 403

    with pytest.raises(HTTPException) as exc_stop:
        b_api.stop_live_broadcast(bid, actor=admin_actor)
    assert exc_stop.value.status_code == 403

    # Duplicate active broadcast on same match blocked
    with pytest.raises(HTTPException) as exc_dup:
        b_api.start_live_broadcast(
            LiveBroadcastStartRequest(tournament_id=tid, match_id=mid, camera_quality="480p"),
            actor=master_actor,
        )
    assert exc_dup.value.status_code == 400

    # Master Pause & Resume
    p_res = b_api.pause_live_broadcast(bid, actor=master_actor)
    assert p_res["broadcast"]["broadcast_status"] == "PAUSED"
    r_res = b_api.resume_live_broadcast(bid, actor=master_actor)
    assert r_res["broadcast"]["broadcast_status"] == "LIVE"

    # WebRTC multi-viewer WebSocket signaling check (auth + offer/answer + viewer_count)
    @types.coroutine
    def _coop_yield():
        yield

    class _FakeWS:
        def __init__(self):
            self.inbox = deque()
            self.outbox = deque()
            self.accepted = False
            self.closed_code = None

        async def accept(self):
            self.accepted = True

        async def close(self, code=1000, reason=""):
            self.closed_code = code

        async def send_text(self, text: str):
            self.outbox.append(json.loads(text))

        async def receive_text(self) -> str:
            while not self.inbox:
                await _coop_yield()
            item = self.inbox.popleft()
            if item is None:
                raise WebSocketDisconnect(code=1000)
            return item

    def _step(coros, ticks=10):
        for _ in range(ticks):
            for c in list(coros):
                try:
                    c.send(None)
                except StopIteration:
                    coros.remove(c)

    bad_ws = _FakeWS()
    _step([b_api.broadcast_signaling_ws(bad_ws, room_id, role="publisher", token="invalid", viewer_id="")])
    assert bad_ws.closed_code == 4403

    admin_ws = _FakeWS()
    _step([b_api.broadcast_signaling_ws(admin_ws, room_id, role="publisher", token=adm_res["token"], viewer_id="")])
    assert admin_ws.closed_code == 4403

    pub_ws = _FakeWS()
    v_ws = _FakeWS()
    tasks = [
        b_api.broadcast_signaling_ws(pub_ws, room_id, role="publisher", token=master_res["token"], viewer_id="")
    ]
    _step(tasks, 5)
    assert pub_ws.outbox.popleft()["type"] == "viewer_count"

    tasks.append(b_api.broadcast_signaling_ws(v_ws, room_id, role="viewer", token="", viewer_id="spectator-1"))
    _step(tasks, 5)
    welcome = v_ws.outbox.popleft()
    assert welcome["type"] == "welcome" and welcome["viewer_count"] == 1
    assert pub_ws.outbox.popleft()["type"] == "viewer_joined"
    assert pub_ws.outbox.popleft()["viewer_count"] == 1

    pub_ws.inbox.append(json.dumps({"type": "offer", "viewer_id": "spectator-1", "sdp": {"type": "offer"}}))
    _step(tasks, 5)
    assert v_ws.outbox.popleft()["type"] == "offer"

    v_ws.inbox.append(json.dumps({"type": "answer", "sdp": {"type": "answer"}}))
    _step(tasks, 5)
    ans = pub_ws.outbox.popleft()
    assert ans["type"] == "answer" and ans["viewer_id"] == "spectator-1"

    v_ws.inbox.append(None)
    pub_ws.inbox.append(None)
    _step(tasks, 10)
    assert tasks == []

    # Confirming match automatically ends the active broadcast & preserves history
    tour_api.confirm_tournament_match(
        mid,
        TournamentMatchConfirm(red_score=4, blue_score=1, red_ippon=1, red_yuko=1, blue_yuko=1, win_reason="Points"),
        actor=master_actor,
    )
    pub_after = tour_api.get_public_live_tournaments()
    assert pub_after["active_broadcast"] is None
    assert pub_after["latest_ended_broadcast"]["id"] == bid
    assert pub_after["latest_ended_broadcast"]["broadcast_status"] == "ENDED"

    # Admin can manage own broadcast cleanly + LiveKit JWT token minting check (never exposes secret)
    t2 = tour_api.create_tournament(
        TournamentCreate(
            name="Admin Camera Open",
            tournament_type="Monthly",
            scheduled_date="2026-12-05",
            pairing_mode="manual",
            is_enabled=True,
            is_published=True,
        ),
        actor=admin_actor,
    )
    t2_id = t2["tournament"]["id"]
    tour_api.register_participants(t2_id, TournamentRegisterParticipants(student_ids=f_ids), actor=admin_actor)
    tour_api.generate_knockout_bracket(
        t2_id, TournamentGenerateBracket(pairing_mode="manual", ordered_student_ids=f_ids), actor=admin_actor
    )
    m2_id = [m for m in tour_api.get_tournament_detail(t2_id, actor=admin_actor)["matches"] if not m["is_bye"]][0]["id"]

    os.environ["LIVEKIT_URL"] = "wss://demo.livekit.cloud"
    os.environ["LIVEKIT_API_KEY"] = "lk_key_test"
    os.environ["LIVEKIT_API_SECRET"] = "lk_super_secret_do_not_expose"
    try:
        ab = b_api.start_live_broadcast(
            LiveBroadcastStartRequest(tournament_id=t2_id, match_id=m2_id, camera_quality="1080p"),
            actor=admin_actor,
        )
        assert ab["streaming_provider"] == "livekit"
        pub_claims = pyjwt.decode(ab["publisher_token"], "lk_super_secret_do_not_expose", algorithms=["HS256"])
        assert pub_claims["video"]["canPublish"] is True

        v_cfg = b_api.get_public_viewer_config(ab["broadcast"]["id"])
        assert "lk_super_secret_do_not_expose" not in str(v_cfg)
        v_claims = pyjwt.decode(v_cfg["viewer_token"], "lk_super_secret_do_not_expose", algorithms=["HS256"])
        assert v_claims["video"]["canPublish"] is False
        assert v_claims["video"]["canSubscribe"] is True
    finally:
        os.environ.pop("LIVEKIT_URL", None)
        os.environ.pop("LIVEKIT_API_KEY", None)
        os.environ.pop("LIVEKIT_API_SECRET", None)

    stopped = b_api.stop_live_broadcast(ab["broadcast"]["id"], actor=admin_actor)
    assert stopped["broadcast"]["broadcast_status"] == "ENDED"

    tour_api.delete_tournament(tid, actor=master_actor)
    tour_api.delete_tournament(t2_id, actor=master_actor)
    api.delete_admin_account(adm["id"], actor=master_actor)


def test_frontend_dist_exists():
    dist_index = Path(__file__).resolve().parent.parent / "frontend" / "dist" / "index.html"
    assert dist_index.exists()
    content = dist_index.read_text(encoding="utf-8")
    assert "Karate Academy" in content
