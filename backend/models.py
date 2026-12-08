from typing import List, Literal, Optional
from pydantic import BaseModel, Field


class AcademySettingsUpdate(BaseModel):
    academy_name: str = Field(..., min_length=1, max_length=120)
    academy_subtitle: str = Field("", max_length=200)
    academy_phone: str = Field("", max_length=40)
    academy_address: str = Field("", max_length=240)
    currency_symbol: str = Field("₹", min_length=1, max_length=5)


class BatchCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    description: str = Field("", max_length=240)
    default_fee: float = Field(1500, ge=0)


class BatchUpdate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    description: str = Field("", max_length=240)
    default_fee: float = Field(1500, ge=0)


class StudentCreate(BaseModel):
    student_code: Optional[str] = Field(None, max_length=30)
    name: str = Field(..., min_length=1, max_length=120)
    date_of_birth: str = Field("", max_length=20)
    age: int = Field(..., ge=3, le=100)
    gender: Literal["Male", "Female", "Other"]
    phone: str = Field(..., min_length=4, max_length=30)
    parent_guardian_contact: str = Field("", max_length=60)
    address: str = Field("", max_length=250)
    joining_date: str = Field(..., min_length=8, max_length=20)
    batch_id: Optional[int] = None
    belt_rank: str = Field("White Belt", max_length=60)
    monthly_fee: float = Field(1500, ge=0)
    status: Literal["Active", "Inactive"] = "Active"
    photo_url: str = Field("", max_length=300)
    notes: str = Field("", max_length=400)


class StudentUpdate(StudentCreate):
    pass


class AttendanceItem(BaseModel):
    student_id: int
    status: Literal["Present", "Absent"]
    remarks: str = Field("", max_length=200)


class AttendanceBulkMark(BaseModel):
    date: str = Field(..., min_length=8, max_length=20)
    records: List[AttendanceItem]


class StudentFeeSet(BaseModel):
    student_id: int
    monthly_fee: float = Field(..., ge=0)
    billing_month: Optional[str] = None
    apply_mode: Literal["recurring", "month_only"] = "recurring"


class FeePaymentCreate(BaseModel):
    student_id: int
    billing_month: str = Field(..., pattern=r"^\d{4}-\d{2}$")
    amount_paid: float = Field(..., gt=0)
    payment_date: str = Field(..., min_length=8, max_length=20)
    payment_method: Literal["Cash", "UPI", "Card", "Bank Transfer"] = "Cash"
    notes: str = Field("", max_length=250)


class TimetableCreate(BaseModel):
    weekday: Literal[
        "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"
    ]
    start_time: str = Field(..., pattern=r"^\d{2}:\d{2}$")
    end_time: str = Field(..., pattern=r"^\d{2}:\d{2}$")
    batch_id: Optional[int] = None
    instructor: str = Field(..., min_length=1, max_length=100)
    session_focus: str = Field("General Karate & Kata", max_length=140)
    room: str = Field("Main Dojo Hall", max_length=80)


class TimetableUpdate(TimetableCreate):
    pass


class ClassRuleCreate(BaseModel):
    rule_number: Optional[int] = Field(None, ge=1)
    title: str = Field(..., min_length=1, max_length=140)
    description: str = Field(..., min_length=1, max_length=500)
    category: str = Field("Dojo Etiquette", max_length=60)
    is_active: bool = True


class ClassRuleUpdate(ClassRuleCreate):
    pass


class ScorecardConfigUpdate(BaseModel):
    kata_scoring_method: Literal[
        "drop_high_low_sum", "drop_high_low_avg", "all_sum", "all_avg"
    ] = "drop_high_low_sum"
    kata_min_score: float = Field(0.0, ge=0.0, le=10.0)
    kata_max_score: float = Field(10.0, gt=0.0, le=100.0)
    kumite_default_duration: int = Field(120, ge=15, le=1800)
    kumite_mercy_spread: int = Field(8, ge=0, le=50)
    kumite_max_penalties: int = Field(4, ge=1, le=10)
    kumite_use_senshu: bool = True


class KataScoreCreate(BaseModel):
    student_id: int
    competition_name: str = Field(..., min_length=1, max_length=140)
    kata_name: str = Field("", max_length=120)
    age_category: str = Field(..., min_length=1, max_length=80)
    belt_category: str = Field(..., min_length=1, max_length=80)
    round_number: str = Field(..., min_length=1, max_length=40)
    judge1: float = Field(..., ge=0.0, le=100.0)
    judge2: float = Field(..., ge=0.0, le=100.0)
    judge3: float = Field(..., ge=0.0, le=100.0)
    judge4: float = Field(..., ge=0.0, le=100.0)
    judge5: float = Field(..., ge=0.0, le=100.0)
    scoring_method: Literal[
        "drop_high_low_sum", "drop_high_low_avg", "all_sum", "all_avg"
    ] = "drop_high_low_sum"
    notes: str = Field("", max_length=300)
    event_date: str = Field(..., min_length=8, max_length=20)


class KataScoreUpdate(KataScoreCreate):
    pass


class KumiteMatchCreate(BaseModel):
    tournament_id: Optional[int] = None
    competition_name: str = Field(..., min_length=1, max_length=140)
    category: str = Field("", max_length=100)
    round_number: str = Field(..., min_length=1, max_length=40)
    red_student_id: int
    blue_student_id: int
    red_score: int = Field(0, ge=0)
    blue_score: int = Field(0, ge=0)
    red_yuko: int = Field(0, ge=0)
    red_wazaari: int = Field(0, ge=0)
    red_ippon: int = Field(0, ge=0)
    blue_yuko: int = Field(0, ge=0)
    blue_wazaari: int = Field(0, ge=0)
    blue_ippon: int = Field(0, ge=0)
    red_penalties: int = Field(0, ge=0)
    blue_penalties: int = Field(0, ge=0)
    senshu: Literal["None", "Red", "Blue"] = "None"
    duration_seconds: int = Field(120, ge=1)
    elapsed_seconds: int = Field(0, ge=0)
    winner_corner: Literal["Red", "Blue", "Draw"] = "Draw"
    win_reason: str = Field("Points", max_length=80)
    match_date: str = Field(..., min_length=8, max_length=20)
    notes: str = Field("", max_length=300)


class KumiteMatchUpdate(KumiteMatchCreate):
    pass


class MasterSetupRequest(BaseModel):
    username: str = Field(..., min_length=3, max_length=60)
    full_name: str = Field("Master Admin", min_length=1, max_length=100)
    password: str = Field(..., min_length=6, max_length=128)
    recovery_key: str = Field(..., min_length=4, max_length=80)


class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=60)
    password: str = Field(..., min_length=1, max_length=128)


class ForgotPasswordRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=60)
    recovery_key: str = Field(..., min_length=1, max_length=80)
    new_password: str = Field(..., min_length=6, max_length=128)


class MasterProfileUpdate(BaseModel):
    username: str = Field(..., min_length=3, max_length=60)
    full_name: str = Field(..., min_length=1, max_length=100)
    current_password: str = Field(..., min_length=1, max_length=128)
    new_password: Optional[str] = Field(None, min_length=6, max_length=128)
    new_recovery_key: Optional[str] = Field(None, min_length=4, max_length=80)


class AdminAccountCreate(BaseModel):
    username: str = Field(..., min_length=3, max_length=60)
    full_name: str = Field(..., min_length=1, max_length=100)
    password: str = Field(..., min_length=6, max_length=128)
    recovery_key: str = Field("", max_length=80)
    is_active: bool = True


class AdminAccountUpdate(BaseModel):
    username: str = Field(..., min_length=3, max_length=60)
    full_name: str = Field(..., min_length=1, max_length=100)
    password: Optional[str] = Field(None, max_length=128)
    recovery_key: Optional[str] = Field(None, max_length=80)
    is_active: bool = True


# ---------------- KUMITE TOURNAMENT MODELS ----------------


class TournamentSettingsUpdate(BaseModel):
    weekly_tournament_enabled: bool = True
    monthly_tournament_enabled: bool = True


class TournamentCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=140)
    tournament_type: Literal["Weekly", "Monthly"]
    scheduled_date: str = Field(..., min_length=8, max_length=20)
    pairing_mode: Literal["random", "manual"] = "random"
    is_enabled: bool = True
    is_published: bool = True
    match_duration_seconds: int = Field(120, ge=15, le=1800)
    winning_gap: int = Field(8, ge=0, le=50)
    max_penalties: int = Field(4, ge=1, le=10)
    use_senshu: bool = True
    notes: str = Field("", max_length=400)


class TournamentUpdate(TournamentCreate):
    pass


class TournamentCategoryCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    age_group: str = Field("All Ages", max_length=60)
    min_age: int = Field(0, ge=0, le=100)
    max_age: int = Field(100, ge=0, le=100)
    gender: Literal["All", "Male", "Female", "Other"] = "All"
    belt_group: str = Field("All Belts", max_length=100)


class TournamentRegisterParticipants(BaseModel):
    select_all_eligible: bool = False
    student_ids: List[int] = Field(default_factory=list)
    category_id: Optional[int] = None
    min_age: Optional[int] = Field(None, ge=0, le=100)
    max_age: Optional[int] = Field(None, ge=0, le=100)
    gender: Optional[Literal["All", "Male", "Female", "Other"]] = None
    belt_rank: Optional[str] = None


class TournamentGenerateBracket(BaseModel):
    pairing_mode: Literal["random", "manual"] = "random"
    category_id: Optional[int] = None
    ordered_student_ids: Optional[List[int]] = None


class TournamentPairingItem(BaseModel):
    match_id: int
    red_student_id: Optional[int] = None
    blue_student_id: Optional[int] = None


class TournamentPairingsUpdate(BaseModel):
    pairings: List[TournamentPairingItem]


class TournamentMatchScoreUpdate(BaseModel):
    red_score: int = Field(0, ge=0)
    blue_score: int = Field(0, ge=0)
    red_yuko: int = Field(0, ge=0)
    red_wazaari: int = Field(0, ge=0)
    red_ippon: int = Field(0, ge=0)
    blue_yuko: int = Field(0, ge=0)
    blue_wazaari: int = Field(0, ge=0)
    blue_ippon: int = Field(0, ge=0)
    red_penalties: int = Field(0, ge=0)
    blue_penalties: int = Field(0, ge=0)
    senshu: Literal["None", "Red", "Blue"] = "None"
    duration_seconds: int = Field(120, ge=0)
    elapsed_seconds: int = Field(0, ge=0)
    timer_state: Optional[Literal["Idle", "Running", "Paused", "Finished"]] = None
    notes: str = Field("", max_length=300)


class TournamentMatchConfirm(TournamentMatchScoreUpdate):
    winner_corner: Optional[Literal["Red", "Blue"]] = None
    kiken_corner: Literal["None", "Red", "Blue"] = "None"
    hantei_winner: Literal["None", "Red", "Blue"] = "None"
    win_reason: str = Field("Points", min_length=1, max_length=100)


class TournamentMatchCorrect(TournamentMatchConfirm):
    winner_corner: Literal["Red", "Blue"]
    correction_reason: str = Field(..., min_length=3, max_length=300)


class TournamentPublishUpdate(BaseModel):
    is_published: bool


class TournamentEnableUpdate(BaseModel):
    is_enabled: bool


class TournamentStartMatchRequest(BaseModel):
    start_timer: bool = False
    duration_seconds: Optional[int] = Field(None, ge=10, le=3600)


class TournamentMatchScheduleUpdate(BaseModel):
    match_number: Optional[int] = Field(None, ge=1, le=9999)
    scheduled_time: Optional[str] = Field(None, max_length=20)
    weight_category: Optional[str] = Field(None, max_length=60)
    age_category: Optional[str] = Field(None, max_length=60)
    status: Optional[
        Literal["Scheduled", "Upcoming", "Live", "Paused", "Postponed"]
    ] = None
