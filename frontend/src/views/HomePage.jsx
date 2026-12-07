import React, { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@supabase/supabase-js";
import {
  Shield,
  ShieldCheck,
  UserCog,
  LogIn,
  ChevronDown,
  Menu,
  X,
  Award,
  Swords,
  Flame,
  HeartHandshake,
  MapPin,
  Phone,
  ArrowRight,
  Layers,
} from "lucide-react";
import { api } from "../api";
import LiveKumiteScoreboardBanner from "../components/LiveKumiteScoreboardBanner";
import AcademyFourBoxesSection from "../components/AcademyFourBoxesSection";

const NAV_LINKS = [
  { label: "Home", href: "#home" },
  { label: "About Academy", href: "#about" },
  { label: "Training Programs", href: "#programs" },
  { label: "Tournaments", href: "#tournaments" },
  { label: "Leaderboard", href: "#leaderboard" },
  { label: "Timetable", href: "#timetable" },
  { label: "Class Rules", href: "#rules" },
  { label: "Contact", href: "#contact" },
];

const ACADEMY_HIGHLIGHTS = [
  {
    title: "Traditional Dojo Discipline",
    desc: "Rooted in respect, focus, bowing etiquette (Rei), and self-control both on and off the tatami.",
    icon: HeartHandshake,
  },
  {
    title: "Kata & Kumite Mastery",
    desc: "Balanced training across traditional forms, precision stances, timing, and point-sparring strategy.",
    icon: Swords,
  },
  {
    title: "Structured Belt Progression",
    desc: "Clear technical milestones from White Belt fundamentals through Dan-level Black Belt mastery.",
    icon: Award,
  },
  {
    title: "Strength & Self Defence",
    desc: "Functional conditioning, agility, reflexes, and practical self-defence skills for every age group.",
    icon: Flame,
  },
];

const CORE_PROGRAMS = [
  {
    tag: "Foundation",
    title: "Youth & Beginner Fundamentals",
    desc: "Coordination, balance, basic blocks, punches, kicks, and dojo discipline designed for young learners and first-time karatekas.",
  },
  {
    tag: "Intermediate",
    title: "Kata & Technical Precision",
    desc: "Deep study of traditional kata sequences, breathing control, stances, and bunkai application for grading readiness.",
  },
  {
    tag: "Advanced",
    title: "Kumite & Tournament Prep",
    desc: "Footwork, distance management, Yuko/Waza-ari/Ippon scoring drills, and competitive sparring conditioning.",
  },
];

export default function HomePage({ onNavigateLogin }) {
  const [homeData, setHomeData] = useState({
    academy: {
      academy_name: "Karate Academy",
      academy_subtitle: "",
      academy_phone: "",
      academy_address: "",
    },
    batches: [],
    timetable: [],
    rules: [],
  });
  const [loading, setLoading] = useState(true);
  const [loginDropdownOpen, setLoginDropdownOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [selectedDay, setSelectedDay] = useState("All");
  const [leaderboard, setLeaderboard] = useState({
    top_overall: [],
    top_weekly: [],
    top_monthly: [],
    weekly_champions: [],
    monthly_champions: [],
    history: [],
  });
  const [liveData, setLiveData] = useState({
    server_time: "",
    live_matches: [],
    primary_live_match: null,
    latest_completed_match: null,
    weekly_tournaments: [],
    monthly_tournaments: [],
    completed_tournaments: [],
  });
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const dropdownRef = useRef(null);
  const refreshTimerRef = useRef(null);

  const refreshLiveTournaments = useCallback(async () => {
    try {
      const [liveRes, lbRes] = await Promise.all([
        api.getPublicLiveTournaments().catch(() => null),
        api.getPublicLeaderboard().catch(() => null),
      ]);
      if (liveRes) {
        setLiveData(liveRes);
        if (liveRes.server_time) {
          const parsed = Date.parse(liveRes.server_time);
          if (!Number.isNaN(parsed)) {
            setClockOffsetMs(parsed - Date.now());
          }
        }
      }
      if (lbRes) setLeaderboard(lbRes);
    } catch {
      // ignore transient refresh failure
    }
  }, []);

  useEffect(() => {
    let active = true;
    let supabaseClient = null;
    let channel = null;

    const scheduleRealtimeRefresh = () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = setTimeout(() => {
        if (active) refreshLiveTournaments();
      }, 80);
    };

    Promise.all([
      api.getPublicHome(),
      api.getPublicLeaderboard().catch(() => null),
      api.getPublicLiveTournaments().catch(() => null),
      api.getPublicConfig().catch(() => null),
    ])
      .then(([res, lb, liveRes, cfg]) => {
        if (!active) return;
        if (res) setHomeData(res);
        if (lb) setLeaderboard(lb);
        if (liveRes) {
          setLiveData(liveRes);
          if (liveRes.server_time) {
            const parsed = Date.parse(liveRes.server_time);
            if (!Number.isNaN(parsed)) setClockOffsetMs(parsed - Date.now());
          }
        }

        if (cfg?.realtime_enabled && cfg.supabase_url && cfg.supabase_anon_key) {
          try {
            supabaseClient = createClient(cfg.supabase_url, cfg.supabase_anon_key, {
              auth: { persistSession: false, autoRefreshToken: false },
            });
            channel = supabaseClient
              .channel(cfg.realtime_channel || "karate_live_tournaments")
              .on("broadcast", { event: "live_update" }, scheduleRealtimeRefresh)
              .on(
                "postgres_changes",
                { event: "*", schema: "public", table: "tournaments" },
                scheduleRealtimeRefresh
              )
              .on(
                "postgres_changes",
                { event: "*", schema: "public", table: "tournament_matches" },
                scheduleRealtimeRefresh
              )
              .on(
                "postgres_changes",
                { event: "*", schema: "public", table: "tournament_match_scores" },
                scheduleRealtimeRefresh
              )
              .on(
                "postgres_changes",
                { event: "*", schema: "public", table: "tournament_rounds" },
                scheduleRealtimeRefresh
              )
              .on(
                "postgres_changes",
                { event: "*", schema: "public", table: "tournament_match_results" },
                scheduleRealtimeRefresh
              )
              .on(
                "postgres_changes",
                { event: "*", schema: "public", table: "tournament_participants" },
                scheduleRealtimeRefresh
              )
              .on(
                "postgres_changes",
                { event: "*", schema: "public", table: "tournament_history" },
                scheduleRealtimeRefresh
              )
              .subscribe((status) => {
                if (active) setRealtimeConnected(status === "SUBSCRIBED");
              });
          } catch {
            if (active) setRealtimeConnected(false);
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      if (channel && supabaseClient) {
        supabaseClient.removeChannel(channel);
      }
    };
  }, [refreshLiveTournaments]);

  // Resilient sync fallback when Realtime is disconnected or device wakes from sleep
  useEffect(() => {
    const iv = setInterval(() => {
      refreshLiveTournaments();
    }, realtimeConnected ? 15000 : 3500);
    return () => clearInterval(iv);
  }, [realtimeConnected, refreshLiveTournaments]);

  useEffect(() => {
    const onDocClick = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setLoginDropdownOpen(false);
      }
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        setLoginDropdownOpen(false);
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const academy = homeData.academy || {};
  const academyName = (academy.academy_name || "Karate Academy").trim();
  const toTitleCase = (str) =>
    str.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  const titleDisplay = toTitleCase(academyName);
  const words = titleDisplay.split(/\s+/);
  const firstWord = words.length > 1 ? words.slice(0, -1).join(" ") : "Karate";
  const lastWord = words.length > 1 ? words[words.length - 1] : words[0] || "Academy";

  const handleNavClick = (href) => {
    setMobileMenuOpen(false);
    const el = document.querySelector(href);
    if (el) {
      el.scrollIntoView({ behavior: "smooth" });
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-zinc-50 dark:bg-zinc-950 text-zinc-950 dark:text-zinc-100">
      {/* TOP NAVIGATION BAR */}
      <header className="sticky top-0 z-50 bg-zinc-950/92 backdrop-blur-md text-white border-b border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          {/* Brand */}
          <a
            href="#home"
            onClick={(e) => {
              e.preventDefault();
              handleNavClick("#home");
            }}
            className="flex items-center gap-2.5 shrink-0"
          >
            <div className="w-9 h-9 rounded-xl bg-red-600 flex items-center justify-center shadow-md shadow-red-600/30">
              <Shield className="w-5 h-5 text-white" />
            </div>
            <span className="text-sm font-black uppercase tracking-wider text-white">
              {academyName}
            </span>
          </a>

          {/* Desktop Navigation Links */}
          <nav className="hidden lg:flex items-center gap-1">
            {NAV_LINKS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={(e) => {
                  e.preventDefault();
                  handleNavClick(item.href);
                }}
                className="px-3 py-2 rounded-lg text-xs font-bold uppercase tracking-wider text-zinc-300 hover:text-white hover:bg-white/10 transition-colors"
              >
                {item.label}
              </a>
            ))}
          </nav>

          {/* Top-Right LOGIN Dropdown + Mobile Hamburger */}
          <div className="flex items-center gap-2.5">
            <div className="relative" ref={dropdownRef}>
              <button
                type="button"
                onClick={() => setLoginDropdownOpen((v) => !v)}
                aria-expanded={loginDropdownOpen}
                aria-haspopup="menu"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs sm:text-sm font-extrabold tracking-wide transition-all cursor-pointer shadow-lg shadow-red-600/30"
              >
                <LogIn className="w-4 h-4" />
                <span>LOGIN</span>
                <ChevronDown
                  className={`w-4 h-4 transition-transform duration-150 ${
                    loginDropdownOpen ? "rotate-180" : ""
                  }`}
                />
              </button>

              {loginDropdownOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-60 rounded-2xl bg-zinc-950 border border-zinc-800 shadow-2xl p-2 z-50 animate-scale-pop"
                >
                  <p className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest text-zinc-400">
                    Select Login Portal
                  </p>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setLoginDropdownOpen(false);
                      onNavigateLogin("master");
                    }}
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left text-sm font-bold text-white hover:bg-red-600/20 border border-transparent hover:border-red-500/40 transition-colors cursor-pointer"
                  >
                    <div className="w-8 h-8 rounded-lg bg-red-600 flex items-center justify-center shrink-0">
                      <ShieldCheck className="w-4 h-4 text-white" />
                    </div>
                    <div>
                      <p className="leading-tight">Master Admin Login</p>
                      <p className="text-[11px] font-medium text-zinc-400">
                        Full academy authority
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setLoginDropdownOpen(false);
                      onNavigateLogin("admin");
                    }}
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left text-sm font-bold text-white hover:bg-blue-600/20 border border-transparent hover:border-blue-500/40 transition-colors cursor-pointer mt-1"
                  >
                    <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center shrink-0">
                      <UserCog className="w-4 h-4 text-white" />
                    </div>
                    <div>
                      <p className="leading-tight">Admin Login</p>
                      <p className="text-[11px] font-medium text-zinc-400">
                        Staff &amp; operations panel
                      </p>
                    </div>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Toggle navigation menu"
              className="lg:hidden p-2 rounded-xl text-zinc-300 hover:text-white hover:bg-white/10 cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-t border-white/10 bg-zinc-950 px-4 py-4 space-y-1">
            {NAV_LINKS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={(e) => {
                  e.preventDefault();
                  handleNavClick(item.href);
                }}
                className="block px-3 py-2.5 rounded-xl text-sm font-bold text-zinc-200 hover:bg-white/10"
              >
                {item.label}
              </a>
            ))}
            <div className="pt-3 mt-2 border-t border-white/10 grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onNavigateLogin("master");
                }}
                className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-red-600 text-white text-xs font-extrabold cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
                Master Admin Login
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onNavigateLogin("admin");
                }}
                className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-blue-600 text-white text-xs font-extrabold cursor-pointer"
              >
                <UserCog className="w-4 h-4" />
                Admin Login
              </button>
            </div>
          </div>
        )}
      </header>

      {/* LIVE KUMITE TOURNAMENT SCORECARD (Shown Automatically Above Hero When Live or Paused) */}
      <LiveKumiteScoreboardBanner
        liveMatches={liveData.live_matches}
        clockOffsetMs={clockOffsetMs}
        realtimeConnected={realtimeConnected}
      />

      {/* HERO BANNER */}
      <section
        id="home"
        className="relative min-h-[82vh] flex items-center justify-center overflow-hidden bg-zinc-950 text-white px-4 py-20"
      >
        <div
          className="absolute inset-0 bg-cover bg-center bg-no-repeat scale-105"
          style={{ backgroundImage: "url('/images/dojo-login-bg.jpg')" }}
          aria-hidden="true"
        />
        <div
          className="absolute inset-0 bg-gradient-to-b from-black/80 via-black/50 to-zinc-950"
          aria-hidden="true"
        />
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              "radial-gradient(circle at 50% 45%, rgba(220,38,38,0.22) 0%, rgba(0,0,0,0) 60%), radial-gradient(ellipse at 50% 95%, rgba(255,255,255,0.12) 0%, rgba(0,0,0,0) 60%)",
          }}
          aria-hidden="true"
        />

        <div className="relative z-10 max-w-4xl mx-auto text-center">
          <span className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-black/55 border border-red-500/40 text-red-400 text-xs font-extrabold uppercase tracking-[0.25em] mb-6 backdrop-blur-sm">
            Traditional Shotokan &amp; Sport Karate Dojo
          </span>

          <h1 className="font-pepita text-6xl sm:text-7xl md:text-8xl font-normal tracking-wide leading-none drop-shadow-[0_8px_28px_rgba(0,0,0,0.95)] select-none">
            <span className="text-white">{firstWord} </span>
            <span className="text-[#ff2424] drop-shadow-[0_4px_20px_rgba(220,38,38,0.65)]">
              {lastWord}
            </span>
          </h1>

          <p className="text-xs sm:text-sm md:text-base font-extrabold tracking-[0.34em] text-zinc-100 uppercase mt-4 drop-shadow">
            DISCIPLINE • STRENGTH • SELF DEFENCE
          </p>

          <p className="mt-6 text-sm sm:text-base md:text-lg text-zinc-200 max-w-2xl mx-auto leading-relaxed font-medium">
            {academy.academy_subtitle ||
              "Forge unshakable discipline, physical power, and sharp martial technique through structured Kihon, Kata, and Kumite training for all ages."}
          </p>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <a
              href="#programs"
              onClick={(e) => {
                e.preventDefault();
                handleNavClick("#programs");
              }}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-extrabold shadow-lg shadow-red-600/30 transition-all"
            >
              Explore Training Programs
              <ArrowRight className="w-4 h-4" />
            </a>
            <button
              type="button"
              onClick={() => onNavigateLogin("master")}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-zinc-900/85 hover:bg-zinc-800 border border-white/20 text-white text-sm font-bold transition-colors cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 text-red-400" />
              Master Admin Login
            </button>
            <button
              type="button"
              onClick={() => onNavigateLogin("admin")}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-zinc-900/85 hover:bg-zinc-800 border border-blue-500/40 text-white text-sm font-bold transition-colors cursor-pointer"
            >
              <UserCog className="w-4 h-4 text-blue-400" />
              Admin Login
            </button>
          </div>
        </div>
      </section>

      {/* ABOUT ACADEMY & HIGHLIGHTS */}
      <section id="about" className="py-16 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto w-full">
        <div className="max-w-2xl mb-10">
          <span className="text-xs font-extrabold uppercase tracking-[0.25em] text-red-600">
            About Academy
          </span>
          <h2 className="text-3xl sm:text-4xl font-black tracking-tight text-zinc-950 mt-2">
            Built on Character, Precision &amp; Respect
          </h2>
          <p className="text-sm sm:text-base text-zinc-600 mt-3 leading-relaxed">
            Our dojo delivers authentic karate instruction combining traditional martial values with modern athletic conditioning, structured batch schedules, and official Kata and Kumite evaluation.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {ACADEMY_HIGHLIGHTS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="rounded-2xl bg-white border border-zinc-200 p-6 shadow-xs hover:border-red-500/50 transition-colors"
              >
                <div className="w-11 h-11 rounded-xl bg-zinc-950 text-white flex items-center justify-center mb-4 border-b-4 border-red-600">
                  <Icon className="w-5 h-5 text-red-500" />
                </div>
                <h3 className="text-base font-extrabold text-zinc-950">
                  {item.title}
                </h3>
                <p className="text-sm text-zinc-600 mt-2 leading-relaxed">
                  {item.desc}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      {/* TRAINING PROGRAMS & REGISTERED BATCHES */}
      <section id="programs" className="py-16 bg-zinc-950 text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <span className="text-xs font-extrabold uppercase tracking-[0.25em] text-red-500">
                Training Programs
              </span>
              <h2 className="text-3xl sm:text-4xl font-black tracking-tight mt-2">
                Structured Martial Arts Curriculum
              </h2>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {CORE_PROGRAMS.map((prog) => (
              <div
                key={prog.title}
                className="rounded-2xl bg-zinc-900 border border-zinc-800 p-6 hover:border-red-600/60 transition-colors"
              >
                <span className="inline-block px-3 py-1 rounded-full text-[11px] font-extrabold uppercase tracking-wider bg-red-600/20 text-red-400 border border-red-500/30">
                  {prog.tag}
                </span>
                <h3 className="text-lg font-extrabold mt-4">{prog.title}</h3>
                <p className="text-sm text-zinc-400 mt-2 leading-relaxed">
                  {prog.desc}
                </p>
              </div>
            ))}
          </div>

          {/* Live Academy Batches (only shown if added in DB) */}
          <div className="pt-4 border-t border-zinc-800">
            <div className="flex items-center gap-2 mb-4">
              <Layers className="w-4 h-4 text-red-500" />
              <h3 className="text-base font-extrabold uppercase tracking-wider">
                Active Training Batches
              </h3>
            </div>
            {loading ? (
              <p className="text-sm text-zinc-400">Loading batches...</p>
            ) : homeData.batches.length === 0 ? (
              <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-6 text-center text-sm text-zinc-400 font-medium">
                No Data Available
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {homeData.batches.map((b) => (
                  <div
                    key={b.id}
                    className="rounded-xl bg-zinc-900 border border-zinc-800 p-4"
                  >
                    <p className="font-bold text-white">{b.name}</p>
                    <p className="text-xs text-zinc-400 mt-1">
                      {b.description || "Regular dojo training batch"}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* FOUR SEPARATE ACADEMY INFORMATION BOXES (2x2 Desktop, 1-Col Mobile) */}
      <AcademyFourBoxesSection
        liveData={liveData}
        leaderboard={leaderboard}
        homeData={homeData}
        loading={loading}
        selectedDay={selectedDay}
        onSelectDay={setSelectedDay}
      />

      {/* CONTACT & PROFESSIONAL FOOTER */}
      <footer id="contact" className="mt-auto bg-zinc-950 text-white border-t border-zinc-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 grid grid-cols-1 md:grid-cols-3 gap-8">
          <div>
            <div className="flex items-center gap-2.5 mb-3">
              <div className="w-9 h-9 rounded-xl bg-red-600 flex items-center justify-center">
                <Shield className="w-5 h-5 text-white" />
              </div>
              <span className="text-base font-black uppercase tracking-wider">
                {academyName}
              </span>
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed max-w-sm">
              {academy.academy_subtitle ||
                "Traditional & Sport Karate Training Center dedicated to discipline, strength, and self defence."}
            </p>
          </div>

          <div className="space-y-2.5 text-sm">
            <h4 className="text-xs font-extrabold uppercase tracking-widest text-red-500">
              Contact Dojo
            </h4>
            <p className="flex items-center gap-2 text-zinc-300 text-xs">
              <Phone className="w-4 h-4 text-red-500 shrink-0" />
              {academy.academy_phone || "Phone not configured yet"}
            </p>
            <p className="flex items-start gap-2 text-zinc-300 text-xs">
              <MapPin className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
              <span>{academy.academy_address || "Address not configured yet"}</span>
            </p>
          </div>

          <div className="space-y-2.5">
            <h4 className="text-xs font-extrabold uppercase tracking-widest text-red-500">
              Management Portals
            </h4>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => onNavigateLogin("master")}
                className="inline-flex items-center justify-between px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-red-600/20 border border-zinc-800 hover:border-red-500/50 text-xs font-bold text-white cursor-pointer transition-colors"
              >
                <span className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-red-500" />
                  Master Admin Login
                </span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onNavigateLogin("admin")}
                className="inline-flex items-center justify-between px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-blue-600/20 border border-zinc-800 hover:border-blue-500/50 text-xs font-bold text-white cursor-pointer transition-colors"
              >
                <span className="flex items-center gap-2">
                  <UserCog className="w-4 h-4 text-blue-400" />
                  Admin Login
                </span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        <div className="border-t border-zinc-900 px-4 py-4 text-center text-xs text-zinc-500">
          © {new Date().getFullYear()} {academyName} • Discipline • Strength • Self Defence
        </div>
      </footer>
    </div>
  );
}
