const API_BASE = "/api";

const TOKEN_KEY = "karate_auth_token";
let onUnauthorizedHandler = null;

export function setUnauthorizedHandler(fn) {
  onUnauthorizedHandler = fn;
}

export function getAuthToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function setAuthToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

async function request(path, options = {}) {
  const token = getAuthToken();
  const headers = {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  if (res.status === 401 && !options.skipAuthRedirect) {
    setAuthToken("");
    onUnauthorizedHandler?.();
  }

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.detail) {
        message = typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail);
      }
    } catch {
      // ignore non-json error body
    }
    throw new Error(message);
  }

  return res.json();
}

function buildQuery(params = {}) {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== "") {
      qs.set(k, String(v));
    }
  });
  const str = qs.toString();
  return str ? `?${str}` : "";
}

export const api = {
  // Public Homepage & Auth
  getPublicHome: () => request("/public/home", { skipAuthRedirect: true }),
  getPublicLeaderboard: () => request("/public/leaderboard", { skipAuthRedirect: true }),
  getPublicConfig: () => request("/public/config", { skipAuthRedirect: true }),
  getPublicLiveTournaments: () => request("/public/live-tournaments", { skipAuthRedirect: true }),
  getAuthStatus: () => request("/auth/status", { skipAuthRedirect: true }),
  masterSetup: (data) =>
    request("/auth/master-setup", {
      method: "POST",
      body: JSON.stringify(data),
      skipAuthRedirect: true,
    }),
  masterLogin: (data) =>
    request("/auth/master-login", {
      method: "POST",
      body: JSON.stringify(data),
      skipAuthRedirect: true,
    }),
  adminLogin: (data) =>
    request("/auth/admin-login", {
      method: "POST",
      body: JSON.stringify(data),
      skipAuthRedirect: true,
    }),
  masterForgotPassword: (data) =>
    request("/auth/master-forgot-password", {
      method: "POST",
      body: JSON.stringify(data),
      skipAuthRedirect: true,
    }),
  adminForgotPassword: (data) =>
    request("/auth/admin-forgot-password", {
      method: "POST",
      body: JSON.stringify(data),
      skipAuthRedirect: true,
    }),
  getMe: () => request("/auth/me"),
  updateMasterProfile: (data) =>
    request("/auth/master-profile", { method: "PUT", body: JSON.stringify(data) }),

  // Master-only Admin Accounts
  getAdminAccounts: () => request("/admin-accounts"),
  createAdminAccount: (data) =>
    request("/admin-accounts", { method: "POST", body: JSON.stringify(data) }),
  updateAdminAccount: (id, data) =>
    request(`/admin-accounts/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  deleteAdminAccount: (id) => request(`/admin-accounts/${id}`, { method: "DELETE" }),

  getDashboard: () => request("/dashboard"),
  getSettings: () => request("/settings"),
  updateSettings: (data) =>
    request("/settings", { method: "PUT", body: JSON.stringify(data) }),

  // Batches
  getBatches: () => request("/batches"),
  createBatch: (data) =>
    request("/batches", { method: "POST", body: JSON.stringify(data) }),
  updateBatch: (id, data) =>
    request(`/batches/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  deleteBatch: (id) => request(`/batches/${id}`, { method: "DELETE" }),

  // Students
  getNextStudentCode: () => request("/students/next-code"),
  getStudents: (params) => request(`/students${buildQuery(params)}`),
  getStudentDetail: (id) => request(`/students/${id}`),
  createStudent: (data) =>
    request("/students", { method: "POST", body: JSON.stringify(data) }),
  updateStudent: (id, data) =>
    request(`/students/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  deleteStudent: (id) => request(`/students/${id}`, { method: "DELETE" }),

  // Attendance
  getDailyAttendance: (params) =>
    request(`/attendance/daily${buildQuery(params)}`),
  markAttendance: (data) =>
    request("/attendance/mark", { method: "POST", body: JSON.stringify(data) }),
  getMonthlyAttendance: (params) =>
    request(`/attendance/monthly${buildQuery(params)}`),

  // Fees
  getMonthlyFeesStatus: (params) =>
    request(`/fees/monthly-status${buildQuery(params)}`),
  setStudentFee: (data) =>
    request("/fees/student-fee", { method: "PUT", body: JSON.stringify(data) }),
  getPayments: (params) => request(`/fees/payments${buildQuery(params)}`),
  recordPayment: (data) =>
    request("/fees/payments", { method: "POST", body: JSON.stringify(data) }),
  deletePayment: (id) => request(`/fees/payments/${id}`, { method: "DELETE" }),
  getReceipt: (id) => request(`/fees/receipt/${id}`),

  // Timetable
  getTimetable: (params) => request(`/timetable${buildQuery(params)}`),
  createTimetable: (data) =>
    request("/timetable", { method: "POST", body: JSON.stringify(data) }),
  updateTimetable: (id, data) =>
    request(`/timetable/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  deleteTimetable: (id) => request(`/timetable/${id}`, { method: "DELETE" }),

  // Rules
  getRules: () => request("/rules"),
  createRule: (data) =>
    request("/rules", { method: "POST", body: JSON.stringify(data) }),
  updateRule: (id, data) =>
    request(`/rules/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  deleteRule: (id) => request(`/rules/${id}`, { method: "DELETE" }),

  // Reports
  getReport: (type, params) => request(`/reports/${type}${buildQuery(params)}`),
  downloadReportExcel: async (type, params, filename) => {
    const token = getAuthToken();
    const res = await fetch(`${API_BASE}/reports/${type}/excel${buildQuery(params)}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      throw new Error(`Export failed (${res.status})`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename || `${type}.xlsx`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  },

  // Scorecard (Kata & Kumite)
  getScorecardConfig: () => request("/scorecard/config"),
  updateScorecardConfig: (data) =>
    request("/scorecard/config", { method: "PUT", body: JSON.stringify(data) }),

  getKataScores: (params) => request(`/scorecard/kata${buildQuery(params)}`),
  createKataScore: (data) =>
    request("/scorecard/kata", { method: "POST", body: JSON.stringify(data) }),
  updateKataScore: (id, data) =>
    request(`/scorecard/kata/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  deleteKataScore: (id) =>
    request(`/scorecard/kata/${id}`, { method: "DELETE" }),

  getKumiteMatches: (params) => request(`/scorecard/kumite${buildQuery(params)}`),
  createKumiteMatch: (data) =>
    request("/scorecard/kumite", { method: "POST", body: JSON.stringify(data) }),
  updateKumiteMatch: (id, data) =>
    request(`/scorecard/kumite/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  deleteKumiteMatch: (id) =>
    request(`/scorecard/kumite/${id}`, { method: "DELETE" }),

  getScorecardReports: (params) =>
    request(`/scorecard/reports${buildQuery(params)}`),

  // Student Photo Upload
  uploadStudentPhoto: (data) =>
    request("/uploads/student-photo", { method: "POST", body: JSON.stringify(data) }),

  // Kumite Tournaments & Knockout Brackets
  getTournamentSettings: () => request("/tournaments/settings"),
  updateTournamentSettings: (data) =>
    request("/tournaments/settings", { method: "PUT", body: JSON.stringify(data) }),
  getTournaments: (params) => request(`/tournaments${buildQuery(params)}`),
  getTournamentDetail: (id) => request(`/tournaments/${id}`),
  createTournament: (data) =>
    request("/tournaments", { method: "POST", body: JSON.stringify(data) }),
  updateTournament: (id, data) =>
    request(`/tournaments/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  publishTournament: (id, is_published) =>
    request(`/tournaments/${id}/publish`, {
      method: "PUT",
      body: JSON.stringify({ is_published }),
    }),
  enableTournament: (id, is_enabled) =>
    request(`/tournaments/${id}/enable`, {
      method: "PUT",
      body: JSON.stringify({ is_enabled }),
    }),
  startTournament: (id) =>
    request(`/tournaments/${id}/start`, { method: "POST" }),
  deleteTournament: (id) => request(`/tournaments/${id}`, { method: "DELETE" }),

  createTournamentCategory: (id, data) =>
    request(`/tournaments/${id}/categories`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  autoCategorizeTournament: (id, group_by = "age_gender_belt") =>
    request(`/tournaments/${id}/auto-categorize${buildQuery({ group_by })}`, {
      method: "POST",
    }),
  deleteTournamentCategory: (catId) =>
    request(`/tournaments/categories/${catId}`, { method: "DELETE" }),

  registerTournamentParticipants: (id, data) =>
    request(`/tournaments/${id}/participants`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  removeTournamentParticipant: (id, participantId) =>
    request(`/tournaments/${id}/participants/${participantId}`, {
      method: "DELETE",
    }),

  generateTournamentBracket: (id, data) =>
    request(`/tournaments/${id}/generate-bracket`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateTournamentPairings: (id, data) =>
    request(`/tournaments/${id}/pairings`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  saveTournamentMatchScore: (matchId, data) =>
    request(`/tournaments/matches/${matchId}/score`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  startTournamentMatch: (matchId, data = {}) =>
    request(`/tournaments/matches/${matchId}/start`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  pauseTournamentMatch: (matchId) =>
    request(`/tournaments/matches/${matchId}/pause`, { method: "POST" }),
  resumeTournamentMatch: (matchId) =>
    request(`/tournaments/matches/${matchId}/resume`, { method: "POST" }),
  finishTournamentMatchTimer: (matchId) =>
    request(`/tournaments/matches/${matchId}/finish`, { method: "POST" }),
  confirmTournamentMatch: (matchId, data) =>
    request(`/tournaments/matches/${matchId}/confirm`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  correctTournamentMatch: (matchId, data) =>
    request(`/tournaments/matches/${matchId}/correct`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  getAdminLeaderboard: (params) =>
    request(`/leaderboard/admin${buildQuery(params)}`),

  // Live Tournament Camera Broadcasts
  getBroadcasts: () => request("/broadcasts"),
  startLiveBroadcast: (data) =>
    request("/broadcasts/start", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  getBroadcastPublisherToken: (broadcastId) =>
    request(`/broadcasts/${broadcastId}/publisher-token`),
  pauseLiveBroadcast: (broadcastId) =>
    request(`/broadcasts/${broadcastId}/pause`, { method: "POST" }),
  resumeLiveBroadcast: (broadcastId) =>
    request(`/broadcasts/${broadcastId}/resume`, { method: "POST" }),
  stopLiveBroadcast: (broadcastId) =>
    request(`/broadcasts/${broadcastId}/stop`, { method: "POST" }),
  getPublicBroadcastViewerConfig: (broadcastId) =>
    request(`/public/broadcasts/${broadcastId}/viewer-config`, {
      skipAuthRedirect: true,
    }),
  pingBroadcastViewer: (broadcastId, viewerId) =>
    request(`/public/broadcasts/${broadcastId}/viewer-ping`, {
      method: "POST",
      body: JSON.stringify({ viewer_id: viewerId }),
      skipAuthRedirect: true,
    }),
  leaveBroadcastViewer: (broadcastId, viewerId) =>
    request(`/public/broadcasts/${broadcastId}/viewer-leave`, {
      method: "POST",
      body: JSON.stringify({ viewer_id: viewerId }),
      skipAuthRedirect: true,
    }),

  // Master-Only SQLite Database Backup & Restore
  getDatabaseStatus: () => request("/database/status"),
  createDatabaseBackup: () =>
    request("/database/backups", { method: "POST" }),
  deleteDatabaseBackup: (filename) =>
    request(`/database/backups/${encodeURIComponent(filename)}`, {
      method: "DELETE",
    }),
  restoreDatabase: (data) =>
    request("/database/restore", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  downloadDatabaseBackup: async (filename = "") => {
    const token = getAuthToken();
    const res = await fetch(
      `${API_BASE}/database/download${buildQuery(filename ? { filename } : {})}`,
      {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }
    );
    if (!res.ok) {
      throw new Error(`Download failed (${res.status})`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename || `karate_academy_backup.db`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  },
};
