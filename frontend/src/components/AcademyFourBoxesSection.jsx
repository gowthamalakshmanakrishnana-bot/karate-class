import React, { useMemo, useState } from "react";
import {
  ArrowRight,
  Calendar,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Crown,
  Flame,
  GitBranch,
  HeartHandshake,
  Medal,
  Radio,
  ScrollText,
  Shield,
  Shirt,
  Swords,
  Trophy,
  Users,
  X,
} from "lucide-react";
import StudentAvatar from "./StudentAvatar";
import MatchScheduleCard from "./MatchScheduleCard";
import { TournamentDetailCard } from "./PublicTournamentsSection";
import { formatDateNice, formatTime12h, WEEKDAYS } from "../utils/format";

const DEFAULT_DOJO_GUIDELINES = [
  {
    id: "guide-attendance",
    rule_number: 1,
    category: "Attendance",
    title: "Regular Attendance",
    description:
      "Attend scheduled karate classes regularly and notify Sensei in advance if you must miss a session.",
  },
  {
    id: "guide-discipline",
    rule_number: 2,
    category: "Discipline",
    title: "Dojo Discipline & Focus",
    description:
      "Maintain strict focus during drills, follow instructions promptly, and uphold self-control inside and outside the dojo.",
  },
  {
    id: "guide-uniform",
    rule_number: 3,
    category: "Uniform",
    title: "Clean Karate Gi & Proper Belt",
    description:
      "Arrive in a clean, pressed white Karate Gi with your belt tied neatly and nails trimmed short for training safety.",
  },
  {
    id: "guide-punctuality",
    rule_number: 4,
    category: "Punctuality",
    title: "Punctuality Before Warm-Up",
    description:
      "Reach the dojo at least 10 minutes early so classes begin promptly with bowing ceremony and conditioning warm-ups.",
  },
  {
    id: "guide-respect",
    rule_number: 5,
    category: "Respect",
    title: "Mutual Respect (Rei)",
    description:
      "Bow upon entering and leaving the tatami, greet instructors and senior belts respectfully, and train safely with every partner.",
  },
];

function getRuleIcon(rule) {
  const text = `${rule?.category || ""} ${rule?.title || ""}`.toLowerCase();
  if (text.includes("attend")) return CalendarCheck;
  if (text.includes("punctu") || text.includes("time") || text.includes("early") || text.includes("late")) {
    return Clock;
  }
  if (text.includes("uniform") || text.includes("gi") || text.includes("belt") || text.includes("dress")) {
    return Shirt;
  }
  if (text.includes("respect") || text.includes("bow") || text.includes("rei")) {
    return HeartHandshake;
  }
  if (text.includes("disciplin") || text.includes("etiquette") || text.includes("conduct")) {
    return Shield;
  }
  if (text.includes("train") || text.includes("sparr") || text.includes("kumite") || text.includes("kata")) {
    return Swords;
  }
  return CheckCircle2;
}

function getTournamentDisplayStatus(tournament) {
  if (tournament?.live_match) {
    return tournament.live_match.status === "Paused" ? "Live (Paused)" : "Live";
  }
  if (tournament?.status === "Completed") return "Completed";
  if (tournament?.status === "Active") return "Live";
  return "Upcoming";
}

function FullViewModal({ open, onClose, icon: Icon, title, subtitle, children }) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl max-h-[90vh] overflow-y-auto rounded-3xl bg-white shadow-2xl border border-zinc-200 p-5 sm:p-7 space-y-5 text-zinc-950"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-zinc-200">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-zinc-950 text-white flex items-center justify-center shrink-0 border-b-4 border-red-600">
              <Icon className="w-5 h-5 text-red-500" />
            </div>
            <div className="min-w-0">
              <h3 className="text-lg sm:text-xl font-black tracking-tight text-zinc-950">
                {title}
              </h3>
              {subtitle && <p className="text-xs sm:text-sm text-zinc-500 mt-0.5">{subtitle}</p>}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-700 cursor-pointer shrink-0"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export default function AcademyFourBoxesSection({
  liveData,
  leaderboard,
  homeData,
  loading,
  selectedDay,
  onSelectDay,
}) {
  const [tournamentFilter, setTournamentFilter] = useState("all"); // all | upcoming | live | completed
  const [scheduleStatusFilter, setScheduleStatusFilter] = useState("all"); // all | live | upcoming | completed | postponed
  const [selectedTournamentDetail, setSelectedTournamentDetail] = useState(null);
  const [tournamentModalOpen, setTournamentModalOpen] = useState(false);

  const [leaderboardTab, setLeaderboardTab] = useState("overall"); // overall | monthly
  const [leaderboardModalOpen, setLeaderboardModalOpen] = useState(false);

  const [timetableModalOpen, setTimetableModalOpen] = useState(false);

  const [ruleFilter, setRuleFilter] = useState("All");
  const [rulesModalOpen, setRulesModalOpen] = useState(false);

  // BOX 1 DATA: Monthly Kumite Tournaments only
  const allTournaments = useMemo(() => {
    const map = new Map();
    const completedMonthly = (liveData?.completed_tournaments || []).filter(
      (t) => t.tournament_type === "Monthly"
    );
    const lists = [
      ...(liveData?.monthly_tournaments || []),
      ...completedMonthly,
    ];
    for (const item of lists) {
      if (item && item.tournament_type === "Monthly" && !map.has(item.id)) {
        map.set(item.id, item);
      }
    }
    const items = Array.from(map.values());
    const rankOrder = (t) => {
      const st = getTournamentDisplayStatus(t);
      if (st.startsWith("Live")) return 0;
      if (st === "Upcoming") return 1;
      return 2;
    };
    return items.sort((a, b) => rankOrder(a) - rankOrder(b));
  }, [liveData]);

  const tournamentCounts = useMemo(() => {
    let live = 0;
    let upcoming = 0;
    let completed = 0;
    for (const t of allTournaments) {
      const st = getTournamentDisplayStatus(t);
      if (st.startsWith("Live")) live += 1;
      else if (st === "Completed") completed += 1;
      else upcoming += 1;
    }
    return { live, upcoming, completed, total: allTournaments.length };
  }, [allTournaments]);

  const filteredTournaments = useMemo(() => {
    return allTournaments.filter((t) => {
      const st = getTournamentDisplayStatus(t);
      if (tournamentFilter === "upcoming") return st === "Upcoming";
      if (tournamentFilter === "live") return st.startsWith("Live");
      if (tournamentFilter === "completed") return st === "Completed";
      return true;
    });
  }, [allTournaments, tournamentFilter]);

  const scheduleBuckets = useMemo(() => {
    const sourceTournaments =
      filteredTournaments.length > 0 ? filteredTournaments : allTournaments;
    const allNonBye = [];
    let nextUpId = null;
    for (const t of sourceTournaments) {
      if (!nextUpId && t.next_up_match?.id) {
        nextUpId = t.next_up_match.id;
      }
      for (const m of t.matches || []) {
        if (!m.is_bye) {
          allNonBye.push({
            ...m,
            scheduled_date: m.scheduled_date || t.scheduled_date,
            tournament_name: m.tournament_name || t.name,
          });
        }
      }
    }
    if (!nextUpId) {
      const candidate = allNonBye.find(
        (m) => m.status === "Scheduled" && m.red_student_id && m.blue_student_id
      );
      if (candidate) nextUpId = candidate.id;
    }
    const live = allNonBye.filter(
      (m) => m.status === "Live" || m.status === "Paused"
    );
    const upcoming = allNonBye.filter(
      (m) => m.status === "Scheduled" || m.status === "Postponed"
    );
    const completed = allNonBye.filter((m) => m.status === "Completed");
    const postponed = allNonBye.filter((m) => m.status === "Postponed");
    return { live, upcoming, completed, postponed, nextUpId, total: allNonBye.length };
  }, [allTournaments, filteredTournaments]);

  // BOX 2 DATA: Leaderboard & 1st / 2nd / 3rd Champions (Monthly & Overall)
  const activeRankings = useMemo(() => {
    if (leaderboardTab === "monthly") return leaderboard?.top_monthly || [];
    return leaderboard?.top_overall || [];
  }, [leaderboard, leaderboardTab]);

  const podiumTop3 = useMemo(() => {
    if (activeRankings.length > 0) return activeRankings.slice(0, 3);
    const fallback =
      leaderboard?.top_overall ||
      leaderboard?.top_monthly ||
      [];
    return fallback.slice(0, 3);
  }, [activeRankings, leaderboard]);

  // BOX 3 DATA: Timetable
  const fullTimetable = homeData?.timetable || [];
  const filteredTimetable = useMemo(() => {
    if (selectedDay === "All") return fullTimetable;
    return fullTimetable.filter((t) => t.weekday === selectedDay);
  }, [fullTimetable, selectedDay]);

  // BOX 4 DATA: Academy Class Rules
  const dbRules = homeData?.rules || [];
  const usingDefaultRules = !loading && dbRules.length === 0;
  const allRules = dbRules.length > 0 ? dbRules : usingDefaultRules ? DEFAULT_DOJO_GUIDELINES : [];

  const filteredRules = useMemo(() => {
    if (ruleFilter === "All") return allRules;
    const needle = ruleFilter.toLowerCase();
    return allRules.filter((r) => {
      const hay = `${r.category || ""} ${r.title || ""} ${r.description || ""}`.toLowerCase();
      if (needle === "discipline") {
        return hay.includes("disciplin") || hay.includes("etiquette") || hay.includes("conduct");
      }
      if (needle === "uniform") {
        return hay.includes("uniform") || hay.includes("gi") || hay.includes("belt");
      }
      if (needle === "punctuality") {
        return hay.includes("punctu") || hay.includes("time") || hay.includes("early") || hay.includes("late");
      }
      if (needle === "respect") {
        return hay.includes("respect") || hay.includes("bow") || hay.includes("rei");
      }
      return hay.includes(needle);
    });
  }, [allRules, ruleFilter]);

  const openTournamentDetails = (tournament = null) => {
    setSelectedTournamentDetail(tournament || filteredTournaments[0] || allTournaments[0] || null);
    setTournamentModalOpen(true);
  };

  return (
    <section
      id="academy-hub"
      className="py-16 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto w-full"
    >
      {/* SINGLE-COLUMN VERTICAL LAYOUT — Exact Order: Tournaments -> Leaderboard -> Timetable -> Rules */}
      <div className="flex flex-col gap-8 lg:gap-10">
        {/* =================================================================
            BOX 1 – MONTHLY KUMITE TOURNAMENTS
            Background: Warm Crimson-Tinted Ivory
        ================================================================== */}
        <article
          id="tournaments"
          className="scroll-mt-24 w-full rounded-3xl bg-gradient-to-br from-rose-50 via-white to-red-50/75 border border-red-200/90 shadow-lg overflow-hidden"
        >
          <div className="h-2 w-full bg-gradient-to-r from-red-600 via-zinc-950 to-red-600" />
          <div className="p-6 sm:p-8 space-y-6">
            {/* Header Row */}
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-4 min-w-0">
                <div className="w-14 h-14 rounded-2xl bg-red-600 text-white flex items-center justify-center shrink-0 shadow-md shadow-red-600/25">
                  <Swords className="w-7 h-7" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-extrabold uppercase tracking-[0.22em] text-red-600">
                      Kumite Events
                    </span>
                    {tournamentCounts.live > 0 && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-black uppercase">
                        <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                        {tournamentCounts.live} Live Now
                      </span>
                    )}
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-zinc-950 mt-1">
                    Monthly Kumite Tournaments
                  </h2>
                  <p className="text-sm text-zinc-600 mt-1 max-w-2xl">
                    View upcoming monthly Kumite schedules, match dates, live tournament status, and official knockout brackets.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => openTournamentDetails()}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs sm:text-sm font-extrabold shadow-md shadow-red-600/20 transition-colors cursor-pointer shrink-0"
              >
                <GitBranch className="w-4 h-4" />
                <span>View Details</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

            {/* Filter & Status Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap gap-1.5 rounded-xl bg-white border border-red-200/70 p-1 shadow-2xs">
                {[
                  { id: "all", label: `All (${tournamentCounts.total})` },
                  { id: "upcoming", label: `Upcoming (${tournamentCounts.upcoming})` },
                  { id: "live", label: `Live (${tournamentCounts.live})` },
                  { id: "completed", label: `Completed (${tournamentCounts.completed})` },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setTournamentFilter(tab.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                      tournamentFilter === tab.id
                        ? "bg-red-600 text-white shadow-xs"
                        : "text-zinc-600 hover:text-zinc-950"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs font-bold">
                <span className="px-3 py-1 rounded-full bg-amber-100 text-amber-800">
                  Upcoming: {tournamentCounts.upcoming}
                </span>
                <span className="px-3 py-1 rounded-full bg-emerald-100 text-emerald-800">
                  Completed: {tournamentCounts.completed}
                </span>
              </div>
            </div>

            {/* Tournaments List */}
            {filteredTournaments.length === 0 ? (
              <div className="rounded-2xl bg-white/90 border border-dashed border-red-200 p-8 text-center space-y-2">
                <Swords className="w-8 h-8 text-red-400 mx-auto" />
                <p className="text-sm font-extrabold text-zinc-900">
                  No {tournamentFilter === "all" ? "" : `${tournamentFilter} `}Tournaments Scheduled Right Now
                </p>
                <p className="text-xs text-zinc-500 max-w-lg mx-auto">
                  Monthly Kumite dates, timings, live match status, and full brackets appear here automatically once scheduled by an Admin.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredTournaments.slice(0, 6).map((t) => {
                  const displayStatus = getTournamentDisplayStatus(t);
                  const isLive = displayStatus.startsWith("Live");
                  const isCompleted = displayStatus === "Completed";
                  return (
                    <div
                      key={t.id}
                      className="rounded-2xl bg-white border border-red-200/80 p-5 shadow-xs hover:shadow-md transition-shadow flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="px-2.5 py-0.5 rounded-md text-[10px] font-black uppercase bg-red-600 text-white">
                            {t.tournament_type} Kumite
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase ${
                              isLive
                                ? "bg-red-600 text-white"
                                : isCompleted
                                ? "bg-emerald-600 text-white"
                                : "bg-amber-100 text-amber-800 border border-amber-200"
                            }`}
                          >
                            {isLive && <Radio className="w-2.5 h-2.5 animate-pulse" />}
                            {displayStatus}
                          </span>
                        </div>

                        <h3 className="text-base font-black text-zinc-950 leading-snug">
                          {t.name}
                        </h3>

                        <div className="space-y-1.5 text-xs text-zinc-600">
                          <p className="flex items-center gap-2 font-semibold">
                            <Calendar className="w-3.5 h-3.5 text-red-600 shrink-0" />
                            <span>{formatDateNice(t.scheduled_date)}</span>
                            {t.scheduled_time && (
                              <span className="text-zinc-500">
                                • {formatTime12h(t.scheduled_time)}
                              </span>
                            )}
                          </p>
                          <p className="flex items-center gap-2">
                            <Users className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                            <span>
                              {t.participants?.length ?? 0} Registered Fighters •{" "}
                              {t.completed_matches}/{t.total_matches} Matches
                            </span>
                          </p>
                        </div>

                        {t.champion_name && (
                          <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs font-extrabold text-amber-900 flex items-center gap-1.5">
                            <Crown className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                            <span className="truncate">Champion: {t.champion_name}</span>
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => openTournamentDetails(t)}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-950 hover:bg-red-600 text-white text-xs font-bold transition-colors cursor-pointer"
                      >
                        <GitBranch className="w-3.5 h-3.5" />
                        View Details
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {/* ===============================================================
                MATCH SCHEDULE AREA (1. Live Match | 2. Upcoming | 3. Completed)
            ================================================================ */}
            <div className="pt-4 border-t border-red-200/80 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-zinc-950 text-white flex items-center justify-center shrink-0">
                    <Calendar className="w-4 h-4 text-red-500" />
                  </div>
                  <div>
                    <h3 className="text-base sm:text-lg font-black text-zinc-950">
                      Match Schedule
                    </h3>
                    <p className="text-xs text-zinc-600">
                      Live match status, upcoming schedule cards, categories, and completed bout winners
                    </p>
                  </div>
                </div>

                {scheduleBuckets.total > 0 && (
                  <div className="flex flex-wrap gap-1 rounded-xl bg-white border border-red-200/70 p-1">
                    {[
                      { id: "all", label: `All (${scheduleBuckets.total})` },
                      { id: "live", label: `Live (${scheduleBuckets.live.length})` },
                      { id: "upcoming", label: `Upcoming (${scheduleBuckets.upcoming.length})` },
                      { id: "completed", label: `Completed (${scheduleBuckets.completed.length})` },
                      ...(scheduleBuckets.postponed.length > 0
                        ? [{ id: "postponed", label: `Postponed (${scheduleBuckets.postponed.length})` }]
                        : []),
                    ].map((sTab) => (
                      <button
                        key={sTab.id}
                        type="button"
                        onClick={() => setScheduleStatusFilter(sTab.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold transition-colors cursor-pointer ${
                          scheduleStatusFilter === sTab.id
                            ? "bg-red-600 text-white"
                            : "text-zinc-600 hover:text-zinc-950"
                        }`}
                      >
                        {sTab.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {scheduleBuckets.total === 0 ? (
                <div className="rounded-2xl bg-white/85 border border-dashed border-red-200 p-6 text-center text-xs text-zinc-500 font-medium">
                  No Kumite match schedule is active yet. Once an Admin clicks <strong>Start Tournament</strong>, all scheduled bouts appear here automatically.
                </div>
              ) : (
                <div className="space-y-5">
                  {/* 1. Currently Live Match */}
                  {(scheduleStatusFilter === "all" || scheduleStatusFilter === "live") &&
                    scheduleBuckets.live.length > 0 && (
                      <div className="space-y-2.5">
                        <p className="text-xs font-black uppercase tracking-widest text-red-600 flex items-center gap-1.5">
                          <Radio className="w-3.5 h-3.5 animate-pulse" />
                          1. Currently Live Match
                        </p>
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                          {scheduleBuckets.live.map((m, idx) => (
                            <MatchScheduleCard key={m.id} match={m} index={idx} />
                          ))}
                        </div>
                      </div>
                    )}

                  {/* 2. Upcoming Matches */}
                  {(scheduleStatusFilter === "all" ||
                    scheduleStatusFilter === "upcoming" ||
                    scheduleStatusFilter === "postponed") && (
                    <div className="space-y-2.5">
                      <p className="text-xs font-black uppercase tracking-widest text-blue-700 flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5" />
                        2.{" "}
                        {scheduleStatusFilter === "postponed"
                          ? "Postponed Matches"
                          : "Upcoming Matches"}
                      </p>
                      {(scheduleStatusFilter === "postponed"
                        ? scheduleBuckets.postponed
                        : scheduleBuckets.upcoming
                      ).length === 0 ? (
                        <p className="text-xs text-zinc-500 bg-white/80 rounded-xl border border-zinc-200 p-3.5">
                          No upcoming matches queued right now.
                        </p>
                      ) : (
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                          {(scheduleStatusFilter === "postponed"
                            ? scheduleBuckets.postponed
                            : scheduleBuckets.upcoming
                          ).map((m, idx) => (
                            <MatchScheduleCard
                              key={m.id}
                              match={m}
                              index={idx}
                              isNextUp={m.id === scheduleBuckets.nextUpId}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* 3. Completed Matches */}
                  {(scheduleStatusFilter === "all" || scheduleStatusFilter === "completed") &&
                    scheduleBuckets.completed.length > 0 && (
                      <div className="space-y-2.5">
                        <p className="text-xs font-black uppercase tracking-widest text-emerald-700 flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          3. Completed Matches
                        </p>
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                          {scheduleBuckets.completed.map((m, idx) => (
                            <MatchScheduleCard key={m.id} match={m} index={idx} />
                          ))}
                        </div>
                      </div>
                    )}
                </div>
              )}
            </div>
          </div>
        </article>

        {/* =================================================================
            BOX 2 – TOURNAMENT LEADERBOARD & CHAMPIONS
            Background: Deep Championship Obsidian Arena
        ================================================================== */}
        <article
          id="leaderboard"
          className="scroll-mt-24 w-full rounded-3xl bg-gradient-to-br from-zinc-950 via-zinc-900 to-neutral-900 border border-zinc-800 shadow-lg text-white overflow-hidden"
        >
          <div className="h-2 w-full bg-gradient-to-r from-amber-400 via-red-600 to-amber-400" />
          <div className="p-6 sm:p-8 space-y-6">
            {/* Header Row */}
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-4 min-w-0">
                <div className="w-14 h-14 rounded-2xl bg-amber-400 text-zinc-950 flex items-center justify-center shrink-0 shadow-md shadow-amber-400/20">
                  <Trophy className="w-7 h-7" />
                </div>
                <div className="min-w-0">
                  <span className="text-xs font-extrabold uppercase tracking-[0.22em] text-amber-400">
                    Official Rankings
                  </span>
                  <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-white mt-1">
                    Tournament Leaderboard &amp; Champions
                  </h2>
                  <p className="text-sm text-zinc-300 mt-1 max-w-2xl">
                    Top ranked students, 1st, 2nd, and 3rd place Kumite podium winners, student photos, and championship achievements.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setLeaderboardModalOpen(true)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs sm:text-sm font-extrabold shadow-md transition-colors cursor-pointer shrink-0"
              >
                <Medal className="w-4 h-4" />
                <span>View Leaderboard</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

            {/* Category Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex rounded-xl bg-zinc-800/90 border border-zinc-700 p-1">
                {[
                  { id: "overall", label: "Overall Rankings" },
                  { id: "monthly", label: "Monthly Rankings" },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setLeaderboardTab(tab.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                      leaderboardTab === tab.id
                        ? "bg-amber-400 text-zinc-950 shadow-xs"
                        : "text-zinc-300 hover:text-white"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {/* 1st, 2nd, and 3rd Place Podium Champions */}
            <div className="space-y-3">
              <p className="text-xs font-extrabold uppercase tracking-wider text-amber-400 flex items-center gap-2">
                <Crown className="w-4 h-4" />
                1st, 2nd &amp; 3rd Place Podium Champions
              </p>

              {podiumTop3.length === 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  {[
                    { place: "1st Place • Gold", border: "border-amber-400/50 text-amber-300" },
                    { place: "2nd Place • Silver", border: "border-zinc-500/60 text-zinc-300" },
                    { place: "3rd Place • Bronze", border: "border-orange-400/50 text-orange-300" },
                  ].map((slot) => (
                    <div
                      key={slot.place}
                      className={`rounded-2xl bg-zinc-900/75 border border-dashed ${slot.border} p-5 text-center space-y-1`}
                    >
                      <p className="text-xs font-black uppercase">{slot.place}</p>
                      <p className="text-xs text-zinc-400">
                        Winner details will appear once tournament bouts finish.
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {podiumTop3.map((winner, idx) => {
                    const podium =
                      idx === 0
                        ? {
                            place: "1st Place • Champion",
                            card: "bg-gradient-to-br from-amber-500/20 via-zinc-900 to-zinc-900 border-amber-400/70",
                            badge: "bg-amber-400 text-zinc-950",
                            avatarBg: "bg-amber-400 text-zinc-950",
                          }
                        : idx === 1
                        ? {
                            place: "2nd Place • Runner-Up",
                            card: "bg-gradient-to-br from-zinc-400/15 via-zinc-900 to-zinc-900 border-zinc-400/50",
                            badge: "bg-zinc-300 text-zinc-950",
                            avatarBg: "bg-zinc-300 text-zinc-950",
                          }
                        : {
                            place: "3rd Place • Medalist",
                            card: "bg-gradient-to-br from-orange-600/20 via-zinc-900 to-zinc-900 border-orange-500/60",
                            badge: "bg-orange-500 text-white",
                            avatarBg: "bg-orange-600 text-white",
                          };
                    return (
                      <div
                        key={winner.student_id}
                        className={`rounded-2xl border p-5 flex items-center gap-4 ${podium.card}`}
                      >
                        <StudentAvatar
                          name={winner.name}
                          photoUrl={winner.photo_url}
                          size="lg"
                          bgClass={podium.avatarBg}
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <span
                            className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase ${podium.badge}`}
                          >
                            {podium.place}
                          </span>
                          <h3 className="text-base font-black text-white truncate">
                            {winner.name}
                          </h3>
                          <p className="text-xs text-zinc-400 truncate">
                            {winner.belt_rank} • ID: {winner.student_code}
                          </p>
                          <p className="text-xs font-extrabold text-amber-300">
                            {winner.championships_won} Titles • {winner.matches_won} Wins •{" "}
                            {winner.ranking_points} pts
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Monthly Champions Summary */}
            <div className="pt-1">
              <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-4 space-y-3">
                <p className="text-xs font-extrabold uppercase tracking-wider text-red-400">
                  Recent Monthly Champions
                </p>
                {(leaderboard?.monthly_champions || []).length === 0 ? (
                  <p className="text-xs text-zinc-400 py-3">
                    No monthly champions recorded yet.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {leaderboard.monthly_champions.slice(0, 6).map((c) => (
                      <div
                        key={c.tournament_id}
                        className="flex items-center justify-between gap-3 rounded-xl bg-zinc-950/80 border border-zinc-800 p-2.5"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <StudentAvatar
                            name={c.champion_name}
                            photoUrl={c.champion_photo}
                            size="sm"
                            bgClass="bg-red-600 text-white"
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-black text-white truncate">
                              {c.champion_name}
                            </p>
                            <p className="text-[11px] text-zinc-400 truncate">
                              {c.tournament_name} • {formatDateNice(c.scheduled_date)}
                            </p>
                          </div>
                        </div>
                        <span className="text-[10px] font-black px-2 py-0.5 rounded bg-amber-400/20 text-amber-300 shrink-0">
                          Champion
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </article>

        {/* =================================================================
            BOX 3 – CLASS TIMETABLE
            Background: Cool Sapphire Blue Slate
        ================================================================== */}
        <article
          id="timetable"
          className="scroll-mt-24 w-full rounded-3xl bg-gradient-to-br from-sky-50 via-white to-blue-50/85 border border-blue-200/90 shadow-lg overflow-hidden"
        >
          <div className="h-2 w-full bg-gradient-to-r from-blue-600 via-sky-500 to-blue-700" />
          <div className="p-6 sm:p-8 space-y-6">
            {/* Header Row */}
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-4 min-w-0">
                <div className="w-14 h-14 rounded-2xl bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-md shadow-blue-600/25">
                  <Clock className="w-7 h-7" />
                </div>
                <div className="min-w-0">
                  <span className="text-xs font-extrabold uppercase tracking-[0.22em] text-blue-700">
                    Dojo Schedule
                  </span>
                  <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-zinc-950 mt-1">
                    Class Timetable
                  </h2>
                  <p className="text-sm text-zinc-600 mt-1 max-w-2xl">
                    Clear class days, batch timings, instructors, and training session schedules organized for students and parents.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setTimetableModalOpen(true)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-extrabold shadow-md shadow-blue-600/20 transition-colors cursor-pointer shrink-0"
              >
                <Clock className="w-4 h-4" />
                <span>View Full Timetable</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

            {/* Weekday Filter Pills */}
            <div className="flex flex-wrap gap-1.5">
              {["All", ...WEEKDAYS].map((day) => (
                <button
                  key={day}
                  type="button"
                  onClick={() => onSelectDay(day)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    selectedDay === day
                      ? "bg-blue-600 text-white shadow-xs"
                      : "bg-white border border-blue-200/80 text-zinc-700 hover:bg-blue-50"
                  }`}
                >
                  {day === "All" ? "All Days" : day.slice(0, 3)}
                </button>
              ))}
            </div>

            {/* Clean Timetable Format */}
            <div className="rounded-2xl bg-white border border-blue-200/80 shadow-xs overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-zinc-950 text-white text-xs uppercase">
                    <tr>
                      <th className="py-3.5 px-4">Day</th>
                      <th className="py-3.5 px-4">Timing</th>
                      <th className="py-3.5 px-4">Batch</th>
                      <th className="py-3.5 px-4">Training Focus</th>
                      <th className="py-3.5 px-4">Instructor</th>
                      <th className="py-3.5 px-4">Dojo Area</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {loading ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-zinc-400">
                          Loading class timetable...
                        </td>
                      </tr>
                    ) : filteredTimetable.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-zinc-500 font-medium">
                          No class sessions scheduled yet for {selectedDay === "All" ? "any day" : selectedDay}.
                        </td>
                      </tr>
                    ) : (
                      filteredTimetable.slice(0, 6).map((t) => (
                        <tr key={t.id} className="hover:bg-sky-50/50">
                          <td className="py-3 px-4 font-extrabold text-blue-700">{t.weekday}</td>
                          <td className="py-3 px-4 font-semibold whitespace-nowrap text-zinc-900">
                            <span className="inline-flex items-center gap-1.5">
                              <Clock className="w-3.5 h-3.5 text-blue-500" />
                              {formatTime12h(t.start_time)} – {formatTime12h(t.end_time)}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-bold text-zinc-950">{t.batch_name}</td>
                          <td className="py-3 px-4 text-zinc-700">{t.session_focus || "Kihon & Kata"}</td>
                          <td className="py-3 px-4 text-zinc-700">{t.instructor || "Sensei"}</td>
                          <td className="py-3 px-4 text-zinc-500">{t.room || "Main Tatami"}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </article>

        {/* =================================================================
            BOX 4 – ACADEMY CLASS RULES
            Background: Warm Dojo Parchment Gold
        ================================================================== */}
        <article
          id="rules"
          className="scroll-mt-24 w-full rounded-3xl bg-gradient-to-br from-amber-50/90 via-stone-50 to-orange-50/75 border border-amber-200/90 shadow-lg overflow-hidden"
        >
          <div className="h-2 w-full bg-gradient-to-r from-amber-500 via-orange-600 to-zinc-950" />
          <div className="p-6 sm:p-8 space-y-6">
            {/* Header Row */}
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-4 min-w-0">
                <div className="w-14 h-14 rounded-2xl bg-zinc-950 text-amber-400 flex items-center justify-center shrink-0 border-b-4 border-amber-500 shadow-md">
                  <ScrollText className="w-7 h-7" />
                </div>
                <div className="min-w-0">
                  <span className="text-xs font-extrabold uppercase tracking-[0.22em] text-amber-800">
                    Dojo Kun &amp; Etiquette
                  </span>
                  <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-zinc-950 mt-1">
                    Academy Class Rules
                  </h2>
                  <p className="text-sm text-zinc-700 mt-1 max-w-2xl">
                    Essential dojo rules covering attendance, discipline, clean uniform, punctuality, and mutual respect for every student.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setRulesModalOpen(true)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-950 hover:bg-amber-600 text-white text-xs sm:text-sm font-extrabold shadow-md transition-colors cursor-pointer shrink-0"
              >
                <ScrollText className="w-4 h-4 text-amber-400" />
                <span>Read All Rules</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

            {/* Category Filter Strip */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5 rounded-xl bg-white border border-amber-200/80 p-1 shadow-2xs">
                {["All", "Attendance", "Discipline", "Uniform", "Punctuality", "Respect"].map(
                  (cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setRuleFilter(cat)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                        ruleFilter === cat
                          ? "bg-zinc-950 text-amber-400 shadow-xs"
                          : "text-zinc-600 hover:text-zinc-950"
                      }`}
                    >
                      {cat}
                    </button>
                  )
                )}
              </div>

              {usingDefaultRules && (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-900 bg-amber-100/80 border border-amber-200 px-3 py-1 rounded-full">
                  <Flame className="w-3.5 h-3.5 text-orange-600" />
                  Core Dojo Standards
                </span>
              )}
            </div>

            {/* Rules Bullet List with Icons */}
            {loading ? (
              <p className="text-sm text-zinc-500 py-6 text-center">Loading academy class rules...</p>
            ) : filteredRules.length === 0 ? (
              <div className="rounded-2xl bg-white/85 border border-dashed border-amber-200 p-6 text-center text-sm text-zinc-600 font-medium">
                No rules match “{ruleFilter}”. Select “All” to view every academy rule.
              </div>
            ) : (
              <ul className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredRules.map((rule, idx) => {
                  const RuleIcon = getRuleIcon(rule);
                  return (
                    <li
                      key={rule.id || idx}
                      className="rounded-2xl bg-white border border-amber-200/80 p-4 sm:p-5 flex items-start gap-3.5 shadow-2xs"
                    >
                      <div className="w-10 h-10 rounded-xl bg-zinc-950 text-amber-400 flex items-center justify-center shrink-0 border-b-2 border-amber-500">
                        <RuleIcon className="w-5 h-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-sm sm:text-base font-black text-zinc-950">
                            {rule.rule_number ? `${rule.rule_number}. ` : "• "}
                            {rule.title}
                          </h3>
                          {rule.category && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-black uppercase">
                              {rule.category}
                            </span>
                          )}
                        </div>
                        <p className="text-xs sm:text-sm text-zinc-600 mt-1 leading-relaxed">
                          {rule.description}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </article>
      </div>

      {/* =================================================================
          MODALS FOR ACTION BUTTONS:
          View Details | View Leaderboard | View Full Timetable | Read All Rules
      ================================================================== */}

      {/* 1. Tournament View Details Modal */}
      <FullViewModal
        open={tournamentModalOpen}
        onClose={() => setTournamentModalOpen(false)}
        icon={Swords}
        title="Monthly Kumite Tournament Details"
        subtitle="Select any tournament to inspect scheduled bouts, live match status, and full knockout bracket."
      >
        {allTournaments.length === 0 ? (
          <div className="rounded-2xl bg-zinc-50 border border-dashed border-zinc-200 p-10 text-center text-sm text-zinc-500">
            No monthly tournaments are currently scheduled. Check back soon for upcoming Monthly Kumite tournaments.
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap gap-2">
              {allTournaments.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedTournamentDetail(t)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-extrabold border transition-colors cursor-pointer ${
                    selectedTournamentDetail?.id === t.id
                      ? "bg-red-600 text-white border-red-600"
                      : "bg-zinc-50 text-zinc-800 border-zinc-200 hover:bg-zinc-100"
                  }`}
                >
                  {t.tournament_type}: {t.name}
                </button>
              ))}
            </div>
            {selectedTournamentDetail && (
              <TournamentDetailCard tournament={selectedTournamentDetail} />
            )}
          </div>
        )}
      </FullViewModal>

      {/* 2. View Leaderboard Modal */}
      <FullViewModal
        open={leaderboardModalOpen}
        onClose={() => setLeaderboardModalOpen(false)}
        icon={Trophy}
        title="Official Kumite Leaderboard & Championship History"
        subtitle="Complete Top 10 fighter rankings and official academy tournament results."
      >
        <div className="space-y-5">
          <div className="inline-flex rounded-xl bg-zinc-100 p-1">
            {[
              { id: "overall", label: "Top 10 Overall" },
              { id: "monthly", label: "Monthly Rankings" },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setLeaderboardTab(tab.id)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  leaderboardTab === tab.id
                    ? "bg-red-600 text-white"
                    : "text-zinc-600 hover:text-zinc-950"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="overflow-x-auto rounded-2xl border border-zinc-200">
            <table className="w-full text-sm text-left">
              <thead className="bg-zinc-950 text-white text-xs uppercase">
                <tr>
                  <th className="py-3 px-4">Rank</th>
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4">Belt</th>
                  <th className="py-3 px-4 text-center">Titles</th>
                  <th className="py-3 px-4 text-center">Wins</th>
                  <th className="py-3 px-4 text-center">Win Rate</th>
                  <th className="py-3 px-4 text-right">Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {activeRankings.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-zinc-500">
                      No ranking data available yet.
                    </td>
                  </tr>
                ) : (
                  activeRankings.map((r) => (
                    <tr key={r.student_id} className="hover:bg-zinc-50">
                      <td className="py-3 px-4 font-black">#{r.current_rank}</td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          <StudentAvatar name={r.name} photoUrl={r.photo_url} size="sm" />
                          <div>
                            <p className="font-bold text-zinc-950">{r.name}</p>
                            <p className="text-[11px] font-mono text-red-600">{r.student_code}</p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-zinc-600">{r.belt_rank}</td>
                      <td className="py-3 px-4 text-center font-bold text-amber-600">
                        {r.championships_won}
                      </td>
                      <td className="py-3 px-4 text-center font-bold text-emerald-700">
                        {r.matches_won}
                      </td>
                      <td className="py-3 px-4 text-center text-xs">{r.win_rate}%</td>
                      <td className="py-3 px-4 text-right font-black">{r.ranking_points}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {(leaderboard?.history || []).length > 0 && (
            <div className="space-y-2">
              <h4 className="text-sm font-black text-zinc-950">Official Tournament History</h4>
              <div className="overflow-x-auto rounded-2xl border border-zinc-200">
                <table className="w-full text-sm text-left">
                  <thead className="bg-zinc-100 text-zinc-700 text-xs uppercase">
                    <tr>
                      <th className="py-2.5 px-4">Tournament</th>
                      <th className="py-2.5 px-4">Type</th>
                      <th className="py-2.5 px-4">Date</th>
                      <th className="py-2.5 px-4">Champion</th>
                      <th className="py-2.5 px-4">Runner-Up</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {leaderboard.history.map((h) => (
                      <tr key={h.id}>
                        <td className="py-2.5 px-4 font-bold">{h.tournament_name}</td>
                        <td className="py-2.5 px-4">{h.tournament_type}</td>
                        <td className="py-2.5 px-4 text-xs text-zinc-600">
                          {formatDateNice(h.scheduled_date)}
                        </td>
                        <td className="py-2.5 px-4 font-bold text-emerald-700">
                          {h.champion_name}
                        </td>
                        <td className="py-2.5 px-4 text-zinc-600">{h.runner_up_name || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </FullViewModal>

      {/* 3. View Full Timetable Modal */}
      <FullViewModal
        open={timetableModalOpen}
        onClose={() => setTimetableModalOpen(false)}
        icon={Clock}
        title="Full Academy Class Timetable"
        subtitle="Complete dojo schedule across all training days and student batches."
      >
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {["All", ...WEEKDAYS].map((day) => (
              <button
                key={day}
                type="button"
                onClick={() => onSelectDay(day)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  selectedDay === day
                    ? "bg-blue-600 text-white"
                    : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200"
                }`}
              >
                {day === "All" ? "All Days" : day}
              </button>
            ))}
          </div>

          <div className="overflow-x-auto rounded-2xl border border-zinc-200">
            <table className="w-full text-sm text-left">
              <thead className="bg-zinc-950 text-white text-xs uppercase">
                <tr>
                  <th className="py-3 px-4">Day</th>
                  <th className="py-3 px-4">Timing</th>
                  <th className="py-3 px-4">Batch</th>
                  <th className="py-3 px-4">Session Focus</th>
                  <th className="py-3 px-4">Instructor</th>
                  <th className="py-3 px-4">Dojo Area</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {filteredTimetable.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-zinc-500">
                      No sessions found for {selectedDay === "All" ? "the academy" : selectedDay}.
                    </td>
                  </tr>
                ) : (
                  filteredTimetable.map((t) => (
                    <tr key={t.id} className="hover:bg-sky-50/40">
                      <td className="py-3 px-4 font-bold text-blue-700">{t.weekday}</td>
                      <td className="py-3 px-4 font-semibold whitespace-nowrap">
                        {formatTime12h(t.start_time)} – {formatTime12h(t.end_time)}
                      </td>
                      <td className="py-3 px-4 font-bold">{t.batch_name}</td>
                      <td className="py-3 px-4 text-zinc-700">{t.session_focus || "Kihon & Kata"}</td>
                      <td className="py-3 px-4 text-zinc-700">{t.instructor || "Sensei"}</td>
                      <td className="py-3 px-4 text-zinc-500">{t.room || "Main Tatami"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </FullViewModal>

      {/* 4. Read All Rules Modal */}
      <FullViewModal
        open={rulesModalOpen}
        onClose={() => setRulesModalOpen(false)}
        icon={ScrollText}
        title="All Academy Class Rules & Dojo Kun"
        subtitle="Complete list of academy regulations covering attendance, discipline, uniform, punctuality, and respect."
      >
        <ul className="space-y-3">
          {allRules.map((rule, idx) => {
            const RuleIcon = getRuleIcon(rule);
            return (
              <li
                key={rule.id || idx}
                className="rounded-2xl border border-amber-200 bg-amber-50/40 p-4 flex items-start gap-3.5"
              >
                <div className="w-10 h-10 rounded-xl bg-zinc-950 text-amber-400 flex items-center justify-center shrink-0">
                  <RuleIcon className="w-5 h-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-base font-black text-zinc-950">
                      {rule.rule_number ? `${rule.rule_number}. ` : "• "}
                      {rule.title}
                    </h4>
                    {rule.category && (
                      <span className="px-2.5 py-0.5 rounded-full bg-amber-200/80 text-amber-950 text-[10px] font-black uppercase">
                        {rule.category}
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-zinc-700 mt-1 leading-relaxed">{rule.description}</p>
                </div>
              </li>
            );
          })}
        </ul>
      </FullViewModal>
    </section>
  );
}
