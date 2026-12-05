import React, { useEffect, useState } from "react";
import { Eye, Pause, Radio, Shield, Video } from "lucide-react";
import LiveBroadcastVideoPlayer from "./LiveBroadcastVideoPlayer";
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
  if (
    (match.status === "Live" || match.match_status === "Live") &&
    match.timer_state === "Running" &&
    match.timer_started_at
  ) {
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

function PenaltyStrip({ count }) {
  const items = [
    { label: "1C", level: 1 },
    { label: "2C", level: 2 },
    { label: "3C", level: 3 },
    { label: "HC", level: 4 },
    { label: "H", level: 5 },
  ];
  return (
    <div className="flex flex-wrap items-center gap-1 mt-1.5">
      {items.map((it) => {
        const active = Number(count || 0) >= it.level;
        const isH = it.label === "H";
        return (
          <span
            key={it.label}
            className={`px-1.5 py-0.5 rounded text-[10px] font-black tracking-wider border ${
              active
                ? isH
                  ? "bg-red-600 border-red-400 text-white"
                  : "bg-yellow-400 border-yellow-300 text-zinc-950"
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
  activeBroadcast = null,
  clockOffsetMs = 0,
  realtimeConnected = false,
  onBroadcastRefresh,
}) {
  const [selectedMatchId, setSelectedMatchId] = useState(null);
  const [remainingSec, setRemainingSec] = useState(0);
  const [liveViewerCount, setLiveViewerCount] = useState(
    Number(activeBroadcast?.viewer_count || 0)
  );

  useEffect(() => {
    setLiveViewerCount(Number(activeBroadcast?.viewer_count || 0));
  }, [activeBroadcast?.viewer_count]);

  const hasLiveVideo =
    activeBroadcast &&
    (activeBroadcast.broadcast_status === "LIVE" ||
      activeBroadcast.broadcast_status === "PAUSED");

  const matchedFromLiveList = activeBroadcast
    ? liveMatches.find((m) => m.id === activeBroadcast.match_id) || activeBroadcast
    : null;

  const activeMatch =
    (hasLiveVideo ? matchedFromLiveList : null) ||
    liveMatches.find((m) => m.id === selectedMatchId) ||
    liveMatches[0] ||
    null;

  useEffect(() => {
    if (!activeMatch) return;
    const update = () => {
      setRemainingSec(computeServerSyncedRemaining(activeMatch, clockOffsetMs));
    };
    update();
    const isRunningMatch =
      (activeMatch.status === "Live" || activeMatch.match_status === "Live") &&
      activeMatch.timer_state === "Running";
    if (isRunningMatch) {
      const iv = setInterval(update, 250);
      return () => clearInterval(iv);
    }
  }, [
    activeMatch?.id,
    activeMatch?.match_id,
    activeMatch?.status,
    activeMatch?.match_status,
    activeMatch?.timer_state,
    activeMatch?.timer_started_at,
    activeMatch?.elapsed_seconds,
    activeMatch?.duration_seconds,
    activeMatch?.remaining_seconds,
    clockOffsetMs,
  ]);

  if (!activeMatch && !hasLiveVideo) return null;

  const matchStat = activeMatch?.status || activeMatch?.match_status || "Live";
  const isPaused =
    matchStat === "Paused" ||
    activeMatch?.timer_state === "Paused" ||
    activeBroadcast?.broadcast_status === "PAUSED";
  const isTimerRunning =
    (matchStat === "Live" || !matchStat) && activeMatch?.timer_state === "Running";

  const redScore = Number(activeMatch?.red_score || 0);
  const blueScore = Number(activeMatch?.blue_score || 0);
  const redSenshu = activeMatch?.senshu === "Red";
  const blueSenshu = activeMatch?.senshu === "Blue";

  return (
    <section
      aria-label="Live Kumite Broadcast & Scoreboard"
      className="w-full bg-zinc-950 border-b-2 border-red-600/80 shadow-2xl"
    >
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-4 space-y-3">
        {/* Top Live Status Strip & Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {isPaused ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500 text-zinc-950 text-xs font-black uppercase tracking-wider shadow-sm">
                <Pause className="w-3.5 h-3.5" />
                {hasLiveVideo && activeBroadcast?.broadcast_status === "PAUSED"
                  ? "BROADCAST PAUSED"
                  : "PAUSED MATCH"}
              </span>
            ) : (
              <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-red-600 text-white text-xs font-black uppercase tracking-wider shadow-lg shadow-red-600/40">
                <span className="w-2.5 h-2.5 rounded-full bg-white animate-ping absolute opacity-60" />
                <span className="w-2.5 h-2.5 rounded-full bg-white relative" />
                {hasLiveVideo ? "LIVE CAMERA BROADCAST" : "LIVE KUMITE MATCH"}
              </span>
            )}
            <span className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-700 text-zinc-200 text-[11px] font-extrabold uppercase tracking-wider">
              {activeMatch?.tournament_type} Tournament
            </span>
            <span className="text-xs font-bold text-zinc-300">
              {activeMatch?.tournament_name}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {hasLiveVideo && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-700 text-xs font-bold text-zinc-200">
                <Eye className="w-3.5 h-3.5 text-red-400" />
                {liveViewerCount} Viewers
              </span>
            )}
            {liveMatches.length > 1 && (
              <div className="flex flex-wrap items-center gap-1">
                {liveMatches.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedMatchId(m.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                      m.id === activeMatch?.id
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

        {/* Layout A: Combined Live Video + Stacked Broadcast Scoreboard (Zero Horizontal Clipping) */}
        {hasLiveVideo ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            <div className="lg:col-span-7 flex flex-col justify-center">
              <LiveBroadcastVideoPlayer
                key={activeBroadcast.stream_room_id}
                broadcast={activeBroadcast}
                onStatusSignal={() => onBroadcastRefresh?.()}
                onViewerCountSignal={(c) => setLiveViewerCount(Number(c || 0))}
              />
            </div>

            <div className="lg:col-span-5 flex flex-col rounded-2xl overflow-hidden border border-zinc-800 bg-black shadow-2xl">
              {/* Top Match Header & Synchronized Clock */}
              <div className="px-4 py-3 bg-zinc-950 border-b border-zinc-800 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] font-black uppercase tracking-widest text-red-500 truncate">
                    {activeMatch?.round_name || `Round ${activeMatch?.round_number}`}
                  </p>
                  <p className="text-xs font-bold text-zinc-300 truncate">
                    Round {activeMatch?.round_number} • {activeMatch?.bracket_slot}
                  </p>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${
                      isPaused
                        ? "bg-amber-500/20 text-amber-300 border border-amber-400/40"
                        : isTimerRunning
                        ? "bg-emerald-500/20 text-emerald-300 border border-emerald-400/40"
                        : activeMatch?.timer_state === "Finished"
                        ? "bg-red-500/20 text-red-300 border border-red-400/40"
                        : "bg-zinc-800 text-zinc-200 border border-zinc-700"
                    }`}
                  >
                    <Video className="w-3 h-3" />
                    {isPaused
                      ? "Paused"
                      : isTimerRunning
                      ? "Running"
                      : activeMatch?.timer_state === "Finished"
                      ? "Ended"
                      : "Ready"}
                  </span>

                  <div className="px-3 py-1 rounded-xl bg-zinc-900 border border-zinc-700">
                    <span
                      className={`font-scoreboard text-3xl sm:text-4xl font-bold tabular-nums leading-none ${
                        remainingSec === 0
                          ? "text-red-400"
                          : isTimerRunning
                          ? "text-emerald-400"
                          : "text-amber-300"
                      }`}
                    >
                      {formatClock(remainingSec)}
                    </span>
                  </div>
                </div>
              </div>

              {/* RED CORNER ROW */}
              <div className="flex-1 bg-gradient-to-r from-[#c81212] via-[#9e0c0c] to-[#630707] p-4 flex items-center justify-between gap-3 text-white border-b border-zinc-900">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="relative shrink-0">
                    <StudentAvatar
                      name={activeMatch?.red_name}
                      photoUrl={activeMatch?.red_photo}
                      size="lg"
                      bgClass="bg-black text-white ring-2 ring-white/80"
                    />
                    {redSenshu && (
                      <span
                        className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-yellow-400 text-zinc-950 font-black text-xs flex items-center justify-center shadow-md"
                        title="Senshu"
                      >
                        S
                      </span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <span className="px-2 py-0.5 rounded bg-black/50 text-[10px] font-black uppercase tracking-widest">
                      RED CORNER • AKA
                    </span>
                    <h3 className="text-base sm:text-lg font-black truncate mt-0.5">
                      {activeMatch?.red_name || "Red Competitor"}
                    </h3>
                    <p className="text-[11px] font-mono text-red-100 truncate">
                      ID: {activeMatch?.red_code || "—"} • {activeMatch?.red_belt || "Registered"}
                    </p>
                    <PenaltyStrip count={activeMatch?.red_penalties} />
                  </div>
                </div>

                <div className="shrink-0 bg-black/85 border-2 border-white/25 rounded-2xl px-4 py-2 text-center min-w-[78px]">
                  <p className="text-[9px] font-black uppercase tracking-widest text-red-400">
                    Score
                  </p>
                  <p className="font-scoreboard text-4xl sm:text-5xl font-bold leading-none tabular-nums text-white">
                    {redScore}
                  </p>
                  <p className="text-[10px] text-zinc-400 font-bold mt-0.5">
                    Y:{activeMatch?.red_yuko ?? 0} W:{activeMatch?.red_wazaari ?? 0} I:
                    {activeMatch?.red_ippon ?? 0}
                  </p>
                </div>
              </div>

              {/* BLUE CORNER ROW */}
              <div className="flex-1 bg-gradient-to-r from-[#0369a1] via-[#025688] to-[#083858] p-4 flex items-center justify-between gap-3 text-white">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="relative shrink-0">
                    <StudentAvatar
                      name={activeMatch?.blue_name}
                      photoUrl={activeMatch?.blue_photo}
                      size="lg"
                      bgClass="bg-black text-white ring-2 ring-white/80"
                    />
                    {blueSenshu && (
                      <span
                        className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-yellow-400 text-zinc-950 font-black text-xs flex items-center justify-center shadow-md"
                        title="Senshu"
                      >
                        S
                      </span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <span className="px-2 py-0.5 rounded bg-black/50 text-[10px] font-black uppercase tracking-widest">
                      BLUE CORNER • AO
                    </span>
                    <h3 className="text-base sm:text-lg font-black truncate mt-0.5">
                      {activeMatch?.blue_name || "Blue Competitor"}
                    </h3>
                    <p className="text-[11px] font-mono text-sky-100 truncate">
                      ID: {activeMatch?.blue_code || "—"} • {activeMatch?.blue_belt || "Registered"}
                    </p>
                    <PenaltyStrip count={activeMatch?.blue_penalties} />
                  </div>
                </div>

                <div className="shrink-0 bg-black/85 border-2 border-white/25 rounded-2xl px-4 py-2 text-center min-w-[78px]">
                  <p className="text-[9px] font-black uppercase tracking-widest text-sky-400">
                    Score
                  </p>
                  <p className="font-scoreboard text-4xl sm:text-5xl font-bold leading-none tabular-nums text-white">
                    {blueScore}
                  </p>
                  <p className="text-[10px] text-zinc-400 font-bold mt-0.5">
                    Y:{activeMatch?.blue_yuko ?? 0} W:{activeMatch?.blue_wazaari ?? 0} I:
                    {activeMatch?.blue_ippon ?? 0}
                  </p>
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* Layout B: Full-Width Scoreboard-Only Arena (No Video Broadcast Active) */
          <div className="grid grid-cols-1 lg:grid-cols-12 rounded-2xl overflow-hidden border border-zinc-800 bg-black shadow-2xl">
            <div className="lg:col-span-5 bg-gradient-to-br from-[#d91414] via-[#b80d0d] to-[#7a0909] p-4 sm:p-5 flex items-center justify-between gap-4 text-white">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="relative shrink-0">
                  <StudentAvatar
                    name={activeMatch?.red_name}
                    photoUrl={activeMatch?.red_photo}
                    size="xl"
                    bgClass="bg-black text-white ring-2 ring-white/80"
                  />
                  {redSenshu && (
                    <span className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-yellow-400 text-zinc-950 font-black text-xs flex items-center justify-center shadow-md">
                      S
                    </span>
                  )}
                </div>

                <div className="min-w-0">
                  <span className="px-2 py-0.5 rounded bg-black/50 text-[10px] font-black uppercase tracking-widest">
                    RED CORNER • AKA
                  </span>
                  <h2 className="text-lg sm:text-xl font-black tracking-tight truncate mt-1">
                    {activeMatch?.red_name || "Red Competitor"}
                  </h2>
                  <p className="text-xs font-mono font-bold text-red-100 mt-0.5">
                    ID: {activeMatch?.red_code || "—"}
                  </p>
                  <p className="text-xs font-semibold text-white/85 truncate">
                    {activeMatch?.red_belt || "Registered Fighter"}
                  </p>
                  <PenaltyStrip count={activeMatch?.red_penalties} />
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
                  Y:{activeMatch?.red_yuko ?? 0} W:{activeMatch?.red_wazaari ?? 0} I:
                  {activeMatch?.red_ippon ?? 0}
                </p>
              </div>
            </div>

            <div className="lg:col-span-2 bg-zinc-950 border-y lg:border-y-0 lg:border-x border-zinc-800 p-4 flex flex-row lg:flex-col items-center justify-between lg:justify-center gap-3 text-center">
              <div className="space-y-1 text-left lg:text-center">
                <p className="text-[10px] font-black uppercase tracking-widest text-red-500">
                  {activeMatch?.round_name || `Round ${activeMatch?.round_number}`}
                </p>
                <p className="text-xs font-bold text-white leading-snug">
                  Round {activeMatch?.round_number} • {activeMatch?.bracket_slot}
                </p>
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

              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${
                  isPaused
                    ? "bg-amber-500/20 text-amber-300 border border-amber-400/40"
                    : isTimerRunning
                    ? "bg-emerald-500/20 text-emerald-300 border border-emerald-400/40"
                    : activeMatch?.timer_state === "Finished"
                    ? "bg-red-500/20 text-red-300 border border-red-400/40"
                    : "bg-zinc-800 text-zinc-200 border border-zinc-700"
                }`}
              >
                <Shield className="w-3 h-3" />
                {isPaused
                  ? "Paused"
                  : isTimerRunning
                  ? "Live Running"
                  : activeMatch?.timer_state === "Finished"
                  ? "Time Ended"
                  : "Match Ready"}
              </span>
            </div>

            <div className="lg:col-span-5 bg-gradient-to-bl from-[#0284c7] via-[#0369a1] to-[#0c4a6e] p-4 sm:p-5 flex items-center justify-between gap-4 text-white">
              <div className="shrink-0 bg-black/85 border-2 border-white/25 rounded-2xl px-4 sm:px-5 py-3 text-center min-w-[84px] sm:min-w-[100px] shadow-inner">
                <p className="text-[9px] font-black uppercase tracking-widest text-sky-400">
                  Score
                </p>
                <p className="font-scoreboard text-5xl sm:text-6xl font-bold leading-none tabular-nums text-white mt-0.5">
                  {blueScore}
                </p>
                <p className="text-[10px] text-zinc-400 font-bold mt-1">
                  Y:{activeMatch?.blue_yuko ?? 0} W:{activeMatch?.blue_wazaari ?? 0} I:
                  {activeMatch?.blue_ippon ?? 0}
                </p>
              </div>

              <div className="flex items-center gap-3.5 min-w-0 flex-1 justify-end text-right">
                <div className="min-w-0">
                  <span className="px-2 py-0.5 rounded bg-black/50 text-[10px] font-black uppercase tracking-widest">
                    BLUE CORNER • AO
                  </span>
                  <h2 className="text-lg sm:text-xl font-black tracking-tight truncate mt-1">
                    {activeMatch?.blue_name || "Blue Competitor"}
                  </h2>
                  <p className="text-xs font-mono font-bold text-sky-100 mt-0.5">
                    ID: {activeMatch?.blue_code || "—"}
                  </p>
                  <p className="text-xs font-semibold text-white/85 truncate">
                    {activeMatch?.blue_belt || "Registered Fighter"}
                  </p>
                  <div className="flex justify-end">
                    <PenaltyStrip count={activeMatch?.blue_penalties} />
                  </div>
                </div>

                <div className="relative shrink-0">
                  <StudentAvatar
                    name={activeMatch?.blue_name}
                    photoUrl={activeMatch?.blue_photo}
                    size="xl"
                    bgClass="bg-black text-white ring-2 ring-white/80"
                  />
                  {blueSenshu && (
                    <span className="absolute -bottom-1 -left-1 w-6 h-6 rounded-full bg-yellow-400 text-zinc-950 font-black text-xs flex items-center justify-center shadow-md">
                      S
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
