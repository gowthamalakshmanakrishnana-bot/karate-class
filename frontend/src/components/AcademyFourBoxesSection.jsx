import React, { useMemo, useState } from "react";
import {
  Award,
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
import { TournamentDetailCard } from "./PublicTournamentsSection";
import { formatDateNice, formatTime12h, WEEKDAYS } from "../utils/format";

const DEFAULT_DOJO_GUIDELINES = [
  {
    id: "guide-attendance",
    category: "Attendance",
    title: "Regular Class Attendance",
    description:
      "Students should attend scheduled sessions consistently and inform their instructor in advance for absences.",
  },
  {
    id: "guide-punctuality",
    category: "Punctuality",
    title: "Arrive 10 Minutes Early",
    description:
      "Reach the dojo before class begins so warm-up, stretching, and opening bowing ceremony (Rei) start on time.",
  },
  {
    id: "guide-uniform",
    category: "Uniform",
    title: "Clean Karate Gi & Belt",
    description:
      "Wear a neat, clean white Karate Gi with your assigned belt tied properly and fingernails trimmed safely.",
  },
  {
    id: "guide-discipline",
    category: "Discipline",
    title: "Dojo Etiquette & Respect",
    description:
      "Bow upon entering and leaving the tatami, listen attentively to Sensei, and treat all training partners with respect.",
  },
  {
    id: "guide-training",
    category: "Training",
    title: "Focus & Safe Sparring",
    description:
      "Follow instructor guidance during Kihon, Kata, and Kumite drills, maintaining strict control and protective gear etiquette.",
  },
];

function getRuleIcon(rule) {
  const text = `${rule?.category || ""} ${rule?.title || ""}`.toLowerCase();
  if (text.includes("attend")) return CalendarCheck;
  if (text.includes("punctu") || text.includes("time") || text.includes("late")) return Clock;
  if (text.includes("uniform") || text.includes("gi") || text.includes("belt") || text.includes("dress")) return Shirt;
  if (text.includes("disciplin") || text.includes("respect") || text.includes("etiquette") || text.includes("bow")) {
    return HeartHandshake;
  }
  if (text.includes("train") || text.includes("sparr") || text.includes("kumite") || text.includes("kata")) {
    return Swords;
  }
  if (text.includes("safe") || text.includes("conduct")) return Shield;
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

function CardHeader({ icon: Icon, eyebrow, title, description, rightBadge }) {
  return (
    <div className="px-5 sm:px-6 pt-5 sm:pt-6 pb-4 border-b border-zinc-100 bg-zinc-50/50">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="w-12 h-12 rounded-2xl bg-zinc-950 text-white flex items-center justify-center shrink-0 border-b-4 border-red-600 shadow-sm">
            <Icon className="w-5 h-5 text-red-500" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] font-extrabold uppercase tracking-[0.2em] text-red-600 block">
              {eyebrow}
            </span>
            <h2 className="text-xl sm:text-2xl font-black tracking-tight text-zinc-950 leading-snug mt-0.5">
              {title}
            </h2>
          </div>
        </div>
        {rightBadge}
      </div>
      <p className="text-xs sm:text-sm text-zinc-600 mt-3 leading-relaxed">
        {description}
      </p>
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
  const [tournamentFilter, setTournamentFilter] = useState("all"); // all | weekly | monthly | live | completed
  const [selectedTournamentModal, setSelectedTournamentModal] = useState(null);
  const [leaderboardTab, setLeaderboardTab] = useState("podium"); // podium | overall | weekly | monthly
  const [ruleCategoryFilter, setRuleCategoryFilter] = useState("All");

  // Box 1: Merge & deduplicate weekly, monthly & completed tournaments
  const allTournaments = useMemo(() => {
    const map = new Map();
    const lists = [
      ...(liveData?.weekly_tournaments || []),
      ...(liveData?.monthly_tournaments || []),
      ...(liveData?.completed_tournaments || []),
    ];
    for (const item of lists) {
      if (item && !map.has(item.id)) {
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
      if (tournamentFilter === "weekly") return t.tournament_type === "Weekly";
      if (tournamentFilter === "monthly") return t.tournament_type === "Monthly";
      if (tournamentFilter === "live") return st.startsWith("Live");
      if (tournamentFilter === "completed") return st === "Completed";
      return true;
    });
  }, [allTournaments, tournamentFilter]);

  // Box 2: Top 3 podium winners & active leaderboard rows
  const podiumTop3 = useMemo(() => {
    const src =
      (leaderboard?.top_overall?.length
        ? leaderboard.top_overall
        : leaderboard?.top_weekly?.length
        ? leaderboard.top_weekly
        : leaderboard?.top_monthly) || [];
    return src.slice(0, 3);
  }, [leaderboard]);

  const activeLeaderboardRows = useMemo(() => {
    if (leaderboardTab === "weekly") return leaderboard?.top_weekly || [];
    if (leaderboardTab === "monthly") return leaderboard?.top_monthly || [];
    return leaderboard?.top_overall || [];
  }, [leaderboard, leaderboardTab]);

  // Box 3: Filtered timetable
  const filteredTimetable = useMemo(() => {
    const rows = homeData?.timetable || [];
    if (selectedDay === "All") return rows;
    return rows.filter((t) => t.weekday === selectedDay);
  }, [homeData?.timetable, selectedDay]);

  // Box 4: Rules (DB records first; clean dojo guidelines fallback when DB has 0 rules)
  const dbRules = homeData?.rules || [];
  const usingDefaultRules = !loading && dbRules.length === 0;
  const rulesSource = dbRules.length > 0 ? dbRules : usingDefaultRules ? DEFAULT_DOJO_GUIDELINES : [];

  const filteredRules = useMemo(() => {
    if (ruleCategoryFilter === "All") return rulesSource;
    const needle = ruleCategoryFilter.toLowerCase();
    return rulesSource.filter((r) => {
      const hay = `${r.category || ""} ${r.title || ""} ${r.description || ""}`.toLowerCase();
      if (needle === "discipline") {
        return hay.includes("disciplin") || hay.includes("etiquette") || hay.includes("respect");
      }
      if (needle === "uniform") {
        return hay.includes("uniform") || hay.includes("gi") || hay.includes("belt");
      }
      if (needle === "punctuality") {
        return hay.includes("punctu") || hay.includes("time") || hay.includes("early") || hay.includes("late");
      }
      return hay.includes(needle);
    });
  }, [rulesSource, ruleCategoryFilter]);

  return (
    <section
      id="academy-hub"
      className="py-16 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto w-full space-y-8"
    >
      {/* Section Title Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <span className="text-xs font-extrabold uppercase tracking-[0.25em] text-red-600">
            Academy Information Hub
          </span>
          <h2 className="text-3xl sm:text-4xl font-black tracking-tight text-zinc-950 mt-1.5">
            Tournaments, Champions, Timetable &amp; Dojo Rules
          </h2>
          <p className="text-sm text-zinc-600 mt-2 leading-relaxed">
            Explore upcoming Weekly and Monthly Kumite tournaments, top podium winners, class schedules, and academy discipline guidelines in one organized view.
          </p>
        </div>
      </div>

      {/* FOUR SEPARATE INFORMATION BOXES — 2 × 2 Grid on Desktop, Single Column on Mobile */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-8 items-stretch">
        {/* =================================================================
            BOX 1: WEEKLY & MONTHLY KUMITE TOURNAMENTS
        ================================================================== */}
        <article
          id="tournaments"
          className="scroll-mt-24 rounded-3xl bg-white border border-zinc-200/90 shadow-md hover:shadow-xl transition-shadow duration-200 overflow-hidden flex flex-col h-full"
        >
          <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-zinc-950 to-red-600" />
          <CardHeader
            icon={Swords}
            eyebrow="Kumite Championships"
            title="Weekly & Monthly Kumite Tournaments"
            description="Check upcoming tournament dates, schedules, current bout status (Upcoming, Live, Completed), and full knockout brackets."
            rightBadge={
              <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
                {tournamentCounts.live > 0 && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-red-600 text-white text-[10px] font-black uppercase">
                    <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                    {tournamentCounts.live} Live
                  </span>
                )}
                <span className="px-2.5 py-1 rounded-full bg-zinc-100 text-zinc-700 text-[10px] font-extrabold uppercase">
                  {tournamentCounts.total} Events
                </span>
              </div>
            }
          />

          <div className="p-5 sm:p-6 flex-1 flex flex-col gap-4">
            {/* Status Summary Strip & Filter Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1 rounded-xl bg-zinc-100 p-1">
                {[
                  { id: "all", label: "All" },
                  { id: "weekly", label: "Weekly" },
                  { id: "monthly", label: "Monthly" },
                  { id: "live", label: `Live (${tournamentCounts.live})` },
                  { id: "completed", label: `Completed (${tournamentCounts.completed})` },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setTournamentFilter(tab.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold transition-colors cursor-pointer ${
                      tournamentFilter === tab.id
                        ? "bg-red-600 text-white shadow-xs"
                        : "text-zinc-600 hover:text-zinc-950"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 text-[11px] font-bold text-zinc-500">
                <span className="text-amber-600">{tournamentCounts.upcoming} Upcoming</span>
              </div>
            </div>

            {/* Tournament Cards List */}
            <div className="flex-1 space-y-3 max-h-[390px] overflow-y-auto pr-1">
              {filteredTournaments.length === 0 ? (
                <div className="h-full min-h-[220px] rounded-2xl border border-dashed border-zinc-200 bg-zinc-50/70 p-6 flex flex-col items-center justify-center text-center gap-2">
                  <Swords className="w-8 h-8 text-zinc-400" />
                  <p className="text-sm font-extrabold text-zinc-800">
                    No {tournamentFilter === "all" ? "" : `${tournamentFilter} `}Tournaments Scheduled Yet
                  </p>
                  <p className="text-xs text-zinc-500 max-w-sm">
                    Weekly and Monthly Kumite tournament schedules, dates, and live brackets will appear here automatically once scheduled by an Admin.
                  </p>
                </div>
              ) : (
                filteredTournaments.map((t) => {
                  const displayStatus = getTournamentDisplayStatus(t);
                  const isLive = displayStatus.startsWith("Live");
                  const isCompleted = displayStatus === "Completed";
                  return (
                    <div
                      key={t.id}
                      className={`rounded-2xl border p-4 transition-colors space-y-2.5 ${
                        isLive
                          ? "bg-red-50/40 border-red-200"
                          : isCompleted
                          ? "bg-emerald-50/30 border-emerald-200/80"
                          : "bg-zinc-50/70 border-zinc-200"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${
                              t.tournament_type === "Weekly"
                                ? "bg-blue-600 text-white"
                                : "bg-red-600 text-white"
                            }`}
                          >
                            {t.tournament_type}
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

                        <button
                          type="button"
                          onClick={() => setSelectedTournamentModal(t)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-950 hover:bg-red-600 text-white text-[11px] font-bold transition-colors cursor-pointer"
                        >
                          <GitBranch className="w-3 h-3" />
                          View Bracket
                        </button>
                      </div>

                      <div>
                        <h3 className="text-sm sm:text-base font-black text-zinc-950">
                          {t.name}
                        </h3>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-600 mt-1">
                          <span className="inline-flex items-center gap-1 font-semibold">
                            <Calendar className="w-3.5 h-3.5 text-red-600" />
                            {formatDateNice(t.scheduled_date)}
                          </span>
                          {t.scheduled_time && (
                            <span className="inline-flex items-center gap-1 font-semibold">
                              <Clock className="w-3.5 h-3.5 text-zinc-500" />
                              {formatTime12h(t.scheduled_time)}
                            </span>
                          )}
                          <span className="inline-flex items-center gap-1">
                            <Users className="w-3.5 h-3.5 text-zinc-500" />
                            {t.participants?.length ?? 0} Fighters
                          </span>
                          <span className="text-zinc-500">
                            {t.completed_matches}/{t.total_matches} Matches
                          </span>
                        </div>
                      </div>

                      {t.live_match && (
                        <div className="rounded-xl bg-white border border-red-200 px-3 py-2 text-xs flex items-center justify-between gap-2">
                          <span className="font-bold text-zinc-900 truncate">
                            Now: {t.live_match.red_name || "TBD"} ({t.live_match.red_score}) vs{" "}
                            {t.live_match.blue_name || "TBD"} ({t.live_match.blue_score})
                          </span>
                          <span className="text-[10px] font-black text-red-600 uppercase shrink-0">
                            {t.live_match.round_name}
                          </span>
                        </div>
                      )}

                      {t.champion_name && (
                        <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-extrabold text-zinc-900 truncate">
                            <Crown className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                            Champion: {t.champion_name}
                          </span>
                          {t.runner_up_name && (
                            <span className="text-[11px] text-zinc-600 truncate">
                              2nd: {t.runner_up_name}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </article>

        {/* =================================================================
            BOX 2: TOURNAMENT LEADERBOARD & CHAMPIONS
        ================================================================== */}
        <article
          id="leaderboard"
          className="scroll-mt-24 rounded-3xl bg-white border border-zinc-200/90 shadow-md hover:shadow-xl transition-shadow duration-200 overflow-hidden flex flex-col h-full"
        >
          <div className="h-1.5 w-full bg-gradient-to-r from-amber-500 via-zinc-950 to-red-600" />
          <CardHeader
            icon={Trophy}
            eyebrow="Top Fighters & Podium"
            title="Tournament Leaderboard & Champions"
            description="Official academy rankings featuring 1st, 2nd, and 3rd place winners alongside Weekly and Monthly Kumite champions."
            rightBadge={
              <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 text-[10px] font-extrabold uppercase shrink-0">
                Top Rankings
              </span>
            }
          />

          <div className="p-5 sm:p-6 flex-1 flex flex-col gap-4">
            {/* Switch Tabs */}
            <div className="flex flex-wrap gap-1 rounded-xl bg-zinc-100 p-1">
              {[
                { id: "podium", label: "Podium & Champions" },
                { id: "overall", label: "Overall Top 10" },
                { id: "weekly", label: "Weekly Rankings" },
                { id: "monthly", label: "Monthly Rankings" },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setLeaderboardTab(tab.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold transition-colors cursor-pointer ${
                    leaderboardTab === tab.id
                      ? "bg-red-600 text-white shadow-xs"
                      : "text-zinc-600 hover:text-zinc-950"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {leaderboardTab === "podium" ? (
              <div className="flex-1 flex flex-col gap-4 max-h-[390px] overflow-y-auto pr-1">
                {/* 1st, 2nd, 3rd Place Winners */}
                <div className="space-y-2">
                  <p className="text-[11px] font-black uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                    <Medal className="w-3.5 h-3.5 text-amber-500" />
                    1st, 2nd &amp; 3rd Place Podium Leaders
                  </p>

                  {podiumTop3.length === 0 ? (
                    <div className="grid grid-cols-3 gap-2.5">
                      {[
                        { place: "1st Place", ring: "border-amber-300 bg-amber-50/60 text-amber-700" },
                        { place: "2nd Place", ring: "border-zinc-300 bg-zinc-50 text-zinc-700" },
                        { place: "3rd Place", ring: "border-orange-300 bg-orange-50/50 text-orange-800" },
                      ].map((slot) => (
                        <div
                          key={slot.place}
                          className={`rounded-2xl border border-dashed p-3 text-center space-y-1 ${slot.ring}`}
                        >
                          <p className="text-[11px] font-black uppercase">{slot.place}</p>
                          <p className="text-[11px] text-zinc-500">Awaiting results</p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      {podiumTop3.map((winner, idx) => {
                        const styles =
                          idx === 0
                            ? {
                                place: "1st Place",
                                card: "bg-gradient-to-b from-amber-50 to-white border-amber-300",
                                badge: "bg-amber-400 text-zinc-950",
                                avatarBg: "bg-amber-500 text-zinc-950",
                              }
                            : idx === 1
                            ? {
                                place: "2nd Place",
                                card: "bg-gradient-to-b from-zinc-100 to-white border-zinc-300",
                                badge: "bg-zinc-300 text-zinc-950",
                                avatarBg: "bg-zinc-600 text-white",
                              }
                            : {
                                place: "3rd Place",
                                card: "bg-gradient-to-b from-orange-50 to-white border-orange-300",
                                badge: "bg-amber-700 text-white",
                                avatarBg: "bg-amber-700 text-white",
                              };
                        return (
                          <div
                            key={winner.student_id}
                            className={`rounded-2xl border p-3 flex flex-col items-center text-center gap-1.5 ${styles.card}`}
                          >
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${styles.badge}`}>
                              {styles.place}
                            </span>
                            <StudentAvatar
                              name={winner.name}
                              photoUrl={winner.photo_url}
                              size="md"
                              bgClass={styles.avatarBg}
                            />
                            <p className="text-xs font-black text-zinc-950 truncate w-full">
                              {winner.name}
                            </p>
                            <p className="text-[10px] font-semibold text-zinc-500 truncate w-full">
                              {winner.belt_rank}
                            </p>
                            <p className="text-[11px] font-extrabold text-red-600">
                              {winner.ranking_points} pts • {winner.championships_won} Titles
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Separated Weekly & Monthly Champions */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Weekly Champions */}
                  <div className="rounded-2xl border border-blue-200/80 bg-blue-50/40 p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-black text-zinc-950">
                        <Crown className="w-4 h-4 text-blue-600" />
                        Weekly Champions
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 text-[10px] font-black uppercase">
                        Weekly
                      </span>
                    </div>

                    {(leaderboard?.weekly_champions || []).length === 0 ? (
                      <p className="text-xs text-zinc-500 py-3 text-center bg-white/80 rounded-xl border border-dashed border-blue-200">
                        No weekly champions yet
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {leaderboard.weekly_champions.slice(0, 3).map((c) => (
                          <div
                            key={c.tournament_id}
                            className="flex items-center gap-2.5 bg-white rounded-xl border border-blue-100 p-2"
                          >
                            <StudentAvatar
                              name={c.champion_name}
                              photoUrl={c.champion_photo}
                              size="sm"
                              bgClass="bg-blue-600 text-white"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-black text-zinc-950 truncate">
                                {c.champion_name}
                              </p>
                              <p className="text-[10px] text-zinc-500 truncate">
                                {c.tournament_name} • {formatDateNice(c.scheduled_date)}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Monthly Champions */}
                  <div className="rounded-2xl border border-red-200/80 bg-red-50/40 p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-black text-zinc-950">
                        <Trophy className="w-4 h-4 text-red-600" />
                        Monthly Champions
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-700 text-[10px] font-black uppercase">
                        Monthly
                      </span>
                    </div>

                    {(leaderboard?.monthly_champions || []).length === 0 ? (
                      <p className="text-xs text-zinc-500 py-3 text-center bg-white/80 rounded-xl border border-dashed border-red-200">
                        No monthly champions yet
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {leaderboard.monthly_champions.slice(0, 3).map((c) => (
                          <div
                            key={c.tournament_id}
                            className="flex items-center gap-2.5 bg-white rounded-xl border border-red-100 p-2"
                          >
                            <StudentAvatar
                              name={c.champion_name}
                              photoUrl={c.champion_photo}
                              size="sm"
                              bgClass="bg-red-600 text-white"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-black text-zinc-950 truncate">
                                {c.champion_name}
                              </p>
                              <p className="text-[10px] text-zinc-500 truncate">
                                {c.tournament_name} • {formatDateNice(c.scheduled_date)}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              /* Full Rankings List (Overall / Weekly / Monthly Top 10) */
              <div className="flex-1 space-y-2 max-h-[390px] overflow-y-auto pr-1">
                {activeLeaderboardRows.length === 0 ? (
                  <div className="h-full min-h-[220px] rounded-2xl border border-dashed border-zinc-200 bg-zinc-50/70 p-6 flex flex-col items-center justify-center text-center gap-2">
                    <Award className="w-8 h-8 text-zinc-400" />
                    <p className="text-sm font-extrabold text-zinc-800">
                      No {leaderboardTab} Rankings Recorded Yet
                    </p>
                    <p className="text-xs text-zinc-500 max-w-sm">
                      Student points, wins, and official rankings populate automatically as Kumite matches conclude.
                    </p>
                  </div>
                ) : (
                  activeLeaderboardRows.map((r) => (
                    <div
                      key={r.student_id}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-zinc-50/60 px-3.5 py-2.5"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`inline-flex w-7 h-7 rounded-full items-center justify-center font-black text-xs shrink-0 ${
                            r.current_rank === 1
                              ? "bg-amber-400 text-zinc-950"
                              : r.current_rank === 2
                              ? "bg-zinc-300 text-zinc-950"
                              : r.current_rank === 3
                              ? "bg-amber-700 text-white"
                              : "bg-zinc-200 text-zinc-700"
                          }`}
                        >
                          #{r.current_rank}
                        </span>
                        <StudentAvatar name={r.name} photoUrl={r.photo_url} size="sm" />
                        <div className="min-w-0">
                          <p className="text-xs sm:text-sm font-extrabold text-zinc-950 truncate">
                            {r.name}
                          </p>
                          <p className="text-[11px] text-zinc-500 truncate">
                            {r.student_code} • {r.belt_rank}
                          </p>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <p className="text-xs sm:text-sm font-black text-zinc-950">
                          {r.ranking_points} pts
                        </p>
                        <p className="text-[10px] font-bold text-emerald-700">
                          {r.matches_won}W • {r.championships_won} Titles
                        </p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </article>

        {/* =================================================================
            BOX 3: CLASS TIMETABLE
        ================================================================== */}
        <article
          id="timetable"
          className="scroll-mt-24 rounded-3xl bg-white border border-zinc-200/90 shadow-md hover:shadow-xl transition-shadow duration-200 overflow-hidden flex flex-col h-full"
        >
          <div className="h-1.5 w-full bg-gradient-to-r from-zinc-950 via-red-600 to-zinc-950" />
          <CardHeader
            icon={Clock}
            eyebrow="Weekly Schedule"
            title="Class Timetable"
            description="Clear weekly dojo training days, batch timings, instructors, and focus areas for students and parents."
            rightBadge={
              <span className="px-2.5 py-1 rounded-full bg-zinc-100 text-zinc-700 text-[10px] font-extrabold uppercase shrink-0">
                {homeData?.timetable?.length || 0} Sessions
              </span>
            }
          />

          <div className="p-5 sm:p-6 flex-1 flex flex-col gap-4">
            {/* Weekday Filter Strip */}
            <div className="flex flex-wrap gap-1 rounded-xl bg-zinc-100 p-1">
              {["All", ...WEEKDAYS].map((day) => (
                <button
                  key={day}
                  type="button"
                  onClick={() => onSelectDay(day)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold transition-colors cursor-pointer ${
                    selectedDay === day
                      ? "bg-red-600 text-white shadow-xs"
                      : "text-zinc-600 hover:text-zinc-950"
                  }`}
                >
                  {day === "All" ? "All Days" : day.slice(0, 3)}
                </button>
              ))}
            </div>

            {/* Timetable Schedule List */}
            <div className="flex-1 space-y-2.5 max-h-[390px] overflow-y-auto pr-1">
              {loading ? (
                <div className="h-full min-h-[220px] flex items-center justify-center text-sm text-zinc-400">
                  Loading class timetable...
                </div>
              ) : filteredTimetable.length === 0 ? (
                <div className="h-full min-h-[220px] rounded-2xl border border-dashed border-zinc-200 bg-zinc-50/70 p-6 flex flex-col items-center justify-center text-center gap-2">
                  <Clock className="w-8 h-8 text-zinc-400" />
                  <p className="text-sm font-extrabold text-zinc-800">
                    {selectedDay === "All"
                      ? "No Class Sessions Scheduled Yet"
                      : `No Classes on ${selectedDay}`}
                  </p>
                  <p className="text-xs text-zinc-500 max-w-sm">
                    Weekly training days, start/end timings, batches, and instructors added in the Admin Timetable appear here automatically.
                  </p>
                </div>
              ) : (
                filteredTimetable.map((slot) => (
                  <div
                    key={slot.id}
                    className="rounded-2xl border border-zinc-200 bg-zinc-50/70 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-black uppercase">
                          {slot.weekday}
                        </span>
                        <span className="inline-flex items-center gap-1 text-xs font-extrabold text-zinc-900">
                          <Clock className="w-3.5 h-3.5 text-zinc-500" />
                          {formatTime12h(slot.start_time)} – {formatTime12h(slot.end_time)}
                        </span>
                      </div>
                      <p className="text-sm font-black text-zinc-950 truncate">
                        {slot.batch_name}
                        {slot.session_focus ? ` • ${slot.session_focus}` : ""}
                      </p>
                    </div>

                    <div className="sm:text-right text-xs text-zinc-600 shrink-0">
                      {slot.instructor && (
                        <p className="font-bold text-zinc-800">Sensei: {slot.instructor}</p>
                      )}
                      {slot.room && <p className="text-[11px] text-zinc-500">{slot.room}</p>}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </article>

        {/* =================================================================
            BOX 4: ACADEMY CLASS RULES
        ================================================================== */}
        <article
          id="rules"
          className="scroll-mt-24 rounded-3xl bg-white border border-zinc-200/90 shadow-md hover:shadow-xl transition-shadow duration-200 overflow-hidden flex flex-col h-full"
        >
          <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-zinc-900 to-amber-500" />
          <CardHeader
            icon={ScrollText}
            eyebrow="Dojo Kun & Discipline"
            title="Academy Class Rules"
            description="Important academy rules for attendance, discipline, clean uniform, punctuality, and safe karate training."
            rightBadge={
              <span className="px-2.5 py-1 rounded-full bg-red-100 text-red-700 text-[10px] font-extrabold uppercase shrink-0">
                {rulesSource.length} Rules
              </span>
            }
          />

          <div className="p-5 sm:p-6 flex-1 flex flex-col gap-4">
            {/* Key Pillar Filters */}
            <div className="flex flex-wrap gap-1 rounded-xl bg-zinc-100 p-1">
              {["All", "Attendance", "Discipline", "Uniform", "Punctuality", "Training"].map(
                (cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setRuleCategoryFilter(cat)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold transition-colors cursor-pointer ${
                      ruleCategoryFilter === cat
                        ? "bg-red-600 text-white shadow-xs"
                        : "text-zinc-600 hover:text-zinc-950"
                    }`}
                  >
                    {cat}
                  </button>
                )
              )}
            </div>

            {usingDefaultRules && (
              <p className="text-[11px] font-semibold text-zinc-500 bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-1.5 flex items-center gap-1.5">
                <Flame className="w-3.5 h-3.5 text-red-500 shrink-0" />
                Core Dojo Standards displayed until custom Academy Rules are saved.
              </p>
            )}

            {/* Bullet Rules List with Icons */}
            <ul className="flex-1 space-y-2.5 max-h-[390px] overflow-y-auto pr-1">
              {loading ? (
                <li className="py-12 text-center text-sm text-zinc-400">
                  Loading academy class rules...
                </li>
              ) : filteredRules.length === 0 ? (
                <li className="rounded-2xl border border-dashed border-zinc-200 bg-zinc-50/70 p-6 text-center text-xs text-zinc-500 font-medium">
                  No rules found under “{ruleCategoryFilter}”. Select “All” to view all rules.
                </li>
              ) : (
                filteredRules.map((rule, index) => {
                  const RuleIcon = getRuleIcon(rule);
                  return (
                    <li
                      key={rule.id || index}
                      className="rounded-2xl border border-zinc-200 bg-zinc-50/70 p-3.5 flex items-start gap-3"
                    >
                      <div className="w-9 h-9 rounded-xl bg-zinc-950 text-white flex items-center justify-center shrink-0 border-b-2 border-red-600">
                        <RuleIcon className="w-4 h-4 text-red-400" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-sm font-black text-zinc-950 leading-snug">
                            {rule.rule_number ? `${rule.rule_number}. ` : "• "}
                            {rule.title}
                          </h3>
                          {rule.category && (
                            <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-700 text-[10px] font-black uppercase shrink-0">
                              {rule.category}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-zinc-600 mt-1 leading-relaxed">
                          {rule.description}
                        </p>
                      </div>
                    </li>
                  );
                })
              )}
            </ul>
          </div>
        </article>
      </div>

      {/* Tournament Full Bracket & Bout Details Modal */}
      {selectedTournamentModal && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
          role="dialog"
          aria-modal="true"
          onClick={() => setSelectedTournamentModal(null)}
        >
          <div
            className="w-full max-w-5xl max-h-[90vh] overflow-y-auto rounded-3xl bg-white shadow-2xl border border-zinc-200 p-4 sm:p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 pb-2 border-b border-zinc-200">
              <div className="flex items-center gap-2">
                <Swords className="w-5 h-5 text-red-600" />
                <span className="text-sm font-black uppercase tracking-wider text-zinc-950">
                  Official Tournament Bracket &amp; Match Details
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTournamentModal(null)}
                className="p-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-700 cursor-pointer"
                aria-label="Close tournament bracket"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <TournamentDetailCard tournament={selectedTournamentModal} />
          </div>
        </div>
      )}
    </section>
  );
}
