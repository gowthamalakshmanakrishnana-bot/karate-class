import React, { useCallback, useEffect, useState } from "react";
import {
  Medal,
  Trophy,
  Eye,
  EyeOff,
  Edit3,
  History,
  Search,
  ShieldAlert,
} from "lucide-react";
import { api } from "../api";
import Modal from "../components/Modal";
import StudentAvatar from "../components/StudentAvatar";
import { BELT_RANKS, formatDateNice } from "../utils/format";

const AGE_GROUP_OPTIONS = ["All", "Under 10", "10-13 Years", "14-17 Years", "18+ Senior"];

export default function AdminLeaderboardView({ notify }) {
  const [boardType, setBoardType] = useState("Overall"); // Overall | Weekly | Monthly
  const [ageGroup, setAgeGroup] = useState("All");
  const [gender, setGender] = useState("All");
  const [beltRank, setBeltRank] = useState("All");
  const [search, setSearch] = useState("");
  const [section, setSection] = useState("rankings"); // rankings | matches | publish | audit

  const [data, setData] = useState({
    rankings: [],
    tournaments: [],
    match_history: [],
    audit_logs: [],
  });
  const [loading, setLoading] = useState(true);

  const [correctTarget, setCorrectTarget] = useState(null);
  const [corrForm, setCorrForm] = useState({
    winner_corner: "Red",
    red_score: 0,
    blue_score: 0,
    win_reason: "Points",
    correction_reason: "",
  });
  const [savingCorr, setSavingCorr] = useState(false);

  const loadLeaderboard = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getAdminLeaderboard({
        tournament_type: boardType,
        age_group: ageGroup === "All" ? undefined : ageGroup,
        gender: gender === "All" ? undefined : gender,
        belt_rank: beltRank === "All" ? undefined : beltRank,
        search,
      });
      setData(res);
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setLoading(false);
    }
  }, [boardType, ageGroup, gender, beltRank, search, notify]);

  useEffect(() => {
    const t = setTimeout(loadLeaderboard, 120);
    return () => clearTimeout(t);
  }, [loadLeaderboard]);

  const handleTogglePublish = async (t) => {
    try {
      await api.publishTournament(t.id, !t.is_published);
      notify(
        !t.is_published
          ? `"${t.name}" published to Homepage Leaderboard`
          : `"${t.name}" unpublished from Homepage Leaderboard`
      );
      await loadLeaderboard();
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const openCorrectModal = (m) => {
    setCorrectTarget(m);
    setCorrForm({
      winner_corner: m.winner_corner === "Blue" ? "Blue" : "Red",
      red_score: m.red_score,
      blue_score: m.blue_score,
      win_reason: m.win_reason || "Points",
      correction_reason: "",
    });
  };

  const handleSubmitCorrection = async (e) => {
    e.preventDefault();
    if (!correctTarget) return;
    setSavingCorr(true);
    try {
      await api.correctTournamentMatch(correctTarget.id, {
        winner_corner: corrForm.winner_corner,
        red_score: Number(corrForm.red_score),
        blue_score: Number(corrForm.blue_score),
        red_yuko: correctTarget.red_yuko || 0,
        red_wazaari: correctTarget.red_wazaari || 0,
        red_ippon: correctTarget.red_ippon || 0,
        blue_yuko: correctTarget.blue_yuko || 0,
        blue_wazaari: correctTarget.blue_wazaari || 0,
        blue_ippon: correctTarget.blue_ippon || 0,
        red_penalties: correctTarget.red_penalties || 0,
        blue_penalties: correctTarget.blue_penalties || 0,
        senshu: correctTarget.senshu || "None",
        duration_seconds: correctTarget.duration_seconds || 120,
        elapsed_seconds: correctTarget.elapsed_seconds || 0,
        notes: "",
        win_reason: corrForm.win_reason,
        correction_reason: corrForm.correction_reason,
      });
      notify("Result corrected, bracket & leaderboard updated, and audit log recorded");
      setCorrectTarget(null);
      await loadLeaderboard();
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setSavingCorr(false);
    }
  };

  return (
    <div className="space-y-6 animate-fade-slide">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-zinc-950 tracking-tight">
            Admin Leaderboard Management
          </h2>
          <p className="text-xs text-zinc-500">
            Overall &amp; Monthly Kumite rankings, category filters, match result corrections with audit history, and homepage publishing
          </p>
        </div>

        <div className="inline-flex rounded-xl bg-zinc-200/75 p-1">
          {[
            { id: "rankings", label: "Rankings", icon: Medal },
            { id: "matches", label: "Match History", icon: Trophy },
            { id: "publish", label: "Publish Control", icon: Eye },
            { id: "audit", label: "Audit Log", icon: History },
          ].map((s) => {
            const Icon = s.icon;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setSection(s.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  section === s.id
                    ? "bg-zinc-950 text-white shadow-xs"
                    : "text-zinc-600 hover:text-zinc-950"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {s.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* SECTION 1: STUDENT RANKINGS */}
      {section === "rankings" && (
        <div className="rounded-2xl bg-white border border-zinc-200 shadow-xs overflow-hidden">
          <div className="p-4 border-b border-zinc-200 bg-zinc-50 flex flex-wrap items-center justify-between gap-3">
            {/* Overall / Monthly Type Tabs */}
            <div className="inline-flex rounded-xl bg-white border border-zinc-200 p-1">
              {[
                { id: "Overall", label: "All Rankings" },
                { id: "Monthly", label: "Monthly Kumite" },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setBoardType(t.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                    boardType === t.id
                      ? "bg-red-600 text-white"
                      : "text-zinc-600 hover:text-zinc-950"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Category Filters */}
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={ageGroup}
                onChange={(e) => setAgeGroup(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl border border-zinc-300 text-xs font-semibold bg-white"
              >
                {AGE_GROUP_OPTIONS.map((a) => (
                  <option key={a} value={a}>
                    {a === "All" ? "All Ages" : a}
                  </option>
                ))}
              </select>
              <select
                value={gender}
                onChange={(e) => setGender(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl border border-zinc-300 text-xs font-semibold bg-white"
              >
                <option value="All">All Genders</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
              </select>
              <select
                value={beltRank}
                onChange={(e) => setBeltRank(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl border border-zinc-300 text-xs font-semibold bg-white"
              >
                <option value="All">All Belts</option>
                {BELT_RANKS.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search student..."
                  className="pl-8 pr-3 py-1.5 rounded-xl border border-zinc-300 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-red-600"
                />
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-zinc-950 text-white text-xs uppercase">
                <tr>
                  <th className="py-3 px-4">Rank</th>
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4">Category / Belt</th>
                  <th className="py-3 px-4 text-center">Tournaments</th>
                  <th className="py-3 px-4 text-center">Titles Won</th>
                  <th className="py-3 px-4 text-center">Wins / Losses</th>
                  <th className="py-3 px-4 text-right">Win %</th>
                  <th className="py-3 px-4 text-right">Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-zinc-400">
                      Loading rankings...
                    </td>
                  </tr>
                ) : data.rankings.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-zinc-500 font-medium">
                      No Data Available — Published tournament match results will rank here automatically.
                    </td>
                  </tr>
                ) : (
                  data.rankings.map((r) => (
                    <tr key={`${r.tournament_type}-${r.student_id}`} className="hover:bg-zinc-50">
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex w-8 h-8 rounded-full items-center justify-center font-black text-xs ${
                            r.current_rank === 1
                              ? "bg-amber-400 text-zinc-950"
                              : r.current_rank === 2
                              ? "bg-zinc-300 text-zinc-950"
                              : r.current_rank === 3
                              ? "bg-amber-700 text-white"
                              : "bg-zinc-100 text-zinc-700"
                          }`}
                        >
                          #{r.current_rank}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          <StudentAvatar name={r.name} photoUrl={r.photo_url} size="sm" />
                          <div>
                            <p className="font-bold text-zinc-950">{r.name}</p>
                            <p className="font-mono text-[11px] font-bold text-red-600">
                              {r.student_code}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-zinc-600">
                        <p className="font-semibold text-zinc-800">{r.belt_rank}</p>
                        <p>
                          {r.age_group} • {r.gender}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-center font-semibold">
                        {r.tournaments_played}
                      </td>
                      <td className="py-3 px-4 text-center font-black text-amber-600">
                        {r.championships_won}
                      </td>
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        <span className="font-bold text-emerald-700">{r.matches_won}W</span>
                        <span className="mx-1 text-zinc-400">/</span>
                        <span className="font-bold text-red-600">{r.matches_lost}L</span>
                      </td>
                      <td className="py-3 px-4 text-right font-semibold text-zinc-700">
                        {r.win_rate}%
                      </td>
                      <td className="py-3 px-4 text-right font-black text-base text-zinc-950">
                        {r.ranking_points}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SECTION 2: MATCH HISTORY & RESULT CORRECTION */}
      {section === "matches" && (
        <div className="rounded-2xl bg-white border border-zinc-200 shadow-xs overflow-hidden">
          <div className="px-5 py-4 border-b border-zinc-200 bg-zinc-50">
            <h3 className="text-base font-extrabold text-zinc-950">
              Completed Tournament Matches &amp; Result Correction
            </h3>
            <p className="text-xs text-zinc-500">
              Review confirmed bouts or submit an audited result correction
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-zinc-950 text-white text-xs uppercase">
                <tr>
                  <th className="py-3 px-4">Tournament &amp; Round</th>
                  <th className="py-3 px-4">AKA (Red)</th>
                  <th className="py-3 px-4 text-center">Score</th>
                  <th className="py-3 px-4">AO (Blue)</th>
                  <th className="py-3 px-4">Winner</th>
                  <th className="py-3 px-4 text-right">Correct</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {data.match_history.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-zinc-500">
                      No completed tournament matches yet.
                    </td>
                  </tr>
                ) : (
                  data.match_history.map((m) => (
                    <tr key={m.id} className="hover:bg-zinc-50">
                      <td className="py-3 px-4">
                        <p className="font-bold text-zinc-950 text-xs">{m.tournament_name}</p>
                        <p className="text-[11px] text-zinc-500">
                          {m.tournament_type} • {m.round_name} ({m.bracket_slot})
                        </p>
                      </td>
                      <td className="py-3 px-4 font-semibold text-red-600 text-xs">
                        {m.red_name}
                      </td>
                      <td className="py-3 px-4 text-center font-black">
                        {m.red_score} : {m.blue_score}
                      </td>
                      <td className="py-3 px-4 font-semibold text-blue-600 text-xs">
                        {m.blue_name}
                      </td>
                      <td className="py-3 px-4">
                        <span className="font-bold text-xs text-zinc-950">
                          {m.winner_name}
                        </span>
                        <p className="text-[11px] text-zinc-500">{m.win_reason}</p>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => openCorrectModal(m)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-amber-100 hover:bg-amber-200 text-amber-900 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Correct
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SECTION 3: PUBLISH / UNPUBLISH CONTROL */}
      {section === "publish" && (
        <div className="rounded-2xl bg-white border border-zinc-200 shadow-xs overflow-hidden">
          <div className="px-5 py-4 border-b border-zinc-200 bg-zinc-50">
            <h3 className="text-base font-extrabold text-zinc-950">
              Homepage Publish &amp; Visibility Control
            </h3>
            <p className="text-xs text-zinc-500">
              Publish or unpublish tournament results from the public homepage leaderboard and rankings
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-zinc-950 text-white text-xs uppercase">
                <tr>
                  <th className="py-3 px-4">Tournament</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Champion</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Homepage Visibility</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {data.tournaments.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-zinc-500">
                      No tournaments created yet.
                    </td>
                  </tr>
                ) : (
                  data.tournaments.map((t) => (
                    <tr key={t.id} className="hover:bg-zinc-50">
                      <td className="py-3 px-4 font-bold text-zinc-950">{t.name}</td>
                      <td className="py-3 px-4 text-xs font-bold">{t.tournament_type}</td>
                      <td className="py-3 px-4 text-xs text-zinc-600">
                        {formatDateNice(t.scheduled_date)}
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold">
                        {t.champion_name || "—"}
                      </td>
                      <td className="py-3 px-4 text-xs">{t.status}</td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleTogglePublish(t)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                            t.is_published
                              ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-200"
                              : "bg-zinc-200 text-zinc-700 hover:bg-zinc-300"
                          }`}
                        >
                          {t.is_published ? (
                            <>
                              <Eye className="w-3.5 h-3.5" /> Published (Click to Unpublish)
                            </>
                          ) : (
                            <>
                              <EyeOff className="w-3.5 h-3.5" /> Unpublished (Click to Publish)
                            </>
                          )}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SECTION 4: RESULT CORRECTION AUDIT LOG */}
      {section === "audit" && (
        <div className="rounded-2xl bg-white border border-zinc-200 shadow-xs overflow-hidden">
          <div className="px-5 py-4 border-b border-zinc-200 bg-zinc-50 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-600" />
            <div>
              <h3 className="text-base font-extrabold text-zinc-950">
                Result Correction Audit History
              </h3>
              <p className="text-xs text-zinc-500">
                Immutable log of every Admin match correction, previous snapshot, and reason
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-zinc-950 text-white text-xs uppercase">
                <tr>
                  <th className="py-3 px-4">Tournament &amp; Slot</th>
                  <th className="py-3 px-4">Previous Result</th>
                  <th className="py-3 px-4">Corrected Result</th>
                  <th className="py-3 px-4">Reason</th>
                  <th className="py-3 px-4">Corrected By</th>
                  <th className="py-3 px-4">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {data.audit_logs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-zinc-500">
                      No result corrections recorded.
                    </td>
                  </tr>
                ) : (
                  data.audit_logs.map((a) => (
                    <tr key={a.id} className="hover:bg-zinc-50 text-xs">
                      <td className="py-3 px-4 font-bold text-zinc-950">
                        {a.tournament_name} ({a.bracket_slot})
                      </td>
                      <td className="py-3 px-4 text-zinc-600">{a.previous_summary}</td>
                      <td className="py-3 px-4 font-bold text-emerald-700">
                        {a.winner_name} ({a.winner_corner}) • {a.red_score}-{a.blue_score}
                      </td>
                      <td className="py-3 px-4 font-semibold text-amber-800">
                        {a.correction_reason}
                      </td>
                      <td className="py-3 px-4 text-zinc-600">{a.confirmed_by_name}</td>
                      <td className="py-3 px-4 text-zinc-500">{a.created_at}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Result Correction Modal */}
      <Modal
        open={Boolean(correctTarget)}
        onClose={() => setCorrectTarget(null)}
        title="Correct Match Result (Audited)"
        subtitle={
          correctTarget
            ? `${correctTarget.tournament_name} • ${correctTarget.round_name} (${correctTarget.bracket_slot})`
            : ""
        }
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSubmitCorrection} className="space-y-4">
          <div>
            <label className="block text-xs font-bold uppercase text-zinc-600 mb-1">
              Corrected Winner
            </label>
            <select
              value={corrForm.winner_corner}
              onChange={(e) =>
                setCorrForm({ ...corrForm, winner_corner: e.target.value })
              }
              className="w-full px-3 py-2 rounded-xl border border-zinc-300 text-sm bg-white"
            >
              <option value="Red">AKA (Red) — {correctTarget?.red_name}</option>
              <option value="Blue">AO (Blue) — {correctTarget?.blue_name}</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold uppercase text-zinc-600 mb-1">
                Red Score
              </label>
              <input
                type="number"
                min={0}
                value={corrForm.red_score}
                onChange={(e) => setCorrForm({ ...corrForm, red_score: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-zinc-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-zinc-600 mb-1">
                Blue Score
              </label>
              <input
                type="number"
                min={0}
                value={corrForm.blue_score}
                onChange={(e) => setCorrForm({ ...corrForm, blue_score: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-zinc-300 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-bold uppercase text-zinc-600 mb-1">
              Win Reason
            </label>
            <input
              type="text"
              required
              value={corrForm.win_reason}
              onChange={(e) => setCorrForm({ ...corrForm, win_reason: e.target.value })}
              className="w-full px-3 py-2 rounded-xl border border-zinc-300 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-bold uppercase text-zinc-600 mb-1">
              Audit Correction Reason *
            </label>
            <textarea
              rows={2}
              required
              minLength={3}
              value={corrForm.correction_reason}
              onChange={(e) =>
                setCorrForm({ ...corrForm, correction_reason: e.target.value })
              }
              placeholder="Explain why this result is being corrected (recorded in audit log)..."
              className="w-full px-3 py-2 rounded-xl border border-zinc-300 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCorrectTarget(null)}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-zinc-100 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingCorr}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-red-600 text-white cursor-pointer"
            >
              {savingCorr ? "Saving..." : "Save Correction"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
