import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Plus,
  Swords,
  Trophy,
  Users,
  GitBranch,
  Shuffle,
  SlidersHorizontal,
  Trash2,
  Edit2,
  Eye,
  EyeOff,
  Power,
  CheckCircle2,
  Play,
  Pause,
  Radio,
  Layers,
  History,
  UserPlus,
  ArrowRight,
  Search,
  Calendar,
  Clock,
  PauseCircle,
} from "lucide-react";
import { api } from "../api";
import Modal from "../components/Modal";
import ConfirmDialog from "../components/ConfirmDialog";
import StudentAvatar from "../components/StudentAvatar";
import MatchScheduleCard from "../components/MatchScheduleCard";
import TournamentMatchScoreboard from "./tournaments/TournamentMatchScoreboard";
import { BELT_RANKS, formatDateNice, formatTime12h, getTodayISO } from "../utils/format";

const emptyTournamentForm = {
  name: "",
  tournament_type: "Monthly",
  scheduled_date: getTodayISO(),
  pairing_mode: "random",
  is_enabled: true,
  is_published: true,
  match_duration_seconds: 120,
  winning_gap: 8,
  max_penalties: 4,
  use_senshu: true,
  notes: "",
};

export default function TournamentsView({ notify }) {
  const [tSettings, setTSettings] = useState({
    weekly_tournament_enabled: true,
    monthly_tournament_enabled: true,
  });
  const [tournaments, setTournaments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [typeFilter, setTypeFilter] = useState("All");
  const [search, setSearch] = useState("");

  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [subTab, setSubTab] = useState("schedule"); // participants | schedule | bracket | history

  // Create / Edit modal
  const [formOpen, setFormOpen] = useState(false);
  const [editingTournament, setEditingTournament] = useState(null);
  const [form, setForm] = useState(emptyTournamentForm);
  const [savingForm, setSavingForm] = useState(false);

  // Eligible students for participation
  const [allStudents, setAllStudents] = useState([]);
  const [selectedStudentIds, setSelectedStudentIds] = useState([]);
  const [stuSearch, setStuSearch] = useState("");
  const [stuGender, setStuGender] = useState("All");
  const [stuBelt, setStuBelt] = useState("All Belts");
  const [minAge, setMinAge] = useState("");
  const [maxAge, setMaxAge] = useState("");
  const [targetCategoryId, setTargetCategoryId] = useState("");

  // Category modal
  const [catOpen, setCatOpen] = useState(false);
  const [catForm, setCatForm] = useState({
    name: "",
    age_group: "All Ages",
    min_age: 0,
    max_age: 100,
    gender: "All",
    belt_group: "All Belts",
  });

  // Manual Pairing Modal
  const [pairingOpen, setPairingOpen] = useState(false);
  const [pairingDraft, setPairingDraft] = useState([]);

  // Scoreboard & Schedule Editor Modals
  const [activeMatch, setActiveMatch] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [schedModalOpen, setSchedModalOpen] = useState(false);
  const [schedMatch, setSchedMatch] = useState(null);
  const [schedForm, setSchedForm] = useState({
    match_number: 1,
    scheduled_time: "09:00",
    weight_category: "Open Weight",
    age_category: "Open Age",
    status: "Scheduled",
  });
  const [savingSched, setSavingSched] = useState(false);

  const loadTournaments = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getTournaments({
        tournament_type: typeFilter === "All" ? undefined : typeFilter,
        search,
      });
      setTSettings(
        res.settings || {
          weekly_tournament_enabled: true,
          monthly_tournament_enabled: true,
        }
      );
      setTournaments(res.tournaments || []);
      if (!selectedId && res.tournaments?.length > 0) {
        setSelectedId(res.tournaments[0].id);
      }
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setLoading(false);
    }
  }, [typeFilter, search, selectedId, notify]);

  const loadDetail = useCallback(
    async (tid, silent = false) => {
      if (!tid) {
        setDetail(null);
        return;
      }
      if (!silent) setLoadingDetail(true);
      try {
        const d = await api.getTournamentDetail(tid);
        setDetail(d);
      } catch (err) {
        notify(err.message, "error");
      } finally {
        if (!silent) setLoadingDetail(false);
      }
    },
    [notify]
  );

  const loadEligibleStudents = useCallback(async () => {
    try {
      const list = await api.getStudents({ status: "Active" });
      setAllStudents(list);
    } catch (err) {
      notify(err.message, "error");
    }
  }, [notify]);

  useEffect(() => {
    loadTournaments();
  }, [loadTournaments]);

  useEffect(() => {
    loadEligibleStudents();
  }, [loadEligibleStudents]);

  useEffect(() => {
    if (selectedId) loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  const handleToggleGlobalType = async (key) => {
    const next = { ...tSettings, [key]: !tSettings[key] };
    try {
      const updated = await api.updateTournamentSettings(next);
      setTSettings(updated);
      notify(
        `${key.startsWith("weekly") ? "Weekly" : "Monthly"} Kumite Tournament ${
          updated[key] ? "enabled" : "disabled"
        }`
      );
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const openCreateModal = () => {
    setEditingTournament(null);
    const defaultType = tSettings.weekly_tournament_enabled
      ? "Weekly"
      : tSettings.monthly_tournament_enabled
      ? "Monthly"
      : "Weekly";
    setForm({
      ...emptyTournamentForm,
      tournament_type: defaultType,
      scheduled_date: getTodayISO(),
    });
    setFormOpen(true);
  };

  const openEditModal = (t) => {
    setEditingTournament(t);
    setForm({
      name: t.name,
      tournament_type: t.tournament_type,
      scheduled_date: t.scheduled_date,
      pairing_mode: t.pairing_mode,
      is_enabled: Boolean(t.is_enabled),
      is_published: Boolean(t.is_published),
      match_duration_seconds: t.match_duration_seconds,
      winning_gap: t.winning_gap,
      max_penalties: t.max_penalties,
      use_senshu: Boolean(t.use_senshu),
      notes: t.notes || "",
    });
    setFormOpen(true);
  };

  const handleSaveTournament = async (e) => {
    e.preventDefault();
    setSavingForm(true);
    try {
      const payload = {
        ...form,
        match_duration_seconds: Number(form.match_duration_seconds),
        winning_gap: Number(form.winning_gap),
        max_penalties: Number(form.max_penalties),
      };
      if (editingTournament) {
        await api.updateTournament(editingTournament.id, payload);
        notify("Tournament updated");
        await loadDetail(editingTournament.id);
      } else {
        const res = await api.createTournament(payload);
        notify(`${payload.tournament_type} tournament created`);
        setSelectedId(res.tournament.id);
        setSubTab("participants");
      }
      setFormOpen(false);
      await loadTournaments();
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setSavingForm(false);
    }
  };

  const handleDeleteTournament = async () => {
    if (!deleteTarget) return;
    try {
      await api.deleteTournament(deleteTarget.id);
      notify(`Deleted "${deleteTarget.name}"`);
      if (selectedId === deleteTarget.id) {
        setSelectedId(null);
        setDetail(null);
      }
      setDeleteTarget(null);
      await loadTournaments();
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handleTogglePublish = async (t) => {
    try {
      await api.publishTournament(t.id, !t.is_published);
      notify(
        !t.is_published
          ? "Tournament published to Homepage"
          : "Tournament unpublished from Homepage"
      );
      await loadTournaments();
      if (selectedId === t.id) await loadDetail(t.id);
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handleToggleTournamentEnable = async (t) => {
    try {
      await api.enableTournament(t.id, !t.is_enabled);
      notify(`Tournament ${!t.is_enabled ? "enabled" : "disabled"}`);
      await loadTournaments();
      if (selectedId === t.id) await loadDetail(t.id);
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handleStartTournament = async (t) => {
    try {
      const updated = await api.startTournament(t.id);
      setDetail(updated);
      setSubTab("schedule");
      await loadTournaments();
      const firstLive = (updated.matches || []).find(
        (m) => m.id === updated.started_match_id || (!m.is_bye && (m.status === "Live" || m.status === "Paused"))
      );
      if (firstLive) {
        setActiveMatch(firstLive);
        notify(`${t.name} is LIVE — Match Schedule & Scoreboard updated!`);
      } else {
        notify(`${t.name} started! Match Schedule displayed.`);
      }
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const openScheduleEditor = (m) => {
    setSchedMatch(m);
    setSchedForm({
      match_number: Number(m.match_number || 1),
      scheduled_time: m.scheduled_time || "09:00",
      weight_category: m.weight_category || "Open Weight",
      age_category: m.age_category || "Open Age",
      status: m.status === "Paused" ? "Paused" : m.status || "Scheduled",
    });
    setSchedModalOpen(true);
  };

  const handleSaveScheduleEdit = async (e) => {
    e.preventDefault();
    if (!schedMatch) return;
    setSavingSched(true);
    try {
      await api.updateTournamentMatchSchedule(schedMatch.id, {
        match_number: Number(schedForm.match_number) || 1,
        scheduled_time: schedForm.scheduled_time,
        weight_category: schedForm.weight_category,
        age_category: schedForm.age_category,
        status: schedMatch.status === "Completed" ? undefined : schedForm.status,
      });
      notify("Match schedule saved & synced to homepage");
      setSchedModalOpen(false);
      await Promise.all([loadDetail(activeTournament.id, true), loadTournaments()]);
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setSavingSched(false);
    }
  };

  const handleTogglePostpone = async (m) => {
    try {
      const nextStatus = m.status === "Postponed" ? "Scheduled" : "Postponed";
      await api.updateTournamentMatchSchedule(m.id, { status: nextStatus });
      notify(
        nextStatus === "Postponed"
          ? `Match #${m.match_number || m.id} marked Postponed`
          : `Match #${m.match_number || m.id} restored to Upcoming`
      );
      await Promise.all([loadDetail(activeTournament.id, true), loadTournaments()]);
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handleStartBracketMatch = async (m, startTimer = false) => {
    try {
      await api.startTournamentMatch(m.id, { start_timer: startTimer });
      const fresh = await api.getTournamentDetail(activeTournament.id);
      setDetail(fresh);
      const syncedMatch = (fresh.matches || []).find((x) => x.id === m.id) || { ...m, status: "Live" };
      setActiveMatch(syncedMatch);
      await loadTournaments();
      notify(`Match ${m.bracket_slot} is now LIVE on Homepage!`);
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handlePauseBracketMatch = async (m) => {
    try {
      await api.pauseTournamentMatch(m.id);
      await Promise.all([loadDetail(activeTournament.id, true), loadTournaments()]);
      notify(`Match ${m.bracket_slot} paused (still visible on Homepage as PAUSED)`);
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const registeredSet = useMemo(() => {
    return new Set((detail?.participants || []).map((p) => p.student_id));
  }, [detail]);

  const filteredEligible = useMemo(() => {
    return allStudents.filter((s) => {
      if (stuGender !== "All" && s.gender !== stuGender) return false;
      if (stuBelt !== "All Belts" && s.belt_rank !== stuBelt) return false;
      if (minAge !== "" && Number(s.age) < Number(minAge)) return false;
      if (maxAge !== "" && Number(s.age) > Number(maxAge)) return false;
      if (stuSearch.trim()) {
        const q = stuSearch.trim().toLowerCase();
        if (
          !s.name.toLowerCase().includes(q) &&
          !s.student_code.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [allStudents, stuGender, stuBelt, minAge, maxAge, stuSearch]);

  const handleRegisterSelected = async () => {
    if (!detail) return;
    try {
      const res = await api.registerTournamentParticipants(detail.tournament.id, {
        select_all_eligible: false,
        student_ids: selectedStudentIds,
        category_id: targetCategoryId ? Number(targetCategoryId) : null,
      });
      notify(
        `Registered ${res.added} student(s)` +
          (res.skipped_duplicates?.length
            ? ` (${res.skipped_duplicates.length} duplicate skipped)`
            : "")
      );
      setSelectedStudentIds([]);
      await loadDetail(detail.tournament.id);
      await loadTournaments();
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handleRegisterAllEligible = async () => {
    if (!detail) return;
    try {
      const res = await api.registerTournamentParticipants(detail.tournament.id, {
        select_all_eligible: true,
        category_id: targetCategoryId ? Number(targetCategoryId) : null,
        min_age: minAge !== "" ? Number(minAge) : null,
        max_age: maxAge !== "" ? Number(maxAge) : null,
        gender: stuGender,
        belt_rank: stuBelt,
      });
      notify(
        `Registered ${res.added} eligible student(s)` +
          (res.skipped_duplicates?.length
            ? ` (${res.skipped_duplicates.length} already registered)`
            : "")
      );
      setSelectedStudentIds([]);
      await loadDetail(detail.tournament.id);
      await loadTournaments();
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handleAutoCategorize = async (groupBy) => {
    if (!detail) return;
    try {
      const res = await api.autoCategorizeTournament(detail.tournament.id, groupBy);
      notify(`Created ${res.categories_created} divisions across ${res.participants_grouped} participants`);
      await loadDetail(detail.tournament.id);
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handleCreateCategory = async (e) => {
    e.preventDefault();
    if (!detail) return;
    try {
      await api.createTournamentCategory(detail.tournament.id, {
        ...catForm,
        min_age: Number(catForm.min_age),
        max_age: Number(catForm.max_age),
      });
      notify("Tournament category added");
      setCatOpen(false);
      setCatForm({
        name: "",
        age_group: "All Ages",
        min_age: 0,
        max_age: 100,
        gender: "All",
        belt_group: "All Belts",
      });
      await loadDetail(detail.tournament.id);
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handleGenerateBracket = async (mode, categoryId = null) => {
    if (!detail) return;
    try {
      const res = await api.generateTournamentBracket(detail.tournament.id, {
        pairing_mode: mode,
        category_id: categoryId,
      });
      notify(`Knockout bracket generated (${res.matches_generated} match slots)`);
      setSubTab("bracket");
      await loadDetail(detail.tournament.id);
      await loadTournaments();
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const openManualPairingModal = () => {
    if (!detail) return;
    const r1 = (detail.matches || []).filter((m) => m.round_number === 1);
    if (r1.length === 0) {
      notify("Generate a bracket first, then arrange Round 1 pairings", "error");
      return;
    }
    setPairingDraft(
      r1.map((m) => ({
        match_id: m.id,
        bracket_slot: m.bracket_slot,
        red_student_id: m.red_student_id || "",
        blue_student_id: m.blue_student_id || "",
      }))
    );
    setPairingOpen(true);
  };

  const handleSaveManualPairings = async (e) => {
    e.preventDefault();
    if (!detail) return;
    try {
      await api.updateTournamentPairings(detail.tournament.id, {
        pairings: pairingDraft.map((p) => ({
          match_id: p.match_id,
          red_student_id: p.red_student_id ? Number(p.red_student_id) : null,
          blue_student_id: p.blue_student_id ? Number(p.blue_student_id) : null,
        })),
      });
      notify("Manual Round 1 pairings saved");
      setPairingOpen(false);
      await loadDetail(detail.tournament.id);
    } catch (err) {
      notify(err.message, "error");
    }
  };

  // Group bracket matches by Category (or Open Division) -> Rounds
  const bracketGroups = useMemo(() => {
    if (!detail) return [];
    const matches = detail.matches || [];
    const rounds = detail.rounds || [];
    const cats = detail.categories || [];
    const catMap = Object.fromEntries(cats.map((c) => [c.id, c]));

    const keys = [];
    const grouped = {};
    rounds.forEach((r) => {
      const k = r.category_id ?? "open";
      if (!grouped[k]) {
        grouped[k] = {
          key: k,
          category: r.category_id ? catMap[r.category_id] : null,
          rounds: [],
        };
        keys.push(k);
      }
      grouped[k].rounds.push({
        ...r,
        matches: matches.filter((m) => m.round_id === r.id),
      });
    });
    return keys.map((k) => grouped[k]);
  }, [detail]);

  const activeTournament = detail?.tournament;

  return (
    <div className="space-y-6 animate-fade-slide">
      {/* Header + Independent Weekly / Monthly Type Switches */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-extrabold text-zinc-950 tracking-tight">
            Kumite Tournament Management
          </h2>
          <p className="text-xs text-zinc-500">
            Weekly &amp; Monthly single-elimination knockout tournaments, live match scoring, and bracket progression
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => handleToggleGlobalType("weekly_tournament_enabled")}
            className={`inline-flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold border cursor-pointer transition-colors ${
              tSettings.weekly_tournament_enabled
                ? "bg-emerald-50 border-emerald-300 text-emerald-800"
                : "bg-zinc-100 border-zinc-300 text-zinc-600"
            }`}
          >
            <Power className="w-3.5 h-3.5" />
            Weekly: {tSettings.weekly_tournament_enabled ? "Enabled" : "Disabled"}
          </button>

          <button
            type="button"
            onClick={() => handleToggleGlobalType("monthly_tournament_enabled")}
            className={`inline-flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold border cursor-pointer transition-colors ${
              tSettings.monthly_tournament_enabled
                ? "bg-emerald-50 border-emerald-300 text-emerald-800"
                : "bg-zinc-100 border-zinc-300 text-zinc-600"
            }`}
          >
            <Power className="w-3.5 h-3.5" />
            Monthly: {tSettings.monthly_tournament_enabled ? "Enabled" : "Disabled"}
          </button>

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs sm:text-sm font-bold shadow-sm cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            New Tournament
          </button>
        </div>
      </div>

      {/* Filters & Tournament Selector Strip */}
      <div className="rounded-2xl bg-white border border-zinc-200 p-4 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-xl bg-zinc-100 p-1">
            {["All", "Weekly", "Monthly"].map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTypeFilter(t)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  typeFilter === t
                    ? "bg-zinc-950 text-white"
                    : "text-zinc-600 hover:text-zinc-950"
                }`}
              >
                {t === "All" ? "All Types" : `${t} Kumite`}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search tournament or champion..."
              className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-zinc-300 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-red-600"
            />
          </div>
        </div>

        {loading ? (
          <p className="text-sm text-zinc-400 py-4 text-center">Loading tournaments...</p>
        ) : tournaments.length === 0 ? (
          <div className="py-8 text-center text-zinc-500 text-sm font-medium border border-dashed border-zinc-300 rounded-xl">
            No Tournaments Scheduled — Click &ldquo;New Tournament&rdquo; to create a Weekly or Monthly Kumite event.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {tournaments.map((t) => {
              const active = selectedId === t.id;
              return (
                <div
                  key={t.id}
                  onClick={() => setSelectedId(t.id)}
                  className={`rounded-xl p-4 border-2 transition-all cursor-pointer ${
                    active
                      ? "border-red-600 bg-red-50/40 shadow-sm"
                      : "border-zinc-200 hover:border-zinc-400 bg-white"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-[10px] font-black uppercase ${
                          t.tournament_type === "Weekly"
                            ? "bg-blue-100 text-blue-800"
                            : "bg-purple-100 text-purple-800"
                        }`}
                      >
                        {t.tournament_type} Kumite
                      </span>
                      <h3 className="font-extrabold text-zinc-950 text-sm mt-1">
                        {t.name}
                      </h3>
                      <p className="text-xs text-zinc-500">
                        {formatDateNice(t.scheduled_date)} • {t.participant_count} fighters
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        t.status === "Completed"
                          ? "bg-emerald-100 text-emerald-800"
                          : t.status === "Active"
                          ? "bg-amber-100 text-amber-800"
                          : "bg-zinc-200 text-zinc-700"
                      }`}
                    >
                      {t.status}
                    </span>
                  </div>

                  {t.champion_name && (
                    <div className="mt-2.5 px-2.5 py-1.5 rounded-lg bg-zinc-950 text-white flex items-center gap-2 text-xs">
                      <Trophy className="w-3.5 h-3.5 text-yellow-400 shrink-0" />
                      <span className="font-bold truncate">Champion: {t.champion_name}</span>
                    </div>
                  )}

                  <div
                    className="mt-3 pt-2.5 border-t border-zinc-100 flex items-center justify-between gap-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="text-[11px] font-semibold text-zinc-500">
                      {t.completed_matches}/{t.total_matches} bouts •{" "}
                      {t.is_enabled ? (t.is_published ? "Live/Public" : "Hidden") : "Disabled"}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleToggleTournamentEnable(t)}
                        title={t.is_enabled ? "Disable Tournament" : "Enable Tournament"}
                        className="p-1.5 rounded-lg text-zinc-600 hover:bg-zinc-200 cursor-pointer"
                      >
                        <Power
                          className={`w-3.5 h-3.5 ${
                            t.is_enabled ? "text-emerald-600" : "text-red-500"
                          }`}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTogglePublish(t)}
                        title={t.is_published ? "Unpublish from Homepage" : "Publish to Homepage"}
                        className="p-1.5 rounded-lg text-zinc-600 hover:bg-zinc-200 cursor-pointer"
                      >
                        {t.is_published ? (
                          <Eye className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <EyeOff className="w-3.5 h-3.5 text-zinc-400" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(t)}
                        title="Edit Tournament"
                        className="p-1.5 rounded-lg text-zinc-600 hover:bg-zinc-200 cursor-pointer"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(t)}
                        title="Delete Tournament"
                        className="p-1.5 rounded-lg text-zinc-600 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Selected Tournament Workspace */}
      {selectedId && (
        <div className="rounded-2xl bg-white border border-zinc-200 shadow-xs overflow-hidden">
          {loadingDetail || !detail ? (
            <div className="p-10 text-center text-zinc-400 text-sm">
              Loading tournament workspace...
            </div>
          ) : (
            <>
              {/* Workspace Top Banner */}
              <div className="px-6 py-4 bg-zinc-950 text-white flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded bg-red-600 text-[10px] font-black uppercase">
                      {activeTournament.tournament_type} Kumite
                    </span>
                    <span className="text-xs text-zinc-400">
                      {formatDateNice(activeTournament.scheduled_date)} •{" "}
                      {activeTournament.match_duration_seconds}s clock • Gap{" "}
                      {activeTournament.winning_gap}
                    </span>
                  </div>
                  <h3 className="text-lg font-extrabold mt-1">{activeTournament.name}</h3>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {activeTournament.status !== "Completed" &&
                    activeTournament.is_enabled &&
                    detail.matches.some((m) => !m.is_bye) && (
                      <button
                        type="button"
                        onClick={() => handleStartTournament(activeTournament)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold uppercase tracking-wide shadow-sm cursor-pointer"
                      >
                        <Radio className="w-3.5 h-3.5" />
                        {activeTournament.status === "Active"
                          ? "Open Live Bout"
                          : "Start Tournament"}
                      </button>
                    )}

                  <div className="inline-flex flex-wrap rounded-xl bg-zinc-900 p-1">
                    {[
                      { id: "participants", label: "Participants & Categories", icon: Users },
                      { id: "schedule", label: "Match Schedule", icon: Calendar },
                      { id: "bracket", label: "Knockout Bracket", icon: GitBranch },
                      { id: "history", label: "Match Results & Log", icon: History },
                    ].map((tabItem) => {
                      const Icon = tabItem.icon;
                      return (
                        <button
                          key={tabItem.id}
                          type="button"
                          onClick={() => setSubTab(tabItem.id)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                            subTab === tabItem.id
                              ? "bg-red-600 text-white"
                              : "text-zinc-300 hover:text-white"
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          {tabItem.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Champion Celebration Banner */}
              {activeTournament.champion_name && (
                <div className="px-6 py-4 bg-gradient-to-r from-amber-500/15 via-yellow-500/10 to-red-500/15 border-b border-amber-300/40 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-xl bg-amber-500 text-zinc-950 flex items-center justify-center shadow-sm">
                      <Trophy className="w-6 h-6" />
                    </div>
                    <div>
                      <p className="text-[11px] font-black uppercase tracking-widest text-amber-700">
                        Tournament Champion Crowned
                      </p>
                      <h4 className="text-base font-black text-zinc-950">
                        {activeTournament.champion_name} ({activeTournament.champion_code})
                      </h4>
                    </div>
                  </div>
                  <StudentAvatar
                    name={activeTournament.champion_name}
                    photoUrl={activeTournament.champion_photo}
                    size="lg"
                  />
                </div>
              )}

              {/* TAB 1: PARTICIPANTS & CATEGORIES */}
              {subTab === "participants" && (
                <div className="p-6 space-y-6">
                  {/* Categories Bar */}
                  <div className="p-4 rounded-2xl bg-zinc-50 border border-zinc-200 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Layers className="w-4 h-4 text-red-600" />
                        <h4 className="text-sm font-extrabold text-zinc-950">
                          Tournament Categories (Age / Gender / Belt)
                        </h4>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleAutoCategorize("age_gender_belt")}
                          className="px-3 py-1.5 rounded-lg text-xs font-bold bg-zinc-950 text-white hover:bg-zinc-800 cursor-pointer"
                        >
                          Auto-Group: Age + Gender + Belt
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAutoCategorize("age_gender")}
                          className="px-3 py-1.5 rounded-lg text-xs font-bold bg-white border border-zinc-300 text-zinc-800 hover:bg-zinc-100 cursor-pointer"
                        >
                          Age + Gender
                        </button>
                        <button
                          type="button"
                          onClick={() => setCatOpen(true)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold bg-red-600 text-white hover:bg-red-700 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add Division
                        </button>
                      </div>
                    </div>

                    {detail.categories.length === 0 ? (
                      <p className="text-xs text-zinc-500">
                        Open Division (no separate categories yet — all registered students compete in a single bracket, or click Auto-Group above after adding students).
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {detail.categories.map((c) => (
                          <div
                            key={c.id}
                            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white border border-zinc-300 text-xs font-bold"
                          >
                            <span>{c.name}</span>
                            {c.champion_name && (
                              <span className="text-amber-600">🏆 {c.champion_name}</span>
                            )}
                            <button
                              type="button"
                              onClick={async () => {
                                await api.deleteTournamentCategory(c.id);
                                await loadDetail(activeTournament.id);
                              }}
                              className="text-zinc-400 hover:text-red-600 cursor-pointer"
                            >
                              ×
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Select Eligible Registered Students */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <div className="rounded-2xl border border-zinc-200 p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="text-sm font-extrabold text-zinc-950 flex items-center gap-2">
                          <UserPlus className="w-4 h-4 text-red-600" />
                          Register Eligible Students
                        </h4>
                        <span className="text-xs text-zinc-500">
                          {filteredEligible.length} active students
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <input
                          type="text"
                          value={stuSearch}
                          onChange={(e) => setStuSearch(e.target.value)}
                          placeholder="Name / ID..."
                          className="col-span-2 px-2.5 py-1.5 rounded-lg border border-zinc-300 text-xs"
                        />
                        <select
                          value={stuGender}
                          onChange={(e) => setStuGender(e.target.value)}
                          className="px-2 py-1.5 rounded-lg border border-zinc-300 text-xs bg-white"
                        >
                          <option value="All">All Genders</option>
                          <option value="Male">Male</option>
                          <option value="Female">Female</option>
                        </select>
                        <select
                          value={stuBelt}
                          onChange={(e) => setStuBelt(e.target.value)}
                          className="px-2 py-1.5 rounded-lg border border-zinc-300 text-xs bg-white"
                        >
                          <option value="All Belts">All Belts</option>
                          {BELT_RANKS.map((b) => (
                            <option key={b} value={b}>
                              {b}
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min={3}
                          max={99}
                          value={minAge}
                          onChange={(e) => setMinAge(e.target.value)}
                          placeholder="Min Age"
                          className="px-2.5 py-1.5 rounded-lg border border-zinc-300 text-xs"
                        />
                        <input
                          type="number"
                          min={3}
                          max={99}
                          value={maxAge}
                          onChange={(e) => setMaxAge(e.target.value)}
                          placeholder="Max Age"
                          className="px-2.5 py-1.5 rounded-lg border border-zinc-300 text-xs"
                        />
                        {detail.categories.length > 0 && (
                          <select
                            value={targetCategoryId}
                            onChange={(e) => setTargetCategoryId(e.target.value)}
                            className="col-span-2 px-2 py-1.5 rounded-lg border border-zinc-300 text-xs bg-white"
                          >
                            <option value="">Open / Assign Later</option>
                            {detail.categories.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>

                      <div className="max-h-72 overflow-y-auto divide-y divide-zinc-100 border border-zinc-200 rounded-xl">
                        {filteredEligible.length === 0 ? (
                          <p className="p-6 text-center text-xs text-zinc-500">
                            No Data Available — Register active students in Student Directory first.
                          </p>
                        ) : (
                          filteredEligible.map((s) => {
                            const already = registeredSet.has(s.id);
                            const checked = selectedStudentIds.includes(s.id);
                            return (
                              <label
                                key={s.id}
                                className={`flex items-center justify-between gap-2 px-3 py-2 text-xs ${
                                  already
                                    ? "bg-zinc-50 opacity-60 cursor-not-allowed"
                                    : "hover:bg-zinc-50 cursor-pointer"
                                }`}
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <input
                                    type="checkbox"
                                    disabled={already}
                                    checked={checked}
                                    onChange={(e) => {
                                      setSelectedStudentIds((prev) =>
                                        e.target.checked
                                          ? [...prev, s.id]
                                          : prev.filter((id) => id !== s.id)
                                      );
                                    }}
                                    className="accent-red-600"
                                  />
                                  <StudentAvatar name={s.name} photoUrl={s.photo_url} size="xs" />
                                  <div className="min-w-0">
                                    <p className="font-bold text-zinc-950 truncate">{s.name}</p>
                                    <p className="text-[11px] text-zinc-500">
                                      {s.student_code} • {s.age}y • {s.gender} • {s.belt_rank}
                                    </p>
                                  </div>
                                </div>
                                {already && (
                                  <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[10px] font-bold shrink-0">
                                    Registered
                                  </span>
                                )}
                              </label>
                            );
                          })
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={handleRegisterAllEligible}
                          disabled={filteredEligible.length === 0}
                          className="flex-1 px-3 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                        >
                          Select &amp; Register All Eligible
                        </button>
                        <button
                          type="button"
                          onClick={handleRegisterSelected}
                          disabled={selectedStudentIds.length === 0}
                          className="flex-1 px-3 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                        >
                          Register Selected ({selectedStudentIds.length})
                        </button>
                      </div>
                    </div>

                    {/* Registered Participants List */}
                    <div className="rounded-2xl border border-zinc-200 p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="text-sm font-extrabold text-zinc-950">
                          Registered Participants ({detail.participants.length})
                        </h4>
                        {detail.participants.length >= 2 && (
                          <button
                            type="button"
                            onClick={() => handleGenerateBracket(activeTournament.pairing_mode)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer"
                          >
                            <GitBranch className="w-3.5 h-3.5" />
                            Generate Bracket
                          </button>
                        )}
                      </div>

                      <div className="max-h-96 overflow-y-auto divide-y divide-zinc-100 border border-zinc-200 rounded-xl">
                        {detail.participants.length === 0 ? (
                          <p className="p-6 text-center text-xs text-zinc-500">
                            No participants registered yet.
                          </p>
                        ) : (
                          detail.participants.map((p, idx) => (
                            <div
                              key={p.id}
                              className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span className="font-mono font-bold text-zinc-400 w-5">
                                  #{idx + 1}
                                </span>
                                <StudentAvatar name={p.name} photoUrl={p.photo_url} size="sm" />
                                <div className="min-w-0">
                                  <p className="font-bold text-zinc-950 truncate">{p.name}</p>
                                  <p className="text-[11px] text-zinc-500">
                                    {p.student_code} • {p.category_name} • {p.belt_rank}
                                  </p>
                                </div>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    p.status === "Champion"
                                      ? "bg-amber-100 text-amber-800"
                                      : p.status === "Eliminated"
                                      ? "bg-red-100 text-red-700"
                                      : "bg-emerald-100 text-emerald-800"
                                  }`}
                                >
                                  {p.status}
                                </span>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      await api.removeTournamentParticipant(
                                        activeTournament.id,
                                        p.id
                                      );
                                      await loadDetail(activeTournament.id);
                                      await loadTournaments();
                                    } catch (err) {
                                      notify(err.message, "error");
                                    }
                                  }}
                                  className="p-1 text-zinc-400 hover:text-red-600 cursor-pointer"
                                  title="Remove participant"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB: MATCH SCHEDULE */}
              {subTab === "schedule" && (() => {
                const nonByeMatches = (detail.matches || []).filter((m) => !m.is_bye);
                const liveScheduled = nonByeMatches.filter(
                  (m) => m.status === "Live" || m.status === "Paused"
                );
                const upcomingScheduled = nonByeMatches.filter(
                  (m) => m.status === "Scheduled" || m.status === "Postponed"
                );
                const completedScheduled = nonByeMatches.filter(
                  (m) => m.status === "Completed"
                );
                const nextUpId = detail.next_up_match?.id || null;

                const renderAdminActions = (m) => {
                  const canStart =
                    Boolean(m.red_student_id && m.blue_student_id) &&
                    m.status !== "Completed";
                  return (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {m.status === "Live" ? (
                          <>
                            <button
                              type="button"
                              onClick={() => setActiveMatch(m)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold cursor-pointer"
                            >
                              <Radio className="w-3 h-3 animate-pulse" />
                              Live Scoreboard
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePauseBracketMatch(m)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-zinc-950 text-[11px] font-bold cursor-pointer"
                            >
                              <Pause className="w-3 h-3" />
                              Pause
                            </button>
                          </>
                        ) : m.status === "Paused" ? (
                          <button
                            type="button"
                            onClick={() => handleStartBracketMatch(m, true)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                          >
                            <Play className="w-3 h-3" />
                            Resume Live
                          </button>
                        ) : canStart ? (
                          <button
                            type="button"
                            onClick={() => handleStartBracketMatch(m, false)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-950 hover:bg-red-600 text-white text-[11px] font-bold cursor-pointer"
                          >
                            <Play className="w-3 h-3" />
                            Start Match
                          </button>
                        ) : null}

                        {m.status !== "Completed" && (
                          <button
                            type="button"
                            onClick={() => handleTogglePostpone(m)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-orange-100 hover:bg-orange-200 text-orange-800 text-[11px] font-bold cursor-pointer"
                          >
                            <PauseCircle className="w-3 h-3" />
                            {m.status === "Postponed" ? "Restore Upcoming" : "Postpone"}
                          </button>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => openScheduleEditor(m)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-zinc-800 text-[11px] font-bold cursor-pointer"
                      >
                        <Edit2 className="w-3 h-3" />
                        Edit Schedule
                      </button>
                    </div>
                  );
                };

                return (
                  <div className="p-6 space-y-6">
                    {nonByeMatches.length === 0 ? (
                      <div className="py-12 text-center space-y-3 border border-dashed border-zinc-300 rounded-2xl">
                        <Calendar className="w-8 h-8 text-zinc-400 mx-auto" />
                        <p className="text-sm font-bold text-zinc-700">
                          No Matches Scheduled Yet
                        </p>
                        <p className="text-xs text-zinc-500">
                          Generate the knockout bracket first, then click Start Tournament to activate and broadcast the schedule.
                        </p>
                      </div>
                    ) : (
                      <>
                        {/* 1. Currently Live Match (Always at Top) */}
                        <div className="space-y-3">
                          <h4 className="text-xs font-black uppercase tracking-widest text-red-600 flex items-center gap-1.5">
                            <Radio className="w-4 h-4 animate-pulse" />
                            Currently Live Match ({liveScheduled.length})
                          </h4>
                          {liveScheduled.length === 0 ? (
                            <div className="rounded-xl border border-dashed border-zinc-300 bg-zinc-50 p-4 text-xs text-zinc-500 text-center">
                              No match is live right now. Click <strong>Start Tournament</strong> or <strong>Start Match</strong> on an upcoming bout below.
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                              {liveScheduled.map((m, idx) => (
                                <MatchScheduleCard
                                  key={m.id}
                                  match={m}
                                  index={idx}
                                  adminActions={renderAdminActions(m)}
                                />
                              ))}
                            </div>
                          )}
                        </div>

                        {/* 2. Upcoming & Postponed Matches */}
                        <div className="space-y-3">
                          <h4 className="text-xs font-black uppercase tracking-widest text-blue-700 flex items-center gap-1.5">
                            <Clock className="w-4 h-4" />
                            Upcoming &amp; Scheduled Matches ({upcomingScheduled.length})
                          </h4>
                          {upcomingScheduled.length === 0 ? (
                            <p className="text-xs text-zinc-500">
                              All scheduled bouts have been completed or are currently live.
                            </p>
                          ) : (
                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                              {upcomingScheduled.map((m, idx) => (
                                <MatchScheduleCard
                                  key={m.id}
                                  match={m}
                                  index={idx}
                                  isNextUp={m.id === nextUpId}
                                  adminActions={renderAdminActions(m)}
                                />
                              ))}
                            </div>
                          )}
                        </div>

                        {/* 3. Completed Matches */}
                        {completedScheduled.length > 0 && (
                          <div className="space-y-3">
                            <h4 className="text-xs font-black uppercase tracking-widest text-emerald-700 flex items-center gap-1.5">
                              <CheckCircle2 className="w-4 h-4" />
                              Completed Matches ({completedScheduled.length})
                            </h4>
                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                              {completedScheduled.map((m, idx) => (
                                <MatchScheduleCard
                                  key={m.id}
                                  match={m}
                                  index={idx}
                                  adminActions={renderAdminActions(m)}
                                />
                              ))}
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })()}

              {/* TAB 2: KNOCKOUT BRACKET */}
              {subTab === "bracket" && (
                <div className="p-6 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-zinc-200">
                    <div>
                      <h4 className="text-sm font-extrabold text-zinc-950">
                        Single-Elimination Knockout Bracket
                      </h4>
                      <p className="text-xs text-zinc-500">
                        Winners advance automatically • Losers are eliminated • Odd counts receive automatic Byes
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleGenerateBracket("random")}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold cursor-pointer"
                      >
                        <Shuffle className="w-3.5 h-3.5 text-red-500" />
                        Randomize &amp; Generate
                      </button>
                      <button
                        type="button"
                        onClick={() => handleGenerateBracket("manual")}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-zinc-300 hover:bg-zinc-100 text-zinc-800 text-xs font-bold cursor-pointer"
                      >
                        <GitBranch className="w-3.5 h-3.5 text-red-600" />
                        Seeded Bracket
                      </button>
                      {detail.matches.length > 0 && (
                        <button
                          type="button"
                          onClick={openManualPairingModal}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                          Manual Pairings
                        </button>
                      )}
                    </div>
                  </div>

                  {bracketGroups.length === 0 ? (
                    <div className="py-12 text-center space-y-3 border border-dashed border-zinc-300 rounded-2xl">
                      <GitBranch className="w-8 h-8 text-zinc-400 mx-auto" />
                      <p className="text-sm font-bold text-zinc-700">
                        No Knockout Bracket Generated Yet
                      </p>
                      <p className="text-xs text-zinc-500">
                        Register at least 2 students in &ldquo;Participants &amp; Categories&rdquo;, then click Randomize &amp; Generate or Seeded Bracket.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-8">
                      {bracketGroups.map((grp) => (
                        <div key={grp.key} className="space-y-3">
                          {grp.category && (
                            <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-zinc-100">
                              <span className="text-xs font-black uppercase tracking-wider text-zinc-900">
                                Division: {grp.category.name}
                              </span>
                              {grp.category.champion_name && (
                                <span className="text-xs font-bold text-amber-700">
                                  🏆 Champion: {grp.category.champion_name}
                                </span>
                              )}
                            </div>
                          )}

                          <div className="overflow-x-auto pb-3">
                            <div className="flex items-stretch gap-5 min-w-max">
                              {grp.rounds.map((rnd) => (
                                <div key={rnd.id} className="w-72 flex flex-col gap-3">
                                  <div className="px-3 py-2 rounded-xl bg-zinc-950 text-white flex items-center justify-between">
                                    <span className="text-xs font-extrabold uppercase tracking-wider">
                                      {rnd.round_name}
                                    </span>
                                    <span className="text-[10px] font-bold text-zinc-400">
                                      {rnd.status}
                                    </span>
                                  </div>

                                  <div className="flex-1 flex flex-col justify-around gap-3">
                                    {rnd.matches.map((m) => {
                                      const readyToScore =
                                        m.red_student_id &&
                                        m.blue_student_id &&
                                        !m.is_bye &&
                                        m.status !== "Completed";
                                      return (
                                        <div
                                          key={m.id}
                                          className={`rounded-xl border-2 overflow-hidden bg-white shadow-xs ${
                                            m.status === "Completed"
                                              ? "border-emerald-500/60"
                                              : m.status === "Live"
                                              ? "border-red-600"
                                              : "border-zinc-200"
                                          }`}
                                        >
                                          <div className="px-3 py-1 bg-zinc-100 flex items-center justify-between text-[10px] font-bold text-zinc-600">
                                            <span>{m.bracket_slot}</span>
                                            <span>
                                              {m.is_bye
                                                ? "BYE (AUTO ADVANCE)"
                                                : m.status.toUpperCase()}
                                            </span>
                                          </div>

                                          {/* Red Corner Row */}
                                          <div
                                            className={`px-3 py-2 flex items-center justify-between gap-2 border-b border-zinc-100 ${
                                              m.winner_corner === "Red"
                                                ? "bg-red-50"
                                                : m.winner_corner === "Blue"
                                                ? "opacity-55"
                                                : ""
                                            }`}
                                          >
                                            <div className="flex items-center gap-2 min-w-0">
                                              <span className="w-2 h-6 rounded-full bg-red-600 shrink-0" />
                                              {m.red_student_id ? (
                                                <>
                                                  <StudentAvatar
                                                    name={m.red_name}
                                                    photoUrl={m.red_photo}
                                                    size="xs"
                                                  />
                                                  <span className="text-xs font-bold text-zinc-950 truncate">
                                                    {m.red_name}
                                                  </span>
                                                </>
                                              ) : (
                                                <span className="text-xs italic text-zinc-400">
                                                  TBD
                                                </span>
                                              )}
                                            </div>
                                            <span className="font-black text-sm text-zinc-950">
                                              {m.is_bye ? "—" : m.red_score}
                                            </span>
                                          </div>

                                          {/* Blue Corner Row */}
                                          <div
                                            className={`px-3 py-2 flex items-center justify-between gap-2 ${
                                              m.winner_corner === "Blue"
                                                ? "bg-sky-50"
                                                : m.winner_corner === "Red"
                                                ? "opacity-55"
                                                : ""
                                            }`}
                                          >
                                            <div className="flex items-center gap-2 min-w-0">
                                              <span className="w-2 h-6 rounded-full bg-sky-500 shrink-0" />
                                              {m.is_bye ? (
                                                <span className="text-xs font-bold text-zinc-400">
                                                  BYE
                                                </span>
                                              ) : m.blue_student_id ? (
                                                <>
                                                  <StudentAvatar
                                                    name={m.blue_name}
                                                    photoUrl={m.blue_photo}
                                                    size="xs"
                                                  />
                                                  <span className="text-xs font-bold text-zinc-950 truncate">
                                                    {m.blue_name}
                                                  </span>
                                                </>
                                              ) : (
                                                <span className="text-xs italic text-zinc-400">
                                                  TBD
                                                </span>
                                              )}
                                            </div>
                                            <span className="font-black text-sm text-zinc-950">
                                              {m.is_bye ? "—" : m.blue_score}
                                            </span>
                                          </div>

                                          {/* Footer Action */}
                                          {readyToScore ? (
                                            <div className="flex items-stretch border-t border-zinc-200">
                                              {m.status === "Live" ? (
                                                <>
                                                  <button
                                                    type="button"
                                                    onClick={() => setActiveMatch(m)}
                                                    className="flex-1 py-1.5 px-2 bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                                                  >
                                                    <Radio className="w-3 h-3 animate-pulse" />
                                                    Live Scoreboard
                                                  </button>
                                                  <button
                                                    type="button"
                                                    onClick={() => handlePauseBracketMatch(m)}
                                                    className="px-2.5 py-1.5 bg-amber-500 hover:bg-amber-600 text-zinc-950 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                                                    title="Pause match"
                                                  >
                                                    <Pause className="w-3 h-3" />
                                                    Pause
                                                  </button>
                                                </>
                                              ) : m.status === "Paused" ? (
                                                <>
                                                  <button
                                                    type="button"
                                                    onClick={() => handleStartBracketMatch(m, true)}
                                                    className="flex-1 py-1.5 px-2 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                                                  >
                                                    <Play className="w-3 h-3" />
                                                    Resume
                                                  </button>
                                                  <button
                                                    type="button"
                                                    onClick={() => setActiveMatch(m)}
                                                    className="px-2.5 py-1.5 bg-zinc-900 hover:bg-zinc-800 text-white text-[11px] font-bold cursor-pointer"
                                                  >
                                                    Score
                                                  </button>
                                                </>
                                              ) : (
                                                <>
                                                  <button
                                                    type="button"
                                                    onClick={() => handleStartBracketMatch(m, false)}
                                                    className="flex-1 py-1.5 px-2 bg-zinc-950 hover:bg-red-600 text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors"
                                                  >
                                                    <Play className="w-3 h-3" />
                                                    Start Match
                                                  </button>
                                                  <button
                                                    type="button"
                                                    onClick={() => setActiveMatch(m)}
                                                    className="px-2.5 py-1.5 bg-zinc-100 hover:bg-zinc-200 text-zinc-800 text-[11px] font-bold cursor-pointer"
                                                    title="Open Scoreboard without broadcasting live yet"
                                                  >
                                                    Console
                                                  </button>
                                                </>
                                              )}
                                            </div>
                                          ) : m.status === "Completed" ? (
                                            <div className="px-3 py-1 bg-emerald-50 text-[10px] font-bold text-emerald-800 flex items-center justify-between">
                                              <span className="truncate">
                                                Winner: {m.winner_name}
                                              </span>
                                              <span>{m.win_reason}</span>
                                            </div>
                                          ) : !m.is_bye ? (
                                            <div className="px-3 py-1 bg-zinc-50 text-[10px] font-semibold text-zinc-500 text-center">
                                              Waiting for feeder match winner...
                                            </div>
                                          ) : null}
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: MATCH RESULTS & AUDIT LOG */}
              {subTab === "history" && (
                <div className="p-6">
                  {detail.results_log.length === 0 ? (
                    <p className="py-10 text-center text-sm text-zinc-500">
                      No confirmed match results yet in this tournament.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm text-left">
                        <thead className="bg-zinc-950 text-white text-xs uppercase">
                          <tr>
                            <th className="py-2.5 px-3">Match</th>
                            <th className="py-2.5 px-3">Winner</th>
                            <th className="py-2.5 px-3 text-center">Score</th>
                            <th className="py-2.5 px-3">Reason</th>
                            <th className="py-2.5 px-3">Type</th>
                            <th className="py-2.5 px-3">Recorded By</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100">
                          {detail.results_log.map((r) => (
                            <tr key={r.id}>
                              <td className="py-2.5 px-3 font-semibold text-xs">
                                {r.round_name} ({r.bracket_slot})
                              </td>
                              <td className="py-2.5 px-3 font-bold text-zinc-950">
                                {r.winner_name} ({r.winner_corner})
                              </td>
                              <td className="py-2.5 px-3 text-center font-black">
                                {r.red_score} : {r.blue_score}
                              </td>
                              <td className="py-2.5 px-3 text-xs text-zinc-600">
                                {r.win_reason}
                                {r.correction_reason && (
                                  <p className="text-[11px] text-amber-700 font-semibold">
                                    Correction: {r.correction_reason}
                                  </p>
                                )}
                              </td>
                              <td className="py-2.5 px-3">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    r.is_correction
                                      ? "bg-amber-100 text-amber-800"
                                      : "bg-emerald-100 text-emerald-800"
                                  }`}
                                >
                                  {r.is_correction ? "Correction Audit" : "Confirmed"}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-xs text-zinc-500">
                                {r.confirmed_by_name}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Create / Edit Tournament Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingTournament ? "Edit Kumite Tournament" : "Create Kumite Tournament"}
        subtitle="Configure Weekly or Monthly Kumite knockout competition rules"
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleSaveTournament} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-bold uppercase text-zinc-600 mb-1">
                Tournament Name *
              </label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. Friday Dojo Weekly Kumite"
                className="w-full px-3 py-2 rounded-xl border border-zinc-300 text-sm focus:outline-none focus:ring-2 focus:ring-red-600"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-zinc-600 mb-1">
                Tournament Type *
              </label>
              <select
                value={form.tournament_type}
                onChange={(e) => setForm({ ...form, tournament_type: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-zinc-300 text-sm bg-white"
              >
                <option value="Weekly">Weekly Kumite Tournament</option>
                <option value="Monthly">Monthly Kumite Tournament</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-zinc-600 mb-1">
                Scheduled Date *
              </label>
              <input
                type="date"
                required
                value={form.scheduled_date}
                onChange={(e) => setForm({ ...form, scheduled_date: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-zinc-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-zinc-600 mb-1">
                Pairing Mode
              </label>
              <select
                value={form.pairing_mode}
                onChange={(e) => setForm({ ...form, pairing_mode: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-zinc-300 text-sm bg-white"
              >
                <option value="random">Randomize Match Pairings</option>
                <option value="manual">Manual Arrangement</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-zinc-600 mb-1">
                Match Timer (seconds)
              </label>
              <input
                type="number"
                min={15}
                max={1800}
                value={form.match_duration_seconds}
                onChange={(e) =>
                  setForm({ ...form, match_duration_seconds: e.target.value })
                }
                className="w-full px-3 py-2 rounded-xl border border-zinc-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-zinc-600 mb-1">
                Winning Gap (pts)
              </label>
              <input
                type="number"
                min={0}
                max={50}
                value={form.winning_gap}
                onChange={(e) => setForm({ ...form, winning_gap: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-zinc-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-zinc-600 mb-1">
                Max Penalties (DQ)
              </label>
              <input
                type="number"
                min={1}
                max={10}
                value={form.max_penalties}
                onChange={(e) => setForm({ ...form, max_penalties: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-zinc-300 text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-4 pt-1">
            <label className="inline-flex items-center gap-2 text-xs font-bold text-zinc-700 cursor-pointer">
              <input
                type="checkbox"
                checked={form.use_senshu}
                onChange={(e) => setForm({ ...form, use_senshu: e.target.checked })}
                className="accent-red-600"
              />
              Enable Senshu
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-bold text-zinc-700 cursor-pointer">
              <input
                type="checkbox"
                checked={form.is_enabled}
                onChange={(e) => setForm({ ...form, is_enabled: e.target.checked })}
                className="accent-red-600"
              />
              Tournament Enabled
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-bold text-zinc-700 cursor-pointer">
              <input
                type="checkbox"
                checked={form.is_published}
                onChange={(e) => setForm({ ...form, is_published: e.target.checked })}
                className="accent-red-600"
              />
              Publish Results on Homepage
            </label>
          </div>

          <div className="flex justify-end gap-3 pt-3 border-t border-zinc-100">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-4 py-2 rounded-xl text-sm font-semibold bg-zinc-100 hover:bg-zinc-200 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingForm}
              className="px-5 py-2 rounded-xl text-sm font-bold text-white bg-red-600 hover:bg-red-700 cursor-pointer"
            >
              {savingForm ? "Saving..." : editingTournament ? "Save Changes" : "Create Tournament"}
            </button>
          </div>
        </form>
      </Modal>

      {/* Add Category Modal */}
      <Modal
        open={catOpen}
        onClose={() => setCatOpen(false)}
        title="Add Tournament Division"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleCreateCategory} className="space-y-3">
          <input
            type="text"
            required
            value={catForm.name}
            onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
            placeholder="Division Name (e.g. Sub-Junior Boys Blue+)"
            className="w-full px-3 py-2 rounded-xl border border-zinc-300 text-sm"
          />
          <div className="grid grid-cols-2 gap-3">
            <select
              value={catForm.gender}
              onChange={(e) => setCatForm({ ...catForm, gender: e.target.value })}
              className="px-3 py-2 rounded-xl border border-zinc-300 text-sm bg-white"
            >
              <option value="All">All Genders</option>
              <option value="Male">Male</option>
              <option value="Female">Female</option>
            </select>
            <input
              type="text"
              value={catForm.belt_group}
              onChange={(e) => setCatForm({ ...catForm, belt_group: e.target.value })}
              placeholder="Belt Group"
              className="px-3 py-2 rounded-xl border border-zinc-300 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCatOpen(false)}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-zinc-100 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl text-xs font-bold bg-red-600 text-white cursor-pointer"
            >
              Add Division
            </button>
          </div>
        </form>
      </Modal>

      {/* Manual Round 1 Pairing Modal */}
      <Modal
        open={pairingOpen}
        onClose={() => setPairingOpen(false)}
        title="Manual Round 1 Match Pairings"
        subtitle="Assign Red (AKA) and Blue (AO) fighters or leave Blue blank for a Bye"
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSaveManualPairings} className="space-y-3">
          {pairingDraft.map((row, idx) => (
            <div
              key={row.match_id}
              className="grid grid-cols-1 sm:grid-cols-11 gap-2 items-center p-2.5 rounded-xl bg-zinc-50 border border-zinc-200"
            >
              <span className="sm:col-span-1 text-xs font-black text-zinc-500">
                {row.bracket_slot}
              </span>
              <select
                value={row.red_student_id}
                onChange={(e) => {
                  const next = [...pairingDraft];
                  next[idx] = { ...next[idx], red_student_id: e.target.value };
                  setPairingDraft(next);
                }}
                className="sm:col-span-4 px-2.5 py-1.5 rounded-lg border border-red-300 bg-white text-xs font-semibold"
              >
                <option value="">-- Select AKA (Red) --</option>
                {(detail?.participants || []).map((p) => (
                  <option key={p.student_id} value={p.student_id}>
                    {p.name} ({p.student_code})
                  </option>
                ))}
              </select>
              <span className="sm:col-span-2 text-center text-xs font-black text-zinc-400">
                VS
              </span>
              <select
                value={row.blue_student_id}
                onChange={(e) => {
                  const next = [...pairingDraft];
                  next[idx] = { ...next[idx], blue_student_id: e.target.value };
                  setPairingDraft(next);
                }}
                className="sm:col-span-4 px-2.5 py-1.5 rounded-lg border border-sky-300 bg-white text-xs font-semibold"
              >
                <option value="">BYE (Auto-Advance AKA)</option>
                {(detail?.participants || []).map((p) => (
                  <option key={p.student_id} value={p.student_id}>
                    {p.name} ({p.student_code})
                  </option>
                ))}
              </select>
            </div>
          ))}

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setPairingOpen(false)}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-zinc-100 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-xl text-xs font-bold bg-red-600 text-white cursor-pointer"
            >
              Save Manual Pairings
            </button>
          </div>
        </form>
      </Modal>

      {/* Live Tournament Match Kumite Scoreboard */}
      {activeMatch && (
        <TournamentMatchScoreboard
          match={activeMatch}
          tournament={activeTournament}
          serverTime={detail?.server_time}
          onClose={() => setActiveMatch(null)}
          onMatchUpdated={() => {
            if (activeTournament?.id) loadDetail(activeTournament.id, true);
          }}
          onConfirmed={async (res) => {
            const tidToRefresh = activeTournament.id;
            const [freshDetail] = await Promise.all([
              api.getTournamentDetail(tidToRefresh),
              loadTournaments(),
            ]);
            setDetail(freshDetail);
            if (!res?.champion_declared && res?.next_ready_match?.id) {
              const nxt = (freshDetail.matches || []).find(
                (m) => m.id === res.next_ready_match.id
              );
              if (nxt) {
                setActiveMatch(nxt);
                notify(
                  `Next bout loaded (${nxt.bracket_slot}: ${nxt.red_name} vs ${nxt.blue_name}). Click Start Match to go LIVE!`
                );
                return;
              }
            }
            setActiveMatch(null);
          }}
          notify={notify}
        />
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteTournament}
        title="Delete Tournament"
        message={
          deleteTarget
            ? `Permanently delete "${deleteTarget.name}" along with its bracket, matches, and history?`
            : ""
        }
      />

      {/* Match Schedule Editor Modal */}
      <Modal
        open={schedModalOpen}
        onClose={() => setSchedModalOpen(false)}
        title={`Edit Match Schedule${schedMatch ? ` — Match #${schedMatch.match_number || schedMatch.id}` : ""}`}
        subtitle="Update match number, match time, weight/age category, or postpone/activate the bout"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSaveScheduleEdit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold uppercase text-zinc-600 mb-1">
                Match Number
              </label>
              <input
                type="number"
                min={1}
                value={schedForm.match_number}
                onChange={(e) => setSchedForm({ ...schedForm, match_number: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-zinc-300 text-sm font-bold"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-zinc-600 mb-1">
                Match Time
              </label>
              <input
                type="time"
                value={schedForm.scheduled_time}
                onChange={(e) => setSchedForm({ ...schedForm, scheduled_time: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-zinc-300 text-sm font-bold"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold uppercase text-zinc-600 mb-1">
                Weight Category
              </label>
              <input
                type="text"
                value={schedForm.weight_category}
                onChange={(e) => setSchedForm({ ...schedForm, weight_category: e.target.value })}
                placeholder="e.g. -60 kg / Open Weight"
                className="w-full px-3 py-2 rounded-xl border border-zinc-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-zinc-600 mb-1">
                Age Category
              </label>
              <input
                type="text"
                value={schedForm.age_category}
                onChange={(e) => setSchedForm({ ...schedForm, age_category: e.target.value })}
                placeholder="e.g. 12-17 yrs / Senior"
                className="w-full px-3 py-2 rounded-xl border border-zinc-300 text-sm"
              />
            </div>
          </div>

          {schedMatch?.status !== "Completed" && (
            <div>
              <label className="block text-xs font-bold uppercase text-zinc-600 mb-1">
                Match Status
              </label>
              <select
                value={schedForm.status}
                onChange={(e) => setSchedForm({ ...schedForm, status: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-zinc-300 text-sm font-bold bg-white"
              >
                <option value="Scheduled">Upcoming</option>
                <option value="Live">Live</option>
                <option value="Paused">Paused</option>
                <option value="Postponed">Postponed</option>
              </select>
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setSchedModalOpen(false)}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-zinc-100 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingSched}
              className="px-5 py-2 rounded-xl text-xs font-bold bg-red-600 hover:bg-red-700 text-white cursor-pointer disabled:opacity-60"
            >
              {savingSched ? "Saving..." : "Save Schedule"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
