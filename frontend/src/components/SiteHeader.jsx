import React, { useEffect, useRef, useState } from "react";
import {
  Award,
  ChevronDown,
  Clock,
  Home,
  LogIn,
  Menu,
  Phone,
  ScrollText,
  Shield,
  ShieldCheck,
  Swords,
  Trophy,
  UserCog,
  X,
} from "lucide-react";

export const SITE_NAV_LINKS = [
  { label: "Home", href: "#home", icon: Home },
  { label: "About Academy", href: "#about", icon: Shield },
  { label: "Training Programs", href: "#programs", icon: Award },
  { label: "Tournaments", href: "#tournaments", icon: Swords },
  { label: "Leaderboard", href: "#leaderboard", icon: Trophy },
  { label: "Timetable", href: "#timetable", icon: Clock },
  { label: "Class Rules", href: "#rules", icon: ScrollText },
  { label: "Contact", href: "#contact", icon: Phone },
];

export default function SiteHeader({
  academyName = "Karate Academy",
  onNavigateSection,
  onNavigateLogin,
}) {
  const [loginDropdownOpen, setLoginDropdownOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileLoginExpanded, setMobileLoginExpanded] = useState(false);
  const headerRef = useRef(null);

  useEffect(() => {
    const onDocClick = (e) => {
      if (headerRef.current && !headerRef.current.contains(e.target)) {
        setLoginDropdownOpen(false);
        setMobileMenuOpen(false);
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

  const handleLinkClick = (href) => {
    setMobileMenuOpen(false);
    setLoginDropdownOpen(false);
    onNavigateSection?.(href);
  };

  const handlePortalClick = (mode) => {
    setLoginDropdownOpen(false);
    setMobileMenuOpen(false);
    setMobileLoginExpanded(false);
    onNavigateLogin?.(mode);
  };

  return (
    <header
      ref={headerRef}
      className="fixed top-0 left-0 right-0 z-50 bg-[#0a0a0c]/95 backdrop-blur-md text-white border-b border-white/10 shadow-lg"
    >
      {/* Primary Horizontal Row */}
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-6 h-16 flex items-center justify-between gap-2 sm:gap-3 flex-nowrap">
        {/* Left: Logo (Red Rounded-Square) + Academy Name */}
        <a
          href="#home"
          onClick={(e) => {
            e.preventDefault();
            handleLinkClick("#home");
          }}
          className="flex items-center gap-2.5 min-w-0 shrink-0"
        >
          <div className="w-9 h-9 rounded-xl bg-red-600 flex items-center justify-center shadow-md shadow-red-600/35 shrink-0">
            <Shield className="w-5 h-5 text-white" />
          </div>
          <span className="text-[11px] sm:text-sm font-black uppercase tracking-wider text-white whitespace-nowrap truncate max-w-[165px] sm:max-w-none">
            {academyName}
          </span>
        </a>

        {/* Desktop Horizontal Navigation Links (single horizontal line, no wrap) */}
        <nav
          aria-label="Primary Navigation"
          className="hidden lg:flex items-center justify-center gap-0.5 xl:gap-1 min-w-0"
        >
          {SITE_NAV_LINKS.map((item) => (
            <a
              key={item.href}
              href={item.href}
              onClick={(e) => {
                e.preventDefault();
                handleLinkClick(item.href);
              }}
              className="px-1.5 xl:px-2.5 py-2 rounded-lg text-[11px] xl:text-xs font-bold uppercase tracking-wide text-zinc-200 hover:text-white hover:bg-white/10 transition-colors whitespace-nowrap shrink-0"
            >
              {item.label}
            </a>
          ))}
        </nav>

        {/* Right Controls: Bright Red LOGIN Button + White Hamburger Icon (Mobile & Tablet) */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setLoginDropdownOpen((v) => !v);
                setMobileMenuOpen(false);
              }}
              aria-expanded={loginDropdownOpen}
              aria-haspopup="menu"
              className="inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs sm:text-sm font-extrabold uppercase tracking-wide transition-all cursor-pointer shadow-lg shadow-red-600/35 whitespace-nowrap"
            >
              <LogIn className="w-4 h-4 shrink-0 text-white" />
              <span>LOGIN</span>
              <ChevronDown
                className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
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
                  onClick={() => handlePortalClick("master")}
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
                  onClick={() => handlePortalClick("admin")}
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
            onClick={() => {
              setMobileMenuOpen((v) => !v);
              setLoginDropdownOpen(false);
            }}
            aria-label="Toggle navigation menu"
            aria-expanded={mobileMenuOpen}
            className="inline-flex items-center justify-center p-2 rounded-xl text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            {mobileMenuOpen ? (
              <X className="w-6 h-6 text-white" />
            ) : (
              <Menu className="w-6 h-6 text-white" />
            )}
          </button>
        </div>
      </div>

      {/* Navigation Slide-Down Drawer (Always mounted for smooth open/close animations on mobile, tablet & desktop) */}
      <div
        aria-hidden={!mobileMenuOpen}
        className={`border-t border-white/10 bg-[#0a0a0c] overflow-hidden transition-all duration-300 ease-in-out ${
          mobileMenuOpen
            ? "max-h-[680px] opacity-100 translate-y-0 pointer-events-auto"
            : "max-h-0 opacity-0 -translate-y-2 pointer-events-none border-t-transparent"
        }`}
      >
        <div className="max-w-7xl mx-auto px-4 py-3 space-y-1">
          {SITE_NAV_LINKS.map((item) => {
            const Icon = item.icon;
            return (
              <a
                key={item.href}
                href={item.href}
                onClick={(e) => {
                  e.preventDefault();
                  handleLinkClick(item.href);
                }}
                className="flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-bold text-white hover:bg-white/10 transition-colors"
              >
                <Icon className="w-4 h-4 text-white shrink-0" />
                <span>{item.label}</span>
              </a>
            );
          })}

          {/* 9. Admin Menu Item with Portals */}
          <div className="pt-1 border-t border-white/10 mt-1">
            <button
              type="button"
              onClick={() => setMobileLoginExpanded((v) => !v)}
              className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-sm font-bold text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-3">
                <UserCog className="w-4 h-4 text-white shrink-0" />
                <span>Admin</span>
              </span>
              <ChevronDown
                className={`w-4 h-4 text-white transition-transform duration-200 ${
                  mobileLoginExpanded ? "rotate-180" : ""
                }`}
              />
            </button>

            <div
              className={`grid grid-cols-1 sm:grid-cols-2 gap-2 overflow-hidden transition-all duration-200 ease-in-out ${
                mobileLoginExpanded ? "max-h-40 pt-2 opacity-100" : "max-h-0 pt-0 opacity-0"
              }`}
            >
              <button
                type="button"
                onClick={() => handlePortalClick("master")}
                className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-zinc-900 hover:bg-red-600/30 border border-red-500/40 text-white text-xs font-extrabold cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4 text-red-500" />
                Master Admin Login
              </button>
              <button
                type="button"
                onClick={() => handlePortalClick("admin")}
                className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-zinc-900 hover:bg-blue-600/30 border border-blue-500/40 text-white text-xs font-extrabold cursor-pointer"
              >
                <UserCog className="w-4 h-4 text-blue-400" />
                Admin Login
              </button>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
