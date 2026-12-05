import React, { useMemo, useState } from "react";
import {
  Calendar,
  CheckCircle2,
  Clock,
  Crown,
  GitBranch,
  Pause,
  Radio,
  Swords,
  Trophy,
} from "lucide-react";
import StudentAvatar from "./StudentAvatar";
import { formatDateNice } from "../utils/format";

function PublicBracketView({ tournament }) {
  const roundsMap = useMemo(() => {
    const rounds = tournament.rounds || [];
    const matches = tournament.matches || [];
    return rounds.map((rnd) => ({
      ...rnd,
      matches: matches.filter((m) => m.round_id === rnd.id),
    }));
  }, [tournament]);

  if (roundsMap.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-zinc-200 bg-zinc-50 p-6 text-center text-xs text-zinc-500 font-medium">
        Knockout bracket has not been generated yet.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto pb-2">
      <div className="flex items-stretch gap-4 min-w-max">
        {roundsMap.map((rnd) => (
          <div key={rnd.id} className="w-64 flex flex-col gap-2.5">
            <div className="px-3 py-2 rounded-xl bg-zinc-950 text-white flex items-center justify-between">
              <span className="text-[11px] font-extrabold uppercase tracking-wider">
                {rnd.round_name}
              </span>
              <span className="text-[10px] font-bold text-zinc-400">{rnd.status}</span>
            </div>

            <div className="flex-1 flex flex-col justify-around gap-2.5">
              {rnd.matches.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-xl border-2 overflow-hidden bg-white shadow-xs ${
                    m.status === "Live"
                      ? "border-red-600 ring-2 ring-red-500/20"
                      : m.status === "Paused"
                      ? "border-amber-500"
                      : m.status === "Completed"
                      ? "border-emerald-500/60"
                      : "border-zinc-200"
                  }`}
                >
                  <div className="px-2.5 py-1 bg-zinc-100 flex items-center justify-between text-[10px] font-bold text-zinc-600">
                    <span>{m.bracket_slot}</span>
                    <span
                      className={
                        m.status === "Live"
                          ? "text-red-600 font-black"
                          : m.status === "Paused"
                          ? "text-amber-600 font-black"
                          : m.status === "Completed"
                          ? "text-emerald-700"
                          : ""
                      }
                    >
                      {m.is_bye ? "BYE" : m.status.toUpperCase()}
                    </span>
                  </div>

                  {/* Red Row */}
                  <div
                    className={`px-2.5 py-2 flex items-center justify-between gap-2 border-b border-zinc-100 ${
                      m.winner_corner === "Red"
                        ? "bg-red-50"
                        : m.winner_corner === "Blue"
                        ? "opacity-55"
                        : ""
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-1.5 h-5 rounded-full bg-red-600 shrink-0" />
                      {m.red_student_id ? (
                        <>
                          <StudentAvatar name={m.red_name} photoUrl={m.red_photo} size="xs" />
                          <span className="text-xs font-bold text-zinc-950 truncate">
                            {m.red_name}
                          </span>
                        </>
                      ) : (
                        <span className="text-xs italic text-zinc-400">TBD</span>
                      )}
                    </div>
                    <span className="font-black text-xs text-zinc-950">
                      {m.is_bye ? "—" : m.red_score}
                    </span>
                  </div>

                  {/* Blue Row */}
                  <div
                    className={`px-2.5 py-2 flex items-center justify-between gap-2 ${
                      m.winner_corner === "Blue"
                        ? "bg-sky-50"
                        : m.winner_corner === "Red"
                        ? "opacity-55"
                        : ""
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-1.5 h-5 rounded-full bg-sky-500 shrink-0" />
                      {m.is_bye ? (
                        <span className="text-xs font-bold text-zinc-400">BYE</span>
                      ) : m.blue_student_id ? (
                        <>
                          <StudentAvatar name={m.blue_name} photoUrl={m.blue_photo} size="xs" />
                          <span className="text-xs font-bold text-zinc-950 truncate">
                            {m.blue_name}
                          </span>
                        </>
                      ) : (
                        <span className="text-xs italic text-zinc-400">TBD</span>
                      )}
                    </div>
                    <span className="font-black text-xs text-zinc-950">
                      {m.is_bye ? "—" : m.blue_score}
                    </span>
                  </div>

                  {m.status === "Completed" && m.winner_name && (
                    <div className="px-2.5 py-1 bg-emerald-50 text-[10px] font-bold text-emerald-800 truncate">
                      Winner: {m.winner_name} ({m.win_reason})
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function TournamentDetailCard({ tournament }) {
  return (
    <div className="rounded-2xl bg-white border border-zinc-200 shadow-xs overflow-hidden">
      {/* Header */}
      <div className="px-5 py-4 bg-zinc-950 text-white flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`px-2.5 py-0.5 rounded text-[10px] font-black uppercase ${
                tournament.tournament_type === "Weekly"
                  ? "bg-blue-600 text-white"
                  : "bg-red-600 text-white"
              }`}
            >
              {tournament.tournament_type} Kumite
            </span>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                tournament.status === "Active"
                  ? "bg-emerald-500/20 text-emerald-300 border border-emerald-400/40"
                  : tournament.status === "Completed"
                  ? "bg-amber-400/20 text-amber-300 border border-amber-400/40"
                  : "bg-zinc-800 text-zinc-300"
              }`}
            >
              {tournament.status === "Draft" ? "Upcoming / Scheduled" : tournament.status}
            </span>
            <span className="inline-flex items-center gap-1 text-xs text-zinc-400">
              <Calendar className="w-3.5 h-3.5" />
              {formatDateNice(tournament.scheduled_date)}
            </span>
          </div>
          <h3 className="text-lg font-black mt-1">{tournament.name}</h3>
        </div>

        <div className="text-right">
          <p className="text-xs font-bold text-zinc-300">
            {tournament.completed_matches}/{tournament.total_matches} Matches Completed
          </p>
          {tournament.champion_name && (
            <p className="text-xs font-extrabold text-amber-400 mt-0.5">
              Champion: {tournament.champion_name}
            </p>
          )}
        </div>
      </div>

      <div className="p-5 space-y-5">
        {/* Champion Banner */}
        {tournament.champion_name && (
          <div className="rounded-xl bg-gradient-to-r from-amber-500/15 via-yellow-500/10 to-red-500/10 border border-amber-300/50 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <StudentAvatar
                name={tournament.champion_name}
                photoUrl={tournament.champion_photo}
                size="lg"
                bgClass="bg-amber-500 text-zinc-950"
              />
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-amber-700">
                  Tournament Champion
                </p>
                <p className="text-base font-black text-zinc-950">
                  {tournament.champion_name}{" "}
                  {tournament.champion_code ? `(${tournament.champion_code})` : ""}
                </p>
                {tournament.runner_up_name && (
                  <p className="text-xs text-zinc-600">
                    Runner-Up: <span className="font-bold">{tournament.runner_up_name}</span>
                  </p>
                )}
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-400 text-zinc-950 text-xs font-black uppercase">
              <Crown className="w-4 h-4" />
              Champion
            </span>
          </div>
        )}

        {/* Current Match + Upcoming + Completed Summary */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Current Match */}
          <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 space-y-2">
            <p className="text-[11px] font-black uppercase tracking-wider text-red-600 flex items-center gap-1.5">
              <Radio className="w-3.5 h-3.5" />
              Current Match
            </p>
            {tournament.live_match ? (
              <div className="rounded-lg bg-white border border-red-200 p-3 space-y-1.5">
                <div className="flex items-center justify-between text-[10px] font-bold">
                  <span className="text-zinc-500">{tournament.live_match.round_name}</span>
                  <span
                    className={
                      tournament.live_match.status === "Paused"
                        ? "text-amber-600"
                        : "text-red-600"
                    }
                  >
                    {tournament.live_match.status.toUpperCase()}
                  </span>
                </div>
                <p className="text-xs font-extrabold text-zinc-950">
                  {tournament.live_match.red_name || "TBD"} ({tournament.live_match.red_score})
                  <span className="text-zinc-400 mx-1.5">vs</span>
                  {tournament.live_match.blue_name || "TBD"} ({tournament.live_match.blue_score})
                </p>
              </div>
            ) : (
              <p className="text-xs text-zinc-500 py-2">No live match active right now.</p>
            )}
          </div>

          {/* Upcoming Matches */}
          <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 space-y-2">
            <p className="text-[11px] font-black uppercase tracking-wider text-zinc-700 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              Upcoming Matches ({tournament.upcoming_matches.length})
            </p>
            {tournament.upcoming_matches.length === 0 ? (
              <p className="text-xs text-zinc-500 py-2">No upcoming bouts queued.</p>
            ) : (
              <div className="space-y-1.5 max-h-36 overflow-y-auto">
                {tournament.upcoming_matches.slice(0, 6).map((m) => (
                  <div
                    key={m.id}
                    className="rounded-lg bg-white border border-zinc-200 px-2.5 py-1.5 text-xs flex items-center justify-between gap-2"
                  >
                    <span className="font-semibold text-zinc-800 truncate">
                      {m.red_name || "TBD"} vs {m.blue_name || "TBD"}
                    </span>
                    <span className="text-[10px] font-bold text-zinc-400 shrink-0">
                      {m.round_name || `R${m.round_number}`}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Completed Matches */}
          <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 space-y-2">
            <p className="text-[11px] font-black uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Completed Matches ({tournament.completed_matches_list.length})
            </p>
            {tournament.completed_matches_list.length === 0 ? (
              <p className="text-xs text-zinc-500 py-2">No completed matches yet.</p>
            ) : (
              <div className="space-y-1.5 max-h-36 overflow-y-auto">
                {tournament.completed_matches_list.slice(0, 6).map((m) => (
                  <div
                    key={m.id}
                    className="rounded-lg bg-white border border-zinc-200 px-2.5 py-1.5 text-xs flex items-center justify-between gap-2"
                  >
                    <span className="font-bold text-emerald-700 truncate">
                      {m.winner_name} def.{" "}
                      {m.winner_corner === "Red" ? m.blue_name : m.red_name}
                    </span>
                    <span className="font-black text-[11px] text-zinc-700 shrink-0">
                      {m.red_score}-{m.blue_score}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Full Knockout Bracket */}
        <div className="space-y-2">
          <p className="text-xs font-extrabold uppercase tracking-wider text-zinc-700 flex items-center gap-1.5">
            <GitBranch className="w-4 h-4 text-red-600" />
            Tournament Bracket
          </p>
          <PublicBracketView tournament={tournament} />
        </div>
      </div>
    </div>
  );
}

export default function PublicTournamentsSection({ liveData }) {
  const [activeTab, setActiveTab] = useState("live"); // live | weekly | monthly | completed

  const liveMatches = liveData?.live_matches || [];
  const latestCompleted = liveData?.latest_completed_match || null;
  const activeBroadcast = liveData?.active_broadcast || null;
  const latestEndedBroadcast = liveData?.latest_ended_broadcast || null;
  const weeklyList = liveData?.weekly_tournaments || [];
  const monthlyList = liveData?.monthly_tournaments || [];
  const completedList = liveData?.completed_tournaments || [];

  const tabs = [
    { id: "live", label: "LIVE NOW", count: liveMatches.length },
    { id: "weekly", label: "WEEKLY TOURNAMENT", count: weeklyList.length },
    { id: "monthly", label: "MONTHLY TOURNAMENT", count: monthlyList.length },
    { id: "completed", label: "COMPLETED TOURNAMENTS", count: completedList.length },
  ];

  const upcomingPreview = [...weeklyList, ...monthlyList].filter(
    (t) => t.status !== "Completed"
  );

  return (
    <section
      id="tournaments"
      className="py-14 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto w-full space-y-6"
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="text-xs font-extrabold uppercase tracking-[0.25em] text-red-600">
            Live &amp; Scheduled Tournaments
          </span>
          <h2 className="text-3xl font-black tracking-tight text-zinc-950 mt-1">
            Weekly &amp; Monthly Kumite Tournaments
          </h2>
          <p className="text-xs sm:text-sm text-zinc-500 mt-1">
            Real-time match scorecards, knockout brackets, upcoming bouts, and official tournament results
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5 rounded-xl bg-zinc-200/80 p-1">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-extrabold uppercase tracking-wide cursor-pointer transition-colors ${
                activeTab === tab.id
                  ? "bg-red-600 text-white shadow-xs"
                  : "text-zinc-700 hover:text-zinc-950"
              }`}
            >
              {tab.id === "live" && liveMatches.length > 0 && (
                <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
              )}
              <span>{tab.label}</span>
              {tab.count > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] ${
                    activeTab === tab.id
                      ? "bg-black/25 text-white"
                      : "bg-zinc-300 text-zinc-800"
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* TAB: LIVE NOW */}
      {activeTab === "live" && (
        <div className="space-y-5">
          {liveMatches.length > 0 ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {liveMatches.map((m) => (
                <div
                  key={m.id}
                  className="rounded-2xl bg-zinc-950 text-white border border-zinc-800 p-5 space-y-4 shadow-md"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-red-600 text-[10px] font-black uppercase">
                      {m.status === "Paused" ? (
                        <>
                          <Pause className="w-3 h-3" /> PAUSED
                        </>
                      ) : (
                        <>
                          <Radio className="w-3 h-3 animate-pulse" /> LIVE NOW
                        </>
                      )}
                    </span>
                    <span className="text-xs font-bold text-zinc-400">
                      {m.tournament_name} • {m.round_name}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 items-center gap-3 text-center">
                    <div className="flex flex-col items-center gap-1.5">
                      <StudentAvatar
                        name={m.red_name}
                        photoUrl={m.red_photo}
                        size="lg"
                        bgClass="bg-red-600 text-white"
                      />
                      <p className="text-xs font-extrabold truncate max-w-full">
                        {m.red_name}
                      </p>
                      <p className="text-[10px] font-mono text-red-400">{m.red_code}</p>
                    </div>

                    <div>
                      <p className="font-scoreboard text-4xl font-bold tabular-nums">
                        <span className="text-red-400">{m.red_score}</span>
                        <span className="text-zinc-600 mx-2">:</span>
                        <span className="text-sky-400">{m.blue_score}</span>
                      </p>
                      <p className="text-[10px] font-bold uppercase text-zinc-400 mt-1">
                        {m.bracket_slot}
                      </p>
                    </div>

                    <div className="flex flex-col items-center gap-1.5">
                      <StudentAvatar
                        name={m.blue_name}
                        photoUrl={m.blue_photo}
                        size="lg"
                        bgClass="bg-sky-600 text-white"
                      />
                      <p className="text-xs font-extrabold truncate max-w-full">
                        {m.blue_name}
                      </p>
                      <p className="text-[10px] font-mono text-sky-400">{m.blue_code}</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-2xl bg-white border border-zinc-200 p-6 text-center space-y-2">
              <Swords className="w-7 h-7 text-zinc-400 mx-auto" />
              <p className="text-sm font-extrabold text-zinc-900">
                No Live Kumite Match Running Right Now
              </p>
              <p className="text-xs text-zinc-500">
                The live scoreboard automatically appears at the top of the homepage as soon as an Admin starts a tournament match.
              </p>
            </div>
          )}

          {/* Ended Broadcast Summary (IF broadcast is ENDED) */}
          {!activeBroadcast && latestEndedBroadcast && (
            <div className="rounded-2xl bg-zinc-900 text-white border border-zinc-700 p-4 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-zinc-400">
                  Broadcast Ended • {latestEndedBroadcast.tournament_name} ({latestEndedBroadcast.bracket_slot})
                </p>
                <p className="text-sm font-extrabold mt-0.5">
                  {latestEndedBroadcast.red_name} ({latestEndedBroadcast.red_score}) vs{" "}
                  {latestEndedBroadcast.blue_name} ({latestEndedBroadcast.blue_score})
                </p>
                {latestEndedBroadcast.winner_name && (
                  <p className="text-xs font-bold text-emerald-400 mt-0.5">
                    Final Winner: {latestEndedBroadcast.winner_name} ({latestEndedBroadcast.win_reason})
                  </p>
                )}
              </div>
              <span className="px-3 py-1 rounded-full bg-zinc-800 border border-zinc-600 text-zinc-300 text-xs font-bold uppercase">
                Broadcast Ended
              </span>
            </div>
          )}

          {/* Latest Confirmed Match Result (IF a match is completed) */}
          {latestCompleted && (
            <div className="rounded-2xl bg-emerald-50/70 border border-emerald-200 p-4 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <StudentAvatar
                  name={latestCompleted.winner_name}
                  photoUrl={latestCompleted.winner_photo}
                  size="md"
                  bgClass="bg-emerald-600 text-white"
                />
                <div>
                  <p className="text-[10px] font-black uppercase tracking-widest text-emerald-700">
                    Latest Official Match Result • {latestCompleted.tournament_name}
                  </p>
                  <p className="text-sm font-black text-zinc-950">
                    Winner: {latestCompleted.winner_name}{" "}
                    <span className="font-bold text-zinc-600">
                      ({latestCompleted.red_score} – {latestCompleted.blue_score} •{" "}
                      {latestCompleted.win_reason})
                    </span>
                  </p>
                  <p className="text-xs text-zinc-600">
                    {latestCompleted.red_name} vs {latestCompleted.blue_name} •{" "}
                    {latestCompleted.round_name}
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-emerald-600 text-white text-xs font-bold">
                <Trophy className="w-3.5 h-3.5" />
                Completed
              </span>
            </div>
          )}

          {/* Upcoming Weekly & Monthly Tournaments Preview */}
          {upcomingPreview.length > 0 && (
            <div className="space-y-4">
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-zinc-700">
                Active &amp; Upcoming Weekly / Monthly Tournaments
              </h3>
              {upcomingPreview.map((t) => (
                <TournamentDetailCard key={t.id} tournament={t} />
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB: WEEKLY TOURNAMENT */}
      {activeTab === "weekly" && (
        <div className="space-y-5">
          {weeklyList.length === 0 ? (
            <div className="rounded-2xl bg-white border border-zinc-200 p-10 text-center text-sm text-zinc-500 font-medium">
              No Weekly Tournaments Available
            </div>
          ) : (
            weeklyList.map((t) => <TournamentDetailCard key={t.id} tournament={t} />)
          )}
        </div>
      )}

      {/* TAB: MONTHLY TOURNAMENT */}
      {activeTab === "monthly" && (
        <div className="space-y-5">
          {monthlyList.length === 0 ? (
            <div className="rounded-2xl bg-white border border-zinc-200 p-10 text-center text-sm text-zinc-500 font-medium">
              No Monthly Tournaments Available
            </div>
          ) : (
            monthlyList.map((t) => <TournamentDetailCard key={t.id} tournament={t} />)
          )}
        </div>
      )}

      {/* TAB: COMPLETED TOURNAMENTS */}
      {activeTab === "completed" && (
        <div className="space-y-5">
          {completedList.length === 0 ? (
            <div className="rounded-2xl bg-white border border-zinc-200 p-10 text-center text-sm text-zinc-500 font-medium">
              No Completed Tournaments Yet
            </div>
          ) : (
            completedList.map((t) => <TournamentDetailCard key={t.id} tournament={t} />)
          )}
        </div>
      )}
    </section>
  );
}
