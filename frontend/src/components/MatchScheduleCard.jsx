import React from "react";
import {
  Calendar,
  CheckCircle2,
  Clock,
  Crown,
  PauseCircle,
  Radio,
  Scale,
  User,
} from "lucide-react";
import StudentAvatar from "./StudentAvatar";
import { formatTime12h } from "../utils/format";

export function getScheduleStatusMeta(match) {
  const st = match?.status || "Scheduled";
  if (st === "Live") {
    return {
      label: "LIVE",
      badgeClass: "bg-red-600 text-white shadow-sm shadow-red-600/30",
      cardClass:
        "bg-gradient-to-br from-red-50 via-white to-rose-50/80 border-red-500 ring-2 ring-red-500/25 shadow-md",
      isLive: true,
    };
  }
  if (st === "Paused") {
    return {
      label: "LIVE (PAUSED)",
      badgeClass: "bg-amber-500 text-zinc-950",
      cardClass:
        "bg-gradient-to-br from-amber-50 via-white to-amber-50/60 border-amber-400 ring-2 ring-amber-400/25 shadow-md",
      isLive: true,
    };
  }
  if (st === "Completed") {
    return {
      label: "Completed",
      badgeClass: "bg-emerald-600 text-white",
      cardClass: "bg-emerald-50/35 border-emerald-200",
      isLive: false,
    };
  }
  if (st === "Postponed") {
    return {
      label: "Postponed",
      badgeClass: "bg-orange-100 text-orange-800 border border-orange-300",
      cardClass: "bg-orange-50/40 border-orange-200",
      isLive: false,
    };
  }
  return {
    label: "Upcoming",
    badgeClass: "bg-blue-100 text-blue-800 border border-blue-200",
    cardClass: "bg-white border-zinc-200",
    isLive: false,
  };
}

export default function MatchScheduleCard({
  match,
  index = 0,
  isNextUp = false,
  adminActions = null,
}) {
  const meta = getScheduleStatusMeta(match);
  const matchNum =
    Number(match?.match_number || 0) > 0 ? match.match_number : index + 1;
  const formattedTime = match?.scheduled_time
    ? formatTime12h(match.scheduled_time)
    : "Time TBD";

  const highlightedCardClass =
    !meta.isLive && isNextUp
      ? "bg-amber-50/50 border-amber-400 ring-2 ring-amber-400/30 shadow-sm"
      : meta.cardClass;

  return (
    <div
      className={`rounded-2xl border p-4 transition-all space-y-3 ${highlightedCardClass}`}
    >
      {/* Top Row: Match Number, Time & Status Indicator */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="px-2.5 py-0.5 rounded-lg bg-zinc-950 text-white text-[11px] font-black uppercase tracking-wider">
            Match #{matchNum}
          </span>
          <span className="inline-flex items-center gap-1 text-xs font-bold text-zinc-700">
            <Clock className="w-3.5 h-3.5 text-red-600" />
            {formattedTime}
          </span>
          {match?.round_name && (
            <span className="text-[11px] font-bold text-zinc-500">
              • {match.round_name}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {isNextUp && !meta.isLive && (
            <span className="px-2 py-0.5 rounded-full bg-amber-400 text-zinc-950 text-[10px] font-black uppercase tracking-wider">
              Next Match
            </span>
          )}
          <span
            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${meta.badgeClass}`}
          >
            {meta.isLive && <Radio className="w-2.5 h-2.5 animate-pulse" />}
            {match?.status === "Completed" && <CheckCircle2 className="w-2.5 h-2.5" />}
            {match?.status === "Postponed" && <PauseCircle className="w-2.5 h-2.5" />}
            {meta.label}
          </span>
        </div>
      </div>

      {/* Competitors Row: Player 1 (Red) vs Player 2 (Blue) */}
      <div className="grid grid-cols-1 sm:grid-cols-11 items-center gap-2 rounded-xl bg-zinc-950/95 text-white p-3">
        {/* Player 1 */}
        <div className="sm:col-span-5 flex items-center gap-2.5 min-w-0">
          <StudentAvatar
            name={match?.red_name || "TBD"}
            photoUrl={match?.red_photo}
            size="sm"
            bgClass="bg-red-600 text-white shrink-0"
          />
          <div className="min-w-0">
            <p className="text-[10px] font-black uppercase tracking-wider text-red-400">
              Player 1 • Red
            </p>
            <p className="text-xs sm:text-sm font-black truncate">
              {match?.red_name || "Awaiting Winner"}
            </p>
          </div>
        </div>

        {/* Center VS / Live Score */}
        <div className="sm:col-span-1 flex items-center justify-center">
          {meta.isLive || match?.status === "Completed" ? (
            <span className="px-2 py-0.5 rounded-md bg-zinc-800 border border-zinc-700 text-xs font-black tabular-nums whitespace-nowrap">
              {match?.red_score ?? 0} - {match?.blue_score ?? 0}
            </span>
          ) : (
            <span className="text-[11px] font-black text-zinc-400 uppercase">VS</span>
          )}
        </div>

        {/* Player 2 */}
        <div className="sm:col-span-5 flex items-center sm:justify-end gap-2.5 min-w-0">
          <div className="min-w-0 sm:text-right order-2 sm:order-1">
            <p className="text-[10px] font-black uppercase tracking-wider text-sky-400">
              Player 2 • Blue
            </p>
            <p className="text-xs sm:text-sm font-black truncate">
              {match?.blue_name || "Awaiting Winner"}
            </p>
          </div>
          <StudentAvatar
            name={match?.blue_name || "TBD"}
            photoUrl={match?.blue_photo}
            size="sm"
            bgClass="bg-sky-600 text-white shrink-0 order-1 sm:order-2"
          />
        </div>
      </div>

      {/* Categories & Date Row */}
      <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-zinc-700">
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-100 border border-zinc-200">
          <Scale className="w-3 h-3 text-red-600" />
          Weight: <strong className="text-zinc-950">{match?.weight_category || "Open Weight"}</strong>
        </span>
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-100 border border-zinc-200">
          <User className="w-3 h-3 text-blue-600" />
          Age: <strong className="text-zinc-950">{match?.age_category || "Open Age"}</strong>
        </span>
        {match?.scheduled_date && (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-100 border border-zinc-200">
            <Calendar className="w-3 h-3 text-zinc-500" />
            {match.scheduled_date}
          </span>
        )}
      </div>

      {/* Winner Banner (After Completion) */}
      {match?.status === "Completed" && match?.winner_name && (
        <div className="rounded-xl bg-emerald-100/80 border border-emerald-300 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-black text-emerald-950">
            <Crown className="w-4 h-4 text-amber-600 shrink-0" />
            Winner: {match.winner_name} ({match.winner_corner})
          </span>
          <span className="font-bold text-emerald-800">
            {match.red_score} – {match.blue_score} • {match.win_reason || "Points"}
          </span>
        </div>
      )}

      {/* Optional Admin Controls Slot */}
      {adminActions && <div className="pt-1 border-t border-zinc-200/80">{adminActions}</div>}
    </div>
  );
}
