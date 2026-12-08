import React, { useEffect, useRef, useState } from "react";
import {
  Award,
  ChevronDown,
  Clock,
  Home,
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
  const [menuOpen, setMenuOpen] = useState(false);
  const [adminExpanded, setAdminExpanded] = useState(false);
  const headerRef = useRef(null);

  useEffect(() => {
    const onDocClick = (e) => {
      if (headerRef.current && !headerRef.current.contains(e.target)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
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
    setMenuOpen(false);
    onNavigateSection?.(href);
  };

  const handlePortalClick = (mode) => {
    setMenuOpen(false);
    setAdminExpanded(false);
    onNavigateLogin?.(mode);
  };

  return (
    <header
      ref={headerRef}
      className="fixed top-0 left-0 right-0 z-50 bg-[#0a0a0c]/95 backdrop-blur-md text-white border-b border-white/10 shadow-lg"
    >
      {/* Single Clean Horizontal Bar: Logo + Academy Name | White Hamburger (☰) */}
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-2 sm:gap-4 flex-nowrap">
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
          <span className="text-xs sm:text-sm font-black uppercase tracking-wider text-white whitespace-nowrap">
            {academyName}
          </span>
        </a>

        {/* Right: White Hamburger Menu (☰) */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label="Toggle navigation menu"
            aria-expanded={menuOpen}
            className="inline-flex items-center justify-center p-2 rounded-xl text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            {menuOpen ? (
              <X className="w-6 h-6 text-white" />
            ) : (
              <Menu className="w-6 h-6 text-white" />
            )}
          </button>
        </div>
      </div>

      {/* Hamburger Slide-Down Navigation Menu (All 9 Items with White Icons) */}
      <div
        aria-hidden={!menuOpen}
        className={`border-t border-white/10 bg-[#0a0a0c] overflow-hidden transition-all duration-300 ease-in-out ${
          menuOpen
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

          {/* 9. Admin */}
          <div className="pt-1 border-t border-white/10 mt-1">
            <button
              type="button"
              onClick={() => setAdminExpanded((v) => !v)}
              className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-sm font-bold text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-3">
                <UserCog className="w-4 h-4 text-white shrink-0" />
                <span>Admin</span>
              </span>
              <ChevronDown
                className={`w-4 h-4 text-white transition-transform duration-200 ${
                  adminExpanded ? "rotate-180" : ""
                }`}
              />
            </button>

            <div
              className={`grid grid-cols-1 sm:grid-cols-2 gap-2 overflow-hidden transition-all duration-200 ease-in-out ${
                adminExpanded ? "max-h-40 pt-2 opacity-100" : "max-h-0 pt-0 opacity-0"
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
