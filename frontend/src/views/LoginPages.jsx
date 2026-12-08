import React, { useState } from "react";
import {
  ShieldCheck,
  UserCog,
  Eye,
  EyeOff,
  ArrowRight,
  ArrowLeft,
  KeyRound,
  Lock,
  User,
  LogIn,
  CheckCircle2,
  Crown,
  Users,
} from "lucide-react";
import { api } from "../api";
import Modal from "../components/Modal";
import SiteHeader from "../components/SiteHeader";

function KarateSilhouette({ className = "w-11 h-11" }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <circle cx="31" cy="11" r="5" />
      <path d="M27 18c-3 1-6 3-8 6l-9 5 2 4 10-4 4-3v9l-7 13 4 2 7-11 6 12 4-2-6-14v-9l8 3 11-2v-4l-11 1-8-4c-2-2-4-4-7-4z" />
    </svg>
  );
}

export default function LoginPages({
  mode, // "master" | "admin"
  onSwitchMode,
  onBackHome,
  onNavigateSection,
  masterConfigured,
  academyName = "Karate Academy",
  onAuthSuccess,
  notify,
}) {
  const isMaster = mode === "master";
  const needsSetup = isMaster && !masterConfigured;

  // Login form
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  // First-time Master Admin setup fields
  const [setupFullName, setSetupFullName] = useState("Master Admin");
  const [setupConfirm, setSetupConfirm] = useState("");
  const [setupRecoveryKey, setSetupRecoveryKey] = useState("");

  // Forgot password modal
  const [forgotOpen, setForgotOpen] = useState(false);
  const [fpUsername, setFpUsername] = useState("");
  const [fpRecoveryKey, setFpRecoveryKey] = useState("");
  const [fpNewPassword, setFpNewPassword] = useState("");
  const [fpShowPwd, setFpShowPwd] = useState(false);
  const [fpSaving, setFpSaving] = useState(false);
  const [fpMessage, setFpMessage] = useState("");
  const [fpError, setFpError] = useState("");

  const handleModeSwitch = (targetMode) => {
    setErrorMsg("");
    setPassword("");
    setShowPassword(false);
    onSwitchMode(targetMode);
  };

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg("");

    if (needsSetup) {
      if (password !== setupConfirm) {
        setErrorMsg("Passwords do not match.");
        return;
      }
      setSubmitting(true);
      try {
        const res = await api.masterSetup({
          username: username.trim(),
          full_name: setupFullName.trim() || "Master Admin",
          password,
          recovery_key: setupRecoveryKey.trim(),
        });
        notify("Master Admin account initialized");
        onAuthSuccess(res.token, res.user);
      } catch (err) {
        setErrorMsg(err.message);
      } finally {
        setSubmitting(false);
      }
      return;
    }

    setSubmitting(true);
    try {
      const res = isMaster
        ? await api.masterLogin({ username: username.trim(), password })
        : await api.adminLogin({ username: username.trim(), password });
      notify(`Welcome, ${res.user.full_name}`);
      onAuthSuccess(res.token, res.user);
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotSubmit = async (e) => {
    e.preventDefault();
    setFpError("");
    setFpMessage("");
    setFpSaving(true);
    try {
      const payload = {
        username: fpUsername.trim(),
        recovery_key: fpRecoveryKey.trim(),
        new_password: fpNewPassword,
      };
      const res = isMaster
        ? await api.masterForgotPassword(payload)
        : await api.adminForgotPassword(payload);
      setFpMessage(res.message);
      setFpNewPassword("");
      setFpRecoveryKey("");
    } catch (err) {
      setFpError(err.message);
    } finally {
      setFpSaving(false);
    }
  };

  const toTitleCase = (str) =>
    str
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase());

  const displayName = toTitleCase(academyName.trim() || "Karate Academy");
  const words = displayName.split(/\s+/);
  const firstWord = words.length > 1 ? words.slice(0, -1).join(" ") : "Karate";
  const lastWord = words.length > 1 ? words[words.length - 1] : words[0] || "Academy";

  return (
    <div className="relative min-h-screen pt-16 flex flex-col justify-between overflow-hidden bg-zinc-950 text-white font-poppins">
      <SiteHeader
        academyName={academyName}
        onNavigateSection={(href) => {
          if (onNavigateSection) {
            onNavigateSection(href);
          } else {
            onBackHome?.();
          }
        }}
        onNavigateLogin={(target) => handleModeSwitch(target)}
      />

      {/* High-Resolution Karate Dojo Background Image */}
      <div
        className="fixed inset-0 bg-cover bg-center bg-no-repeat scale-105"
        style={{ backgroundImage: "url('/images/dojo-login-bg.jpg')" }}
        aria-hidden="true"
      />

      {/* Cinematic Dark Vignette & Readability Overlay */}
      <div
        className="fixed inset-0 bg-gradient-to-b from-black/80 via-black/50 to-black/85"
        aria-hidden="true"
      />

      {/* Subtle Atmospheric Lighting */}
      <div
        className="fixed inset-0 pointer-events-none"
        style={{
          background: isMaster
            ? "radial-gradient(circle at 50% 48%, rgba(220,38,38,0.22) 0%, rgba(0,0,0,0) 58%), radial-gradient(ellipse at 50% 95%, rgba(255,255,255,0.14) 0%, rgba(0,0,0,0) 60%)"
            : "radial-gradient(circle at 50% 48%, rgba(37,99,235,0.24) 0%, rgba(0,0,0,0) 58%), radial-gradient(ellipse at 50% 95%, rgba(255,255,255,0.14) 0%, rgba(0,0,0,0) 60%)",
        }}
        aria-hidden="true"
      />

      {/* Top Dojo Brand Banner */}
      <div className="relative z-10 pt-5 pb-1 px-4 text-center">
        {onBackHome && (
          <div className="max-w-7xl mx-auto flex justify-start mb-2">
            <button
              type="button"
              onClick={onBackHome}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-black/60 hover:bg-zinc-900 border border-white/15 text-xs font-bold text-zinc-200 hover:text-white transition-colors cursor-pointer backdrop-blur-sm"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Home
            </button>
          </div>
        )}
        <h1 className="font-pepita text-5xl sm:text-7xl md:text-[5rem] font-normal tracking-wide leading-none drop-shadow-[0_6px_22px_rgba(0,0,0,0.95)] select-none">
          <span className="text-white">{firstWord} </span>
          <span className="text-[#ff2424] drop-shadow-[0_4px_18px_rgba(220,38,38,0.65)]">
            {lastWord}
          </span>
        </h1>
        <p className="font-poppins text-[11px] sm:text-xs font-bold tracking-[0.32em] text-zinc-200 uppercase mt-2.5 drop-shadow">
          Discipline • Strength • Self Defence
        </p>
      </div>

      {/* Center Dark Transparent Login Panel */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-4 py-6">
        <div
          className={`w-full max-w-md rounded-3xl bg-zinc-950/82 backdrop-blur-xl border shadow-[0_24px_70px_rgba(0,0,0,0.85)] overflow-hidden transition-all duration-300 ${
            isMaster
              ? "border-red-500/60 shadow-red-950/40"
              : "border-blue-500/60 shadow-blue-950/40"
          }`}
        >
          {/* Role Silhouette Emblem Header */}
          <div className="relative pt-6 pb-4 px-6 bg-black/50 flex flex-col items-center text-center border-b border-white/10">
            <div
              className={`w-20 h-20 rounded-full flex items-center justify-center border-4 shadow-lg mb-2 ${
                isMaster
                  ? "bg-zinc-900 border-red-600 text-white shadow-red-600/35"
                  : "bg-zinc-900 border-blue-600 text-white shadow-blue-600/35"
              }`}
            >
              <KarateSilhouette className="w-12 h-12" />
            </div>

            <span
              className={`inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.2em] px-2.5 py-0.5 rounded-full ${
                isMaster
                  ? "bg-red-600/20 text-red-400 border border-red-500/40"
                  : "bg-blue-600/20 text-blue-400 border border-blue-500/40"
              }`}
            >
              {isMaster ? (
                <ShieldCheck className="w-3 h-3" />
              ) : (
                <UserCog className="w-3 h-3" />
              )}
              {isMaster ? "Master Authority" : "Academy Staff"}
            </span>
          </div>

          {/* Colored Role Banner Bar */}
          <div
            className={`px-6 py-3 text-center font-black text-lg tracking-tight text-white shadow-inner ${
              isMaster
                ? "bg-gradient-to-r from-red-800 via-red-600 to-red-800"
                : "bg-gradient-to-r from-blue-800 via-blue-600 to-blue-800"
            }`}
          >
            {needsSetup
              ? "Initialize Master Admin"
              : isMaster
              ? "Master Admin Login"
              : "Admin Login"}
          </div>

          {/* Form Body */}
          <div className="p-6 sm:p-7">
            {/* Portal Selector Tabs */}
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-black/60 border border-white/10 mb-5">
              <button
                type="button"
                onClick={() => handleModeSwitch("master")}
                className={`py-2 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${
                  isMaster
                    ? "bg-red-600 text-white shadow-md shadow-red-600/30"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                Master Admin
              </button>
              <button
                type="button"
                onClick={() => handleModeSwitch("admin")}
                className={`py-2 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${
                  !isMaster
                    ? "bg-blue-600 text-white shadow-md shadow-blue-600/30"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                Admin Login
              </button>
            </div>

            {needsSetup && (
              <p className="text-xs text-zinc-300 text-center mb-4 leading-relaxed">
                One-time setup: create the single Master Admin account. No additional Master Admin can be created later.
              </p>
            )}

            {errorMsg && (
              <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-red-950/80 border border-red-500/60 text-red-200 text-xs font-semibold">
                {errorMsg}
              </div>
            )}

            <form onSubmit={handleLoginSubmit} className="space-y-3.5">
              {needsSetup && (
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-300 mb-1">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={setupFullName}
                    onChange={(e) => setSetupFullName(e.target.value)}
                    placeholder="e.g. Chief Master"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900/90 border border-zinc-700 text-white placeholder:text-zinc-400 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                  />
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-300 mb-1">
                  Username
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Username"
                    className={`w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-zinc-900/90 border border-zinc-700 text-white placeholder:text-zinc-400 text-sm focus:outline-none focus:ring-2 ${
                      isMaster ? "focus:ring-red-500" : "focus:ring-blue-500"
                    }`}
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-300 mb-1">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? "text" : "password"}
                    required
                    minLength={needsSetup ? 6 : 1}
                    autoComplete={needsSetup ? "new-password" : "current-password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Password"
                    className={`w-full pl-10 pr-11 py-2.5 rounded-xl bg-zinc-900/90 border border-zinc-700 text-white placeholder:text-zinc-400 text-sm focus:outline-none focus:ring-2 ${
                      isMaster ? "focus:ring-red-500" : "focus:ring-blue-500"
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-zinc-300 hover:text-white cursor-pointer"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              {needsSetup && (
                <>
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-300 mb-1">
                      Confirm Password
                    </label>
                    <input
                      type={showPassword ? "text" : "password"}
                      required
                      minLength={6}
                      value={setupConfirm}
                      onChange={(e) => setSetupConfirm(e.target.value)}
                      placeholder="Confirm password"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900/90 border border-zinc-700 text-white placeholder:text-zinc-400 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-300 mb-1">
                      Recovery Key (for Forgot Password)
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        required
                        minLength={4}
                        value={setupRecoveryKey}
                        onChange={(e) => setSetupRecoveryKey(e.target.value)}
                        placeholder="Secret recovery key"
                        className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-zinc-900/90 border border-zinc-700 text-white placeholder:text-zinc-400 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                      />
                    </div>
                  </div>
                </>
              )}

              {!needsSetup && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setFpUsername(username);
                      setFpError("");
                      setFpMessage("");
                      setForgotOpen(true);
                    }}
                    className={`text-xs font-bold hover:underline cursor-pointer ${
                      isMaster ? "text-red-400 hover:text-red-300" : "text-blue-400 hover:text-blue-300"
                    }`}
                  >
                    Forgot password?
                  </button>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className={`w-full py-3 rounded-xl text-sm font-black text-white flex items-center justify-center gap-2 transition-all cursor-pointer shadow-lg disabled:opacity-60 ${
                  isMaster
                    ? "bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 shadow-red-600/30"
                    : "bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-500 hover:to-blue-600 shadow-blue-600/30"
                }`}
              >
                <LogIn className="w-4 h-4" />
                {submitting
                  ? "Verifying..."
                  : needsSetup
                  ? "Create Master Admin & Login"
                  : "Login"}
              </button>
            </form>

            {/* OR Divider + Portal Switch */}
            <div className="my-4 flex items-center gap-3">
              <div className="h-px flex-1 bg-white/15" />
              <span className="text-[11px] font-bold uppercase tracking-widest text-zinc-400">
                OR
              </span>
              <div className="h-px flex-1 bg-white/15" />
            </div>

            <button
              type="button"
              onClick={() => handleModeSwitch(isMaster ? "admin" : "master")}
              className="w-full py-2.5 px-4 rounded-xl bg-zinc-900/80 hover:bg-zinc-800 border border-white/15 text-xs font-bold text-zinc-100 flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {isMaster ? (
                <>
                  <Users className="w-4 h-4 text-blue-400" />
                  <span>Go to Admin Login</span>
                </>
              ) : (
                <>
                  <Crown className="w-4 h-4 text-red-400" />
                  <span>Go to Master Admin Login</span>
                </>
              )}
              <ArrowRight className="w-3.5 h-3.5 text-zinc-400" />
            </button>
          </div>
        </div>
      </main>

      {/* Bottom Dojo Motto */}
      <footer className="relative z-10 pb-5 px-4 text-center">
        <p className="text-sm sm:text-base italic font-bold tracking-wide text-zinc-200 drop-shadow-[0_2px_10px_rgba(0,0,0,0.9)]">
          Train Hard... Achieve More...
        </p>
        <div className="mx-auto mt-1.5 h-0.5 w-36 bg-gradient-to-r from-transparent via-red-600 to-transparent" />
      </footer>

      {/* Forgot Password Modal */}
      <Modal
        open={forgotOpen}
        onClose={() => setForgotOpen(false)}
        title={isMaster ? "Master Admin Password Reset" : "Admin Password Reset"}
        subtitle={
          isMaster
            ? "Verify your Master Admin username and recovery key"
            : "Reset using your Admin recovery key, or ask the Master Admin to reset your password"
        }
        maxWidth="max-w-md"
      >
        <form onSubmit={handleForgotSubmit} className="space-y-4">
          {fpMessage && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{fpMessage}</span>
            </div>
          )}
          {fpError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">
              {fpError}
            </div>
          )}

          <div>
            <label className="block text-xs font-bold uppercase text-zinc-600 mb-1">
              Username *
            </label>
            <input
              type="text"
              required
              value={fpUsername}
              onChange={(e) => setFpUsername(e.target.value)}
              placeholder="Enter username"
              className="w-full px-3 py-2 rounded-xl border border-zinc-300 text-sm focus:outline-none focus:ring-2 focus:ring-red-600"
            />
          </div>

          <div>
            <label className="block text-xs font-bold uppercase text-zinc-600 mb-1">
              Recovery Key *
            </label>
            <input
              type="text"
              required
              value={fpRecoveryKey}
              onChange={(e) => setFpRecoveryKey(e.target.value)}
              placeholder="Enter recovery key"
              className="w-full px-3 py-2 rounded-xl border border-zinc-300 text-sm focus:outline-none focus:ring-2 focus:ring-red-600"
            />
          </div>

          <div>
            <label className="block text-xs font-bold uppercase text-zinc-600 mb-1">
              New Password (min 6 chars) *
            </label>
            <div className="relative">
              <input
                type={fpShowPwd ? "text" : "password"}
                required
                minLength={6}
                value={fpNewPassword}
                onChange={(e) => setFpNewPassword(e.target.value)}
                placeholder="Enter new password"
                className="w-full px-3 pr-10 py-2 rounded-xl border border-zinc-300 text-sm focus:outline-none focus:ring-2 focus:ring-red-600"
              />
              <button
                type="button"
                onClick={() => setFpShowPwd((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 cursor-pointer"
              >
                {fpShowPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-zinc-100">
            <button
              type="button"
              onClick={() => setForgotOpen(false)}
              className="px-4 py-2 rounded-xl text-sm font-semibold text-zinc-700 bg-zinc-100 hover:bg-zinc-200 cursor-pointer"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={fpSaving}
              className={`px-5 py-2 rounded-xl text-sm font-bold text-white cursor-pointer ${
                isMaster
                  ? "bg-red-600 hover:bg-red-700"
                  : "bg-blue-600 hover:bg-blue-700"
              }`}
            >
              {fpSaving ? "Resetting..." : "Reset Password"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
