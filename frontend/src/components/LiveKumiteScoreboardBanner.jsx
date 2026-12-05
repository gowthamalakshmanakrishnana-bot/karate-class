import React, { useEffect, useState } from "react";
import { Pause, Radio, Shield, Trophy } from "lucide-react";
import StudentAvatar from "./StudentAvatar";

function formatClock(totalSeconds) {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const m = String(Math.floor(sec / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return `${m}:${s}`;
}

export function computeServerSyncedRemaining(match, clockOffsetMs = 0) {
  if (!match) return 0;
  const dur = Math.max(0, Number(match.duration_seconds || 120));
  const base = Math.max(0, Number(match.elapsed_seconds || 0));
  if (match.status === "Live" && match.timer_state === "Running" && match.timer_started_at) {
    const startedMs = Date.parse(match.timer_started_at);
    if (!Number.isNaN(startedMs)) {
      const nowServerMs = Date.now() + Number(clockOffsetMs || 0);
      const delta = Math.max(0, (nowServerMs - startedMs) / 1000);
      return Math.max(0, Math.ceil(dur - Math.min(dur, base + delta)));
    }
  }
  if (match.remaining_seconds !== undefined && match.timer_state !== "Running") {
    return Math.max(0, Number(match.remaining_seconds));
  }
  return Math.max(0, Math.ceil(dur - base));
}

function PenaltyStrip({ count, corner }) {
  const items = [
    { label: "1C", level: 1 },
    { label: "2C", level: 2 },
    { label: "3C", level: 3 },
    { label: "HC", level: 4 },
    { label: "H", level: 5 },
  ];
  return (
    <div className="flex flex-wrap items-center gap-1 mt-2">
      {items.map((it) => {
        const active = Number(count || 0) >= it.level;
        const isH = it.label === "H";
        return (
          <span
            key={it.label}
            className={`px-2 py-0.5 rounded text-[10px] font-black tracking-wider border ${
              active
                ? isH
                  ? "bg-red-600 border-red-400 text-white"
                  : "bg-yellow-400 border-yellow-300 text-zinc-950"
                : corner === "Red"
                ? "bg-black/45 border-white/15 text-white/45"
                : "bg-black/45 border-white/15 text-white/45"
            }`}
          >
            {it.label}
          </span>
        );
      })}
    </div>
  );
}

export default function LiveKumiteScoreboardBanner({
  liveMatches = [],
  clockOffsetMs = 0,
  realtimeConnected = false,
}) {
  const [selectedMatchId, setSelectedMatchId] = useState(null);
  const [remainingSec, setRemainingSec] = useState(0);

  // Pick selected match if still live/paused, else fall back to prioritized first match
  const activeMatch =
    liveMatches.find((m) => m.id === selectedMatchId) || liveMatches[0] || null;

  useEffect(() => {
    if (!activeMatch) return;
    const update = () => {
      setRemainingSec(computeServerSyncedRemaining(activeMatch, clockOffsetMs));
    };
    update();
    if (activeMatch.status === "Live" && activeMatch.timer_state === "Running") {
      const iv = setInterval(update, 250);
      return () => clearInterval(iv);
    }
  }, [
    activeMatch?.id,
    activeMatch?.status,
    activeMatch?.timer_state,
    activeMatch?.timer_started_at,
    activeMatch?.elapsed_seconds,
    activeMatch?.duration_seconds,
    activeMatch?.remaining_seconds,
    clockOffsetMs,
  ]);

  // Hide top banner completely when no match is running or paused
  if (!activeMatch) return null;

  const isPaused =
    activeMatch.status === "Paused" || activeMatch.timer_state === "Paused";
  const isTimerRunning =
    activeMatch.status === "Live" && activeMatch.timer_state === "Running";

  const redScore = Number(activeMatch.red_score || 0);
  const blueScore = Number(activeMatch.blue_score || 0);
  const redSenshu = activeMatch.senshu === "Red";
  const blueSenshu = activeMatch.senshu === "Blue";

  return (
    <section
      aria-label="Live Kumite Tournament Scoreboard"
      className="w-full bg-zinc-950 border-b-2 border-red-600/80 shadow-2xl"
    >
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-4 space-y-3">
        {/* Top Live Status Strip & Concurrent Bout Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {isPaused ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500 text-zinc-950 text-xs font-black uppercase tracking-wider shadow-sm">
                <Pause className="w-3.5 h-3.5" />
                PAUSED MATCH
              </span>
            ) : (
              <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-red-600 text-white text-xs font-black uppercase tracking-wider shadow-lg shadow-red-600/40">
                <span className="w-2.5 h-2.5 rounded-full bg-white animate-ping absolute opacity-60" />
                <span className="w-2.5 h-2.5 rounded-full bg-white relative" />
                LIVE KUMITE MATCH
              </span>
            )}
            <span className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-700 text-zinc-200 text-[11px] font-extrabold uppercase tracking-wider">
              {activeMatch.tournament_type} Tournament
            </span>
            <span className="text-xs font-bold text-zinc-300">
              {activeMatch.tournament_name}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {liveMatches.length > 1 && (
              <div className="flex flex-wrap items-center gap-1">
                {liveMatches.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedMatchId(m.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                      m.id === activeMatch.id
                        ? "bg-red-600 text-white"
                        : "bg-zinc-900 text-zinc-400 hover:text-white border border-zinc-800"
                    }`}
                  >
                    {m.tournament_type}: {m.bracket_slot}
                  </button>
                ))}
              </div>
            )}
            <span
              className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-zinc-400"
              title={
                realtimeConnected
                  ? "Connected to Supabase Realtime"
                  : "Live auto-sync active"
              }
            >
              <Radio
                className={`w-3 h-3 ${
                  realtimeConnected ? "text-emerald-400" : "text-zinc-400"
                }`}
              />
              {realtimeConnected ? "Realtime Sync" : "Auto Sync"}
            </span>
          </div>
        </div>

        {/* Main 3-Column Live Scoreboard Arena */}
        <div className="grid grid-cols-1 lg:grid-cols-12 rounded-2xl overflow-hidden border border-zinc-800 bg-black shadow-2xl">
          {/* RED CORNER (AKA) */}
          <div className="lg:col-span-5 bg-gradient-to-br from-[#d91414] via-[#b80d0d] to-[#7a0909] p-4 sm:p-5 flex items-center justify-between gap-4 text-white">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="relative shrink-0">
                <StudentAvatar
                  name={activeMatch.red_name}
                  photoUrl={activeMatch.red_photo}
                  size="xl"
                  bgClass="bg-black text-white ring-2 ring-white/80"
                />
                {redSenshu && (
                  <span
                    className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-yellow-400 text-zinc-950 font-black text-xs flex items-center justify-center shadow-md"
                    title="Senshu (First Unopposed Point Advantage)"
                  >
                    S
                  </span>
                )}
              </div>

              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded bg-black/50 text-[10px] font-black uppercase tracking-widest">
                    RED CORNER • AKA
                  </span>
                </div>
                <h2 className="text-lg sm:text-xl font-black tracking-tight truncate mt-1">
                  {activeMatch.red_name || "Red Competitor"}
                </h2>
                <p className="text-xs font-mono font-bold text-red-100 mt-0.5">
                  ID: {activeMatch.red_code || "—"}
                </p>
                <p className="text-xs font-semibold text-white/85 truncate">
                  {activeMatch.red_belt || "Registered Fighter"}
                </p>
                <PenaltyStrip count={activeMatch.red_penalties} corner="Red" />
              </div>
            </div>

            <div className="shrink-0 bg-black/85 border-2 border-white/25 rounded-2xl px-4 sm:px-5 py-3 text-center min-w-[84px] sm:min-w-[100px] shadow-inner">
              <p className="text-[9px] font-black uppercase tracking-widest text-red-400">
                Score
              </p>
              <p className="font-scoreboard text-5xl sm:text-6xl font-bold leading-none tabular-nums text-white mt-0.5">
                {redScore}
              </p>
              <p className="text-[10px] text-zinc-400 font-bold mt-1">
                Y:{activeMatch.red_yuko} W:{activeMatch.red_wazaari} I:{activeMatch.red_ippon}
              </p>
            </div>
          </div>

          {/* CENTER CLOCK & MATCH STATUS */}
          <div className="lg:col-span-2 bg-zinc-950 border-y lg:border-y-0 lg:border-x border-zinc-800 p-4 flex flex-row lg:flex-col items-center justify-between lg:justify-center gap-3 text-center">
            <div className="space-y-1 text-left lg:text-center">
              <p className="text-[10px] font-black uppercase tracking-widest text-red-500">
                {activeMatch.round_name || `Round ${activeMatch.round_number}`}
              </p>
              <p className="text-xs font-bold text-white leading-snug">
                Round {activeMatch.round_number} • {activeMatch.bracket_slot}
              </p>
              {activeMatch.division_name &&
                activeMatch.division_name !== "Open Division" && (
                  <p className="text-[10px] text-zinc-400">
                    {activeMatch.division_name}
                  </p>
                )}
            </div>

            <div className="px-4 py-2 rounded-xl bg-zinc-900 border border-zinc-700/80 shadow-inner">
              <p className="text-[9px] font-extrabold uppercase tracking-widest text-zinc-400">
                Match Clock
              </p>
              <p
                className={`font-scoreboard text-4xl sm:text-5xl font-bold tabular-nums leading-none mt-1 ${
                  remainingSec === 0
                    ? "text-red-400"
                    : isTimerRunning
                    ? "text-emerald-400"
                    : "text-amber-300"
                }`}
              >
                {formatClock(remainingSec)}
              </p>
            </div>

            <div className="flex flex-col items-end lg:items-center gap-1">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${
                  isPaused
                    ? "bg-amber-500/20 text-amber-300 border border-amber-400/40"
                    : isTimerRunning
                    ? "bg-emerald-500/20 text-emerald-300 border border-emerald-400/40"
                    : activeMatch.timer_state === "Finished"
                    ? "bg-red-500/20 text-red-300 border border-red-400/40"
                    : "bg-zinc-800 text-zinc-200 border border-zinc-700"
                }`}
              >
                <Shield className="w-3 h-3" />
                {isPaused
                  ? "Paused"
                  : isTimerRunning
                  ? "Live Running"
                  : activeMatch.timer_state === "Finished"
                  ? "Time Ended"
                  : "Match Ready"}
              </span>
              <span className="text-[10px] text-zinc-500 font-semibold">
                Gap {activeMatch.winning_gap ?? 8} • Max Pen{" "}
                {activeMatch.max_penalties ?? 4}
              </span>
            </div>
          </div>

          {/* BLUE CORNER (AO) */}
          <div className="lg:col-span-5 bg-gradient-to-bl from-[#0284c7] via-[#0369a1] to-[#0c4a6e] p-4 sm:p-5 flex items-center justify-between gap-4 text-white">
            <div className="shrink-0 bg-black/85 border-2 border-white/25 rounded-2xl px-4 sm:px-5 py-3 text-center min-w-[84px] sm:min-w-[100px] shadow-inner order-1 lg:order-none">
              <p className="text-[9px] font-black uppercase tracking-widest text-sky-400">
                Score
              </p>
              <p className="font-scoreboard text-5xl sm:text-6xl font-bold leading-none tabular-nums text-white mt-0.5">
                {blueScore}
              </p>
              <p className="text-[10px] text-zinc-400 font-bold mt-1">
                Y:{activeMatch.blue_yuko} W:{activeMatch.blue_wazaari} I:{activeMatch.blue_ippon}
              </p>
            </div>

            <div className="flex items-center gap-3.5 min-w-0 flex-1 justify-end text-right">
              <div className="min-w-0">
                <div className="flex items-center justify-end gap-1.5">
                  <span className="px-2 py-0.5 rounded bg-black/50 text-[10px] font-black uppercase tracking-widest">
                    BLUE CORNER • AO
                  </span>
                </div>
                <h2 className="text-lg sm:text-xl font-black tracking-tight truncate mt-1">
                  {activeMatch.blue_name || "Blue Competitor"}
                </h2>
                <p className="text-xs font-mono font-bold text-sky-100 mt-0.5">
                  ID: {activeMatch.blue_code || "—"}
                </p>
                <p className="text-xs font-semibold text-white/85 truncate">
                  {activeMatch.blue_belt || "Registered Fighter"}
                </p>
                <div className="flex justify-end">
                  <PenaltyStrip count={activeMatch.blue_penalties} corner="Blue" />
                </div>
              </div>

              <div className="relative shrink-0">
                <StudentAvatar
                  name={activeMatch.blue_name}
                  photoUrl={activeMatch.blue_photo}
                  size="xl"
                  bgClass="bg-black text-white ring-2 ring-white/80"
                />
                {blueSenshu && (
                  <span
                    className="absolute -bottom-1 -left-1 w-6 h-6 rounded-full bg-yellow-400 text-zinc-950 font-black text-xs flex items-center justify-center shadow-md"
                    title="Senshu (First Unopposed Point Advantage)"
                  >
                    S
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
