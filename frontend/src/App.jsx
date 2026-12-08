import React, { useCallback, useEffect, useState } from "react";
import {
  LayoutDashboard,
  Users,
  CalendarCheck,
  IndianRupee,
  Clock,
  ScrollText,
  FileBarChart2,
  Trophy,
  Swords,
  Medal,
  UserCog,
  Database,
  Menu,
  X,
  Maximize2,
  Settings,
  Shield,
  ShieldCheck,
  LogOut,
  Sun,
  Moon,
} from "lucide-react";
import {
  api,
  getAuthToken,
  setAuthToken,
  setUnauthorizedHandler,
} from "./api";
import ToastContainer from "./components/Toast";
import FullScreenRules from "./components/FullScreenRules";
import SettingsModal from "./components/SettingsModal";
import HomePage from "./views/HomePage";
import LoginPages from "./views/LoginPages";
import DashboardView from "./views/DashboardView";
import StudentsView from "./views/StudentsView";
import AttendanceView from "./views/AttendanceView";
import FeesView from "./views/FeesView";
import TimetableView from "./views/TimetableView";
import RulesView from "./views/RulesView";
import ScorecardView from "./views/ScorecardView";
import TournamentsView from "./views/TournamentsView";
import AdminLeaderboardView from "./views/AdminLeaderboardView";
import ReportsView from "./views/ReportsView";
import AdminAccountsView from "./views/AdminAccountsView";
import DatabaseView from "./views/DatabaseView";

const BASE_NAV_ITEMS = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "students", label: "Students", icon: Users },
  { id: "attendance", label: "Attendance", icon: CalendarCheck },
  { id: "fees", label: "Fees & Receipts", icon: IndianRupee },
  { id: "timetable", label: "Timetable", icon: Clock },
  { id: "rules", label: "Class Rules", icon: ScrollText },
  { id: "scorecard", label: "Scorecard", icon: Trophy },
  { id: "tournaments", label: "Tournaments", icon: Swords },
  { id: "leaderboard", label: "Leaderboard", icon: Medal },
  { id: "reports", label: "Reports", icon: FileBarChart2 },
];

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [masterConfigured, setMasterConfigured] = useState(true);
  const [publicPreviewMode] = useState(() => {
    const p = window.location.pathname.toLowerCase();
    const qs = new URLSearchParams(window.location.search);
    return qs.get("view") === "public" || p === "/live";
  });
  const [publicPage, setPublicPage] = useState(() => {
    const p = window.location.pathname.toLowerCase();
    if (p.includes("master-login")) return "master_login";
    if (p.includes("admin-login")) return "admin_login";
    return "home";
  });
  const [pendingSection, setPendingSection] = useState("");
  const [currentUser, setCurrentUser] = useState(null);

  const [activeView, setActiveView] = useState("dashboard");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [dashboardData, setDashboardData] = useState(null);
  const [loadingDash, setLoadingDash] = useState(true);
  const [batches, setBatches] = useState([]);
  const [settings, setSettings] = useState({});
  const [fullscreenRulesOpen, setFullscreenRulesOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toasts, setToasts] = useState([]);

  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem("karate_theme") === "dark" ? "dark" : "light";
    } catch {
      return "light";
    }
  });

  useEffect(() => {
    const isDark = theme === "dark";
    document.documentElement.classList.toggle("dark", isDark);
    try {
      localStorage.setItem("karate_theme", theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const notify = useCallback((message, type = "success") => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const handleLogout = useCallback(() => {
    setAuthToken("");
    setCurrentUser(null);
    setDashboardData(null);
    setBatches([]);
    setActiveView("dashboard");
    setPublicPage("home");
    window.history.replaceState(null, "", "/");
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setCurrentUser(null);
      setDashboardData(null);
      setBatches([]);
      setPublicPage("home");
    });
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const p = window.location.pathname.toLowerCase();
      if (p.includes("master-login")) setPublicPage("master_login");
      else if (p.includes("admin-login")) setPublicPage("admin_login");
      else setPublicPage("home");
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const bootstrapAuth = useCallback(async () => {
    try {
      const status = await api.getAuthStatus();
      setMasterConfigured(status.master_configured);
      setSettings((prev) => ({
        ...prev,
        academy_name: status.academy_name || "Karate Academy",
      }));

      const token = getAuthToken();
      if (token) {
        try {
          const me = await api.getMe();
          setCurrentUser(me.user);
          setSettings(me.academy || {});
          if (window.location.pathname.includes("-login")) {
            window.history.replaceState(null, "", "/");
          }
        } catch {
          setAuthToken("");
          setCurrentUser(null);
        }
      }
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setAuthReady(true);
    }
  }, [notify]);

  useEffect(() => {
    bootstrapAuth();
  }, [bootstrapAuth]);

  const refreshDashboard = useCallback(async () => {
    if (!currentUser) return;
    try {
      const dash = await api.getDashboard();
      setDashboardData(dash);
      if (dash.settings) setSettings(dash.settings);
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setLoadingDash(false);
    }
  }, [currentUser, notify]);

  const refreshBatches = useCallback(async () => {
    if (!currentUser) return;
    try {
      const list = await api.getBatches();
      setBatches(list);
    } catch (err) {
      notify(err.message, "error");
    }
  }, [currentUser, notify]);

  useEffect(() => {
    if (currentUser) {
      setLoadingDash(true);
      refreshDashboard();
      refreshBatches();
    }
  }, [currentUser, refreshDashboard, refreshBatches]);

  const handleAuthSuccess = (token, user) => {
    setAuthToken(token);
    setCurrentUser(user);
    setMasterConfigured(true);
    setActiveView("dashboard");
    window.history.replaceState(null, "", "/");
  };

  const handleSwitchLoginMode = (mode) => {
    const targetPage = mode === "admin" ? "admin_login" : "master_login";
    setPublicPage(targetPage);
    window.history.pushState(null, "", mode === "admin" ? "/admin-login" : "/master-login");
  };

  const handleBackHome = () => {
    setPublicPage("home");
    window.history.pushState(null, "", "/");
  };

  const handleNavigateHomeSection = (href) => {
    setPendingSection(href || "#home");
    setPublicPage("home");
    window.history.pushState(null, "", "/");
  };

  const handleNavigate = (viewId) => {
    // Prevent non-Master Admin from navigating to Master-only tabs
    if ((viewId === "admins" || viewId === "database") && currentUser?.role !== "master_admin") {
      notify("Access denied: Master Admin only", "error");
      return;
    }
    setActiveView(viewId);
    setMobileMenuOpen(false);
    if (viewId === "dashboard") {
      refreshDashboard();
    }
  };

  const isMaster = currentUser?.role === "master_admin";
  const currency = settings.currency_symbol || "₹";
  const academyName = settings.academy_name || "Karate Academy";

  const navItems = isMaster
    ? [
        ...BASE_NAV_ITEMS,
        { id: "admins", label: "Admin Accounts", icon: UserCog },
        { id: "database", label: "Database", icon: Database },
      ]
    : BASE_NAV_ITEMS;

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-zinc-50 dark:bg-zinc-950 text-zinc-500 text-sm font-semibold">
        Loading Karate Academy...
      </div>
    );
  }

  if (publicPreviewMode || !currentUser) {
    if (publicPreviewMode || publicPage === "home") {
      return (
        <>
          <HomePage
            pendingSection={pendingSection}
            onClearPendingSection={() => setPendingSection("")}
            onNavigateLogin={(mode) => {
              if (publicPreviewMode) {
                window.location.href = mode === "admin" ? "/admin-login" : "/master-login";
                return;
              }
              handleSwitchLoginMode(mode);
            }}
          />
          <ToastContainer toasts={toasts} onDismiss={dismissToast} />
        </>
      );
    }
    return (
      <>
        <LoginPages
          mode={publicPage === "admin_login" ? "admin" : "master"}
          onSwitchMode={handleSwitchLoginMode}
          onBackHome={handleBackHome}
          onNavigateSection={handleNavigateHomeSection}
          masterConfigured={masterConfigured}
          academyName={academyName}
          onAuthSuccess={handleAuthSuccess}
          notify={notify}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  return (
    <div className="min-h-screen flex bg-zinc-50 dark:bg-zinc-950 text-zinc-950 dark:text-zinc-100 transition-colors">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Black & Red Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-50 h-screen w-68 bg-zinc-950 text-white flex flex-col border-r border-zinc-800 transition-transform duration-200 shrink-0 ${
          mobileMenuOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        }`}
      >
        {/* Brand Header */}
        <div className="px-5 py-5 border-b border-zinc-800 flex items-center justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-red-600 flex items-center justify-center shrink-0 shadow-lg shadow-red-600/30">
              <Shield className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-black tracking-wide uppercase truncate">
                {academyName}
              </h1>
              <p className="text-[11px] text-red-400 font-bold uppercase tracking-wider truncate">
                {isMaster ? "Master Admin" : "Admin Portal"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1.5 text-zinc-400 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition-all cursor-pointer ${
                  active
                    ? "bg-red-600 text-white shadow-md shadow-red-600/20"
                    : "text-zinc-400 hover:text-white hover:bg-zinc-900"
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Bottom Quick Actions */}
        <div className="p-3 border-t border-zinc-800 space-y-2">
          {/* Theme Switcher */}
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-zinc-900 border border-zinc-800">
            <button
              type="button"
              onClick={() => setTheme("light")}
              className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                theme === "light"
                  ? "bg-white text-zinc-950 shadow-xs"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              <Sun className="w-3.5 h-3.5" />
              Light
            </button>
            <button
              type="button"
              onClick={() => setTheme("dark")}
              className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                theme === "dark"
                  ? "bg-red-600 text-white shadow-xs"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              <Moon className="w-3.5 h-3.5" />
              Dark
            </button>
          </div>
          <button
            type="button"
            onClick={() => setFullscreenRulesOpen(true)}
            className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl text-xs font-bold bg-zinc-900 hover:bg-zinc-800 text-white border border-zinc-700 transition-colors cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5 text-red-500" />
            Dojo Rules Display
          </button>
          {isMaster && (
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="w-full flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold text-zinc-400 hover:text-white hover:bg-zinc-900 transition-colors cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5" />
              Academy Settings
            </button>
          )}
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold text-red-400 hover:text-white hover:bg-red-600/90 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Logout ({currentUser.username})
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm border-b border-zinc-200 px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-xl text-zinc-700 hover:bg-zinc-100 cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-zinc-950 tracking-tight">
                {navItems.find((n) => n.id === activeView)?.label || "Dashboard"}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setTheme((prev) => (prev === "dark" ? "light" : "dark"))}
              title={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
              aria-label="Toggle theme"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-800 dark:text-zinc-100 border border-zinc-200 dark:border-zinc-700 text-xs font-bold transition-colors cursor-pointer"
            >
              {theme === "dark" ? (
                <>
                  <Sun className="w-3.5 h-3.5 text-amber-400" />
                  <span className="hidden sm:inline">Light</span>
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5 text-zinc-700" />
                  <span className="hidden sm:inline">Dark</span>
                </>
              )}
            </button>
            <span
              className={`hidden md:inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold ${
                isMaster
                  ? "bg-zinc-950 text-white border border-red-600/60"
                  : "bg-red-50 text-red-700 border border-red-200"
              }`}
            >
              {isMaster ? (
                <ShieldCheck className="w-3.5 h-3.5 text-red-500" />
              ) : (
                <UserCog className="w-3.5 h-3.5 text-red-600" />
              )}
              {isMaster ? "Master Admin" : "Admin"}: {currentUser.full_name}
            </span>
            <button
              type="button"
              onClick={() => setFullscreenRulesOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-950 hover:bg-red-600 text-white text-xs font-bold transition-colors cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Rules TV Mode</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              title="Logout"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </header>

        {/* Active View */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {activeView === "dashboard" && (
            <DashboardView
              data={dashboardData}
              loading={loadingDash}
              onNavigate={handleNavigate}
              onOpenFullscreenRules={() => setFullscreenRulesOpen(true)}
            />
          )}
          {activeView === "students" && (
            <StudentsView
              batches={batches}
              onRefreshBatches={refreshBatches}
              currency={currency}
              userRole={currentUser.role}
              notify={notify}
              onDataChanged={refreshDashboard}
            />
          )}
          {activeView === "attendance" && (
            <AttendanceView
              batches={batches}
              notify={notify}
              onDataChanged={refreshDashboard}
            />
          )}
          {activeView === "fees" && (
            <FeesView
              batches={batches}
              currency={currency}
              notify={notify}
              onDataChanged={refreshDashboard}
            />
          )}
          {activeView === "timetable" && (
            <TimetableView
              batches={batches}
              notify={notify}
              onDataChanged={refreshDashboard}
            />
          )}
          {activeView === "rules" && (
            <RulesView
              notify={notify}
              onOpenFullscreenRules={() => setFullscreenRulesOpen(true)}
              onDataChanged={refreshDashboard}
            />
          )}
          {activeView === "scorecard" && (
            <ScorecardView
              academy={settings}
              userRole={currentUser.role}
              notify={notify}
            />
          )}
          {activeView === "tournaments" && (
            <TournamentsView notify={notify} />
          )}
          {activeView === "leaderboard" && (
            <AdminLeaderboardView notify={notify} />
          )}
          {activeView === "reports" && (
            <ReportsView batches={batches} notify={notify} />
          )}
          {activeView === "admins" && isMaster && (
            <AdminAccountsView
              currentUser={currentUser}
              onMasterUpdated={(newToken, newUser) => {
                setAuthToken(newToken);
                setCurrentUser(newUser);
              }}
              notify={notify}
            />
          )}
          {activeView === "database" && isMaster && (
            <DatabaseView
              notify={notify}
              onDataChanged={() => {
                refreshDashboard();
                refreshBatches();
              }}
            />
          )}
        </main>
      </div>

      <FullScreenRules
        open={fullscreenRulesOpen}
        onClose={() => setFullscreenRulesOpen(false)}
        rules={dashboardData?.rules || []}
        academyName={academyName}
      />

      {isMaster && (
        <SettingsModal
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          settings={settings}
          onSaved={(updated) => {
            setSettings(updated);
            refreshDashboard();
          }}
          notify={notify}
        />
      )}

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
