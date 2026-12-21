"use client";

import React, { useState, useEffect } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { 
  Search, 
  Play, 
  X, 
  ChevronRight, 
  ArrowLeft,
  FileSpreadsheet,
  Loader2,
  Send,
  MessageSquare,
  ChevronDown,
  Video,
  CheckCircle2,
  XCircle,
  Calendar,
  CalendarDays,
  Clock,
  Plus,
  Trophy,
  FileText,
  MinusCircle,
  Download,
  UserRound,
  Users
} from "lucide-react";
import { friendlyError } from "../../utils/friendlyError";
import { drsReviewOutcome } from "../../utils/appealDecision";
import { usePermissions } from "../../hooks/usePermissions";
import { PERM } from "../../access/accessMap";

interface UserData {
  name: string;
  email: string;
  profileImage?: string;
}

// Customised dropdown (replaces the native <select>) for the Decision / Innings filters.
function FilterDropdown({
  value,
  options,
  onChange,
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value) || options[0];
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between gap-2 pl-3 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg hover:border-slate-300 focus:outline-none cursor-pointer text-black text-left"
      >
        <span className={`truncate ${value ? 'font-medium' : ''}`}>{current.label}</span>
        <ChevronDown className={`w-4 h-4 text-slate-600 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="absolute left-0 right-0 mt-1 z-40 bg-white border border-slate-100 rounded-xl shadow-xl p-1 max-h-60 overflow-y-auto">
            {options.map((o) => (
              <button
                key={o.value || 'all'}
                type="button"
                onClick={() => { onChange(o.value); setOpen(false); }}
                className={`w-full text-left px-3 py-2 text-sm rounded-lg transition-colors ${
                  value === o.value ? 'bg-slate-100 font-semibold text-slate-900' : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                {o.label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// Exactly the backend's three review decisions, shown as stored.
const DECISION_OPTIONS = [
  { value: '', label: 'All Decisions' },
  { value: "Umpire's Call", label: "Umpire's Call" },
  { value: 'Retained', label: 'Retained' },
  { value: 'Overturned', label: 'Overturned' },
];
const DRS_OPTIONS = [
  { value: '', label: 'All DRS' },
  { value: 'yes', label: 'DRS Referred: Yes' },
  { value: 'no', label: 'DRS Referred: No' },
];
const MR_OPTIONS = [
  { value: '', label: 'All MR Judgements' },
  { value: 'Correct', label: 'Correct' },
  { value: 'Incorrect', label: 'Incorrect' },
];
const INNINGS_OPTIONS = [
  { value: '', label: 'All Innings' },
  { value: '1', label: '1st Innings' },
  { value: '2', label: '2nd Innings' },
];

// `umpire_judgement` comes back as a list of { judgement, judgementor } (empty when nobody has judged yet).
// All judgements shown in the popup: the Match Referee's own judgement (mr_judgement) first, then the umpire judgements.
const allJudgements = (item: any) => {
  const list: { name: string; role: string; judgement: string; created_at?: string }[] = [];
  if (item?.mr_judgement) {
    list.push({ name: item.referee || "Match Referee", role: "Match Referee Judgement", judgement: String(item.mr_judgement) });
  }
  toJudgements(item?.umpire_judgement).forEach((j: any) =>
    list.push({ name: j.judgementor || "Unknown", role: "Umpire", judgement: j.judgement, created_at: j.created_at })
  );
  return list;
};

// Numbers behind one umpire's report card, read from the umpire_performance entry
// ({ total_decisions: { count, appeals_count, undisputed_decisions }, signals: { total, appeal_status, match_referee,
// umpire_committee, undisputed }, accuracy }).
const umpireReportStats = (u: any) => {
  const num = (v: unknown) => Number(v) || 0;
  const td = u?.total_decisions ?? {};
  const sg = u?.signals ?? {};
  const status = sg.appeal_status ?? {};
  const retained = num(status.retained);
  const overturned = num(status.overturned);
  const umpiresCall = num(status.umpires_call);
  // An umpire's decision stands (is correct) when review retained it or left it as Umpire's Call;
  // accuracy is that share of all the decisions the umpire gave. Falls back to the API's own
  // accuracy only when no decision count came back.
  const totalDecisions = num(td.count);
  const correct = retained + umpiresCall;
  const accuracy = totalDecisions > 0
    ? Math.max(0, Math.min(100, (correct / totalDecisions) * 100))
    : Math.max(0, Math.min(100, num(u?.accuracy)));
  const undisputed = num(sg.undisputed);
  const totalSignals = num(sg.total) || retained + overturned + umpiresCall + undisputed;
  return {
    accuracy,
    totalSignals,
    signalSum: retained + overturned + umpiresCall + undisputed,
    correct,
    totalDecisions,
    appealsFaced: num(td.appeals_count),
    undisputed: num(td.undisputed_decisions),
    signals: [
      { label: "Retained", value: retained, bar: "bg-emerald-500", text: "text-white", dot: "bg-emerald-500" },
      { label: "Overturned", value: overturned, bar: "bg-red-500", text: "text-white", dot: "bg-red-500" },
      { label: "Umpire's Call", value: umpiresCall, bar: "bg-blue-500", text: "text-white", dot: "bg-blue-500" },
      { label: "Undisputed", value: undisputed, bar: "bg-slate-200", text: "text-slate-600", dot: "bg-slate-400" },
    ],
    mr: { correct: num(sg.match_referee?.correct), incorrect: num(sg.match_referee?.incorrect) },
    committee: { correct: num(sg.umpire_committee?.correct), incorrect: num(sg.umpire_committee?.incorrect) },
  };
};

const formatReportDate = (iso?: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
};

const toJudgements = (value: unknown): { judgement: string; judgementor: string }[] => {
  const list = Array.isArray(value) ? value : value && typeof value === "object" ? [value] : [];
  return list.filter((j: any) => j && j.judgement) as { judgement: string; judgementor: string }[];
};

const PAGE_SIZE = 100;

// Umpire icon: a standing official behind a bench (matches the design reference).
function UmpireIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="12" cy="5.2" r="2.6" />
      <path d="M7.5 12.2c0-1.7 1.4-3 3.1-3h2.8c1.7 0 3.1 1.3 3.1 3v3.3H7.5v-3.3z" />
      <path d="M5.5 15.5h13" />
      <path d="M7.2 15.5v4.8M16.8 15.5v4.8M5 20.3h14" />
    </svg>
  );
}

// Short team name: 2+ words -> first letter of each word ("Rajasthan Royals" -> "RR");
// a single word -> its first three letters ("Mumbai" -> "MUM").
const shortTeamName = (name?: string | null) => {
  const words = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "";
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return words.map((w) => w[0]).join("").toUpperCase();
};

const initials = (name?: string | null) => {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
};

const ordinal = (n: number | string) => {
  const v = Number(n);
  if (!v) return String(n ?? "-");
  const mod100 = v % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${v}th`;
  return `${v}${["th", "st", "nd", "rd"][v % 10 > 3 ? 0 : v % 10]}`;
};

// "Today, 19:45" / "Yesterday, 08:10" / "24 Oct 2026, 19:45"
const formatWhen = (iso?: string) => {
  if (!iso) return "Just now";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Just now";
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOfDay(new Date()) - startOfDay(d)) / 86400000);
  const day = diffDays === 0 ? "Today" : diffDays === 1 ? "Yesterday" : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  return `${day}, ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
};

const AVATAR_COLORS = ["bg-emerald-600", "bg-amber-500", "bg-indigo-500", "bg-rose-500", "bg-sky-500"];

// All playable clips of an appeal: the six cameras, then any appeal clips (appeal: { video1: url }).
const getClips = (item: any) => {
  const cams = [1, 2, 3, 4, 5, 6].map((n) => ({
    key: `cam_${n}`,
    label: `Camera ${n}`,
    url: (item?.videos?.[`cam_${n}`] as string) || "",
    group: "camera" as const,
  }));
  const appeal = Object.entries((item?.appeal || {}) as Record<string, string | null>)
    .filter(([, url]) => !!url)
    .map(([k, url]) => ({ key: `appeal:${k}`, label: `Appeal ${k.replace(/^video/i, "")}`.trim(), url: url as string, group: "appeal" as const }));
  return { cams, appeal, all: [...cams, ...appeal] };
};

export default function AppealAnalysisPage() {
  // Umpire edits judgements/comments; Referee and view-only users just read them.
  const { can } = usePermissions();
  const canEditAppeal = can(PERM.appealEdit);
  const canCommentAppeal = can(PERM.appealComment);
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  
  const tournamentId = params.tournamentId as string;
  const tournamentName = searchParams.get("name");

  const [user, setUser] = useState<UserData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [appeals, setAppeals] = useState<any[]>([]);
  // The scoring backend identifies tournaments by its own id, not the
  // association's — resolved once from the tournament record and reused
  // for every subsequent appeal-analysis fetch (e.g. after posting a comment).
  const [scoringTournamentId, setScoringTournamentId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  // Popups work off the appeal's id so they always show the latest data after a refresh.
  const [videoAppealId, setVideoAppealId] = useState<number | string | null>(null);
  const [activeClip, setActiveClip] = useState<string>("cam_1");
  const [judgementsAppealId, setJudgementsAppealId] = useState<number | string | null>(null);
  // Per-umpire stats from the appeal-analysis response; shown through the "Umpire Report" button.
  const [umpirePerformance, setUmpirePerformance] = useState<any[]>([]);
  const [showUmpireReport, setShowUmpireReport] = useState(false);
  const [reportPeriod, setReportPeriod] = useState("");
  const [page, setPage] = useState(1);
  const [newComment, setNewComment] = useState("");
  const [submittingComment, setSubmittingComment] = useState(false);

  // Filter states
  const [matchFilter, setMatchFilter] = useState("");
  const [umpireFilter, setUmpireFilter] = useState("");
  const [refereeFilter, setRefereeFilter] = useState("");
  const [appealTypeFilter, setAppealTypeFilter] = useState("");
  const [decisionFilter, setDecisionFilter] = useState("");
  const [inningsFilter, setInningsFilter] = useState("");
  const [drsFilter, setDrsFilter] = useState("");
  const [mrFilter, setMrFilter] = useState("");

  // Umpire judgement popup (Actions column)
  const [judgingAppeal, setJudgingAppeal] = useState<any>(null);
  const [judgementChoice, setJudgementChoice] = useState<"Correct" | "Incorrect" | "">("");
  const [submittingJudgement, setSubmittingJudgement] = useState(false);
  const [judgementError, setJudgementError] = useState("");

  useEffect(() => {
    const fetchUser = async () => {
      try {
        const response = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/user/me`, {
          method: 'GET',
          credentials: 'include',
        });
        if (response.ok) {
          const data = await response.json();
          setUser(data);
        }
      } catch (error) {
        console.error("Error fetching user data:", error);
      }
    };
    fetchUser();
  }, []);

  const currentUserName = user?.name || "Unknown";

  // Fetches appeal analysis from the scoring backend for an already-resolved
  // scoring tournament id. `cache: 'no-store'` skips the browser's conditional
  // (304) revalidation path entirely, so this always gets a fresh 200 + body.
  const fetchAppealData = async (scoringTournamentId: string) => {
    try {
      setLoading(true);
      setLoadError(null);
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/tournaments/${scoringTournamentId}/appeal-analysis`,
        { credentials: 'include',
          headers: {},
          cache: "no-store",
        }
      );
      if (!res.ok) throw new Error(`Failed to fetch appeal analysis (HTTP ${res.status})`);
      const json = await res.json();
      console.log("Fetched appeal-analysis:", json);
      if (!json.success) throw new Error(json.message || "Appeal analysis request was not successful");
      setAppeals(json.data || []);
      setUmpirePerformance(Array.isArray(json.umpire_performance) ? json.umpire_performance : []);
    } catch (err: any) {
      console.error("Failed to fetch appeal analysis:", err);
      setLoadError(err.message || "Failed to load appeal analysis");
    } finally {
      setLoading(false);
    }
  };

  // Single orchestrated loader: resolve the association tournament id to the
  // scoring backend's own id, then fetch the analysis for it. Kept as one
  // flow (not two chained effects) so there's no race and one place to retry.
  //
  // The singular GET /tournaments/{id} endpoint doesn't return
  // scoringTournamentId, so it's looked up from the operator-tournaments
  // list instead (same endpoint the tournament grid already uses), which
  // does include it per tournament.
  const loadTournamentAndAppeals = async () => {
    if (!tournamentId) return;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/tournaments/${tournamentId}`, {
        method: "GET",
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`Failed to fetch tournament (HTTP ${res.status})`);
      const matchedTournament = await res.json();
      const scoringTournamentId = tournamentId;

      const from = formatReportDate(matchedTournament?.start_date);
      const to = formatReportDate(matchedTournament?.end_date);
      setReportPeriod(from && to ? `${from} – ${to}` : from || to);
      setScoringTournamentId(scoringTournamentId);
      await fetchAppealData(scoringTournamentId);
    } catch (err: any) {
      console.error("Failed to resolve scoring tournament id:", err);
      setLoadError(err.message || "Failed to load tournament");
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTournamentAndAppeals();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tournamentId]);

  const handleExport = () => {
    // Send the ASSOCIATION tournament id (this page's route param). The backend looks up the
    // linked scoring tournament id itself and then reads the same appeal-analysis data this
    // page shows, so the sheet and the table always match.
    if (!tournamentId) return;
    setExporting(true);
    window.location.href = `${process.env.NEXT_PUBLIC_Backend_URL}/export/auth?tournamentId=${tournamentId}`;
  };

  // Opens the print dialog on a clean copy of the report (same layout as the popup) — choose "Save as PDF" there.
  const exportUmpireReport = () => {
    const esc = (v: unknown) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
    const pct = (n: number, t: number) => (t > 0 ? `${Math.round((n / t) * 100)}%` : "—");
    const svg = (inner: string, size = 16, color = "#6366f1") =>
      `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="${color}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
    const ICON = {
      umpire: '<circle cx="12" cy="5.2" r="2.6"/><path d="M7.5 12.2c0-1.7 1.4-3 3.1-3h2.8c1.7 0 3.1 1.3 3.1 3v3.3H7.5v-3.3z"/><path d="M5.5 15.5h13"/><path d="M7.2 15.5v4.8M16.8 15.5v4.8M5 20.3h14"/>',
      calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
      trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6M18 9h1.5a2.5 2.5 0 0 0 0-5H18M4 22h16M10 14.7V17M14 14.7V17M18 2H6v7a6 6 0 0 0 12 0V2z"/>',
      file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h8"/>',
      minus: '<circle cx="12" cy="12" r="10"/><path d="M8 12h8"/>',
      user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
      users: '<circle cx="9" cy="8" r="3.5"/><path d="M2 21a7 7 0 0 1 14 0M16 4.5a3.5 3.5 0 0 1 0 7M22 21a7 7 0 0 0-4-6.3"/>',
    };
    const colors = ["#16a34a", "#ef4444", "#3b82f6", "#e2e8f0"];
    const circ = 2 * Math.PI * 26;

    const cards = matchedUmpires.map((u: any) => {
      const r = umpireReportStats(u);
      const outcome = (title: string, icon: string, v: { correct: number; incorrect: number }) => {
        const t = v.correct + v.incorrect;
        return `<div class="obox">
          <div class="otitle"><span>${svg(icon, 15)} ${title}</span><b>${pct(v.correct, t)}<em> correct</em></b></div>
          <div class="bar"><i style="width:${t ? (v.correct / t) * 100 : 0}%;background:#16a34a"></i><i style="width:${t ? (v.incorrect / t) * 100 : 0}%;background:#ef4444"></i></div>
          <div class="orow"><span><u style="background:#16a34a"></u>Correct <b>${v.correct}</b> <em>${t ? `(${pct(v.correct, t)})` : ""}</em></span>
          <span><u style="background:#ef4444"></u>Incorrect <b>${v.incorrect}</b> <em>${t ? `(${pct(v.incorrect, t)})` : ""}</em></span></div></div>`;
      };
      return `<div class="card">
        <div class="uhead">
          <div class="who"><span class="avatar">${esc(String(u.name || "?").trim().charAt(0).toUpperCase())}</span>
            <div><h2>${esc(u.name)}</h2><p>${esc(u.role || "Umpire")}</p></div></div>
          <div class="who">
            <div class="ring"><svg viewBox="0 0 60 60" width="56" height="56" style="transform:rotate(-90deg)"><circle cx="30" cy="30" r="26" fill="none" stroke="#f1f5f9" stroke-width="6"/><circle cx="30" cy="30" r="26" fill="none" stroke="#16a34a" stroke-width="6" stroke-linecap="round" stroke-dasharray="${(r.accuracy / 100) * circ} ${circ}"/></svg><b>${Math.round(r.accuracy)}%</b></div>
            <div><h5>Decision Accuracy</h5><p>${r.correct} correct out of ${r.totalDecisions}<br>total decisions</p></div>
          </div>
        </div>
        <div class="grid4">
          <div><p>${svg(ICON.trophy, 13, "#94a3b8")} Matches Officiated</p><b>${Number(u.matches_officiated) || 0}</b></div>
          <div><p>${svg(ICON.file, 13, "#94a3b8")} Total Decisions</p><b>${r.totalDecisions}</b></div>
          <div><p>${svg(ICON.trophy, 13, "#94a3b8")} Appeals Faced</p><b>${r.appealsFaced}</b></div>
          <div><p>${svg(ICON.minus, 13, "#94a3b8")} Undisputed Decisions</p><b>${r.undisputed}</b></div>
        </div>
      </div>
      <div class="card">
        <div class="sec"><div class="who top">${svg(ICON.umpire, 20)}<div><h3>Signals Given</h3><p>Total signals raised by the umpire during the matches.</p></div></div>
          <div class="chip"><p>Total Decisions</p><b>${r.totalDecisions}</b></div></div>
        <div class="bar tall">${r.signals.map((x, i) => (x.value > 0 ? `<i style="width:${(x.value / r.signalSum) * 100}%;background:${colors[i]};${i === 3 ? "color:#475569" : ""}">${x.value}</i>` : "")).join("")}</div>
        <div class="legend">${r.signals.map((x, i) => `<span><u style="background:${i === 3 ? "#94a3b8" : colors[i]}"></u>${esc(x.label)} <b>${pct(x.value, r.signalSum)}</b></span>`).join("")}</div>
      </div>
      <div class="card">
        <div class="who top">${svg(ICON.umpire, 20)}<div><h3>Review Outcomes</h3><p>Results after review by match referee and umpire committee.</p></div></div>
        <div class="grid2">${outcome("Match Referee", ICON.user, r.mr)}${outcome("Umpire Committee", ICON.users, r.committee)}</div>
      </div>`;
    }).join('<div class="pb"></div>');

    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Umpire Performance Report</title><style>
      *{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
      body{font-family:-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#0f172a;margin:0;padding:22px;font-size:12px}
      p{margin:0}.top{align-items:flex-start}
      .page-head{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:16px}
      .tile{width:42px;height:42px;border-radius:12px;background:#eef2ff;display:flex;align-items:center;justify-content:center}
      .who{display:flex;align-items:center;gap:12px}
      h1{font-size:18px;margin:0}.page-head p{color:#64748b;font-size:11px;margin-top:2px}
      .period{display:flex;align-items:center;gap:10px;border:1px solid #e2e8f0;border-radius:12px;padding:8px 14px}
      .period small{display:block;font-size:8px;letter-spacing:.06em;text-transform:uppercase;color:#64748b;font-weight:600}.period b{font-size:12px}
      .card{border:1px solid #e2e8f0;border-radius:16px;padding:18px;margin-bottom:14px;page-break-inside:avoid}
      .uhead{display:flex;justify-content:space-between;align-items:center;padding-bottom:14px;border-bottom:1px solid #f1f5f9}
      .avatar{width:52px;height:52px;border-radius:50%;background:#eef2ff;color:#6366f1;font-size:20px;font-weight:700;display:flex;align-items:center;justify-content:center}
      h2{font-size:18px;margin:0}.uhead p{color:#64748b;font-size:11px;margin-top:2px}
      .ring{position:relative;width:56px;height:56px}.ring b{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:11px}
      h5{margin:0;font-size:13px}.who h5+p{color:#64748b;font-size:11px;margin-top:3px}
      .grid4{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;padding-top:14px}
      .grid4 p{color:#64748b;font-size:10.5px;display:flex;align-items:center;gap:5px}.grid4 b{display:block;font-size:20px;margin-top:5px}
      .sec{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:14px}
      h3{margin:0;font-size:13px}.sec p,.who.top p{color:#64748b;font-size:11px;margin-top:2px}
      .chip{background:#eef2ff;border-radius:12px;padding:6px 12px;text-align:center}.chip p{font-size:8.5px;font-weight:600;color:#64748b;margin:0}.chip b{font-size:17px}
      .bar{display:flex;height:8px;border-radius:99px;overflow:hidden;background:#f1f5f9}.bar.tall{height:26px}
      .bar i{display:flex;align-items:center;justify-content:center;color:#fff;font-size:10.5px;font-style:normal;font-weight:600}
      .legend{display:flex;flex-wrap:wrap;gap:6px 24px;margin-top:10px;color:#475569;font-size:11px}
      u{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:5px}
      .grid2{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:14px}
      .obox{border:1px solid #e2e8f0;border-radius:12px;padding:14px}
      .otitle{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;font-size:12px}
      .otitle span{display:flex;align-items:center;gap:7px}.otitle em{font-style:normal;font-weight:500;color:#64748b;font-size:9.5px}
      .orow{display:flex;justify-content:space-between;margin-top:10px;font-size:11px;color:#475569}.orow em{font-style:normal;color:#94a3b8}
      .pb{page-break-after:always}
      @page{margin:10mm}
    </style></head><body>
      <div class="page-head">
        <div class="who"><div class="tile">${svg(ICON.umpire, 22)}</div>
          <div><h1>Umpire Performance Report</h1><p>Summary of decisions, signals and review outcomes for match officials.</p></div></div>
        ${reportPeriod ? `<div class="period">${svg(ICON.calendar, 20)}<div><small>Report Period</small><b>${esc(reportPeriod)}</b></div></div>` : ""}
      </div>
      ${cards}
    </body></html>`;

    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
    document.body.appendChild(frame);
    const doc = frame.contentWindow?.document;
    if (!doc || !frame.contentWindow) { frame.remove(); return; }
    doc.open();
    doc.write(html);
    doc.close();
    const w = frame.contentWindow;
    setTimeout(() => {
      w.focus();
      w.print();
      setTimeout(() => frame.remove(), 1000);
    }, 250);
  };

  const handleAddComment = async () => {
    if (!newComment.trim() || videoAppealId === null) return;

    try {
      setSubmittingComment(true);
      const appealId = videoAppealId;

      const res = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/appeal/${appealId}`, { credentials: 'include',
        method: "PATCH",
        headers: {

          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          commentor: currentUserName,
          comment: newComment.trim(),
        }),
      });

      const json = await res.json().catch(() => null);
      if (res.ok) {
        const newCommentEntry = {
          commentor: currentUserName,
          comment: newComment.trim(),
          created_at: new Date().toISOString(),
        };

        // Show the comment instantly, then reload from the server.
        setAppeals((prevAppeals) =>
          prevAppeals.map((item) =>
            item.appeal_id === appealId
              ? { ...item, comments: [...(Array.isArray(item.comments) ? item.comments : []), newCommentEntry] }
              : item
          )
        );

        setNewComment("");
        if (scoringTournamentId) fetchAppealData(scoringTournamentId);
      } else {
        alert(json?.message || "Failed to post comment");
      }
    } catch (err) {
      console.error("Error posting comment:", err);
    } finally {
      setSubmittingComment(false);
    }
  };

  const handleSubmitJudgement = async () => {
    if (!judgingAppeal || !judgementChoice) {
      setJudgementError("Please choose Correct or Incorrect.");
      return;
    }
    setSubmittingJudgement(true);
    setJudgementError("");
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/appeal/${judgingAppeal.appeal_id}`, { credentials: 'include',
        method: "PATCH",
        headers: {

          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          // Judgement only — no commentor/comment, so nothing is added to the appeal's comments.
          umpire_judgement: {
            judgement: judgementChoice,
            judgementor: currentUserName,
          },
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setJudgementError(friendlyError(json?.message || json?.error, "We couldn't save the judgement. Please try again.", res.status));
        return;
      }
      setJudgingAppeal(null);
      setJudgementChoice("");
      if (scoringTournamentId) fetchAppealData(scoringTournamentId);
    } catch (err) {
      console.error("Error posting umpire judgement:", err);
      setJudgementError(friendlyError("failed to fetch"));
    } finally {
      setSubmittingJudgement(false);
    }
  };

  // Final Decision is the backend's `final_decision` (e.g. "Out" / "Not Out"); the review outcome
  // (`decision`: Retained / Overturned / Umpire's Call) follows it after a "·", e.g. "Out · Retained".
  const finalDecisionText = (item: any): string =>
    [item.final_decision, item.decision].map((v) => String(v ?? "").trim()).filter(Boolean).join(" · ");
  const finalDecisionTone = (item: any) => {
    const v = String(item.final_decision ?? "").trim().toLowerCase();
    if (!v) return "slate";
    return /^not[\s_-]*out$/.test(v) ? "green" : "red";
  };

  const filteredAppeals = appeals.filter((item) => {
    const matchesMatch = matchFilter === "" || item.match_name?.toLowerCase().includes(matchFilter.toLowerCase());
    const matchesUmpire = umpireFilter === "" || item.umpire?.toLowerCase().includes(umpireFilter.toLowerCase());
    const matchesReferee = refereeFilter === "" || item.referee?.toLowerCase().includes(refereeFilter.toLowerCase());
    const matchesType = appealTypeFilter === "" || item.appeal_type?.toLowerCase().includes(appealTypeFilter.toLowerCase());
    const matchesDecision = decisionFilter === "" || item.decision === decisionFilter;
    const matchesInnings = inningsFilter === "" || String(item.innings) === inningsFilter;
    const matchesDrs = drsFilter === "" || (drsFilter === "yes" ? item.drs_referred === true : item.drs_referred !== true);
    const matchesMr = mrFilter === "" || String(item.mr_judgement || "").toLowerCase() === mrFilter.toLowerCase();
    return matchesMatch && matchesUmpire && matchesReferee && matchesType && matchesDecision && matchesInnings && matchesDrs && matchesMr;
  });

  // 100 appeals per page; filters always go back to page 1.
  useEffect(() => {
    setPage(1);
  }, [matchFilter, umpireFilter, refereeFilter, appealTypeFilter, decisionFilter, inningsFilter, drsFilter, mrFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredAppeals.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pagedAppeals = filteredAppeals.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  // Umpires whose name matches what was typed in the Umpire search.
  const matchedUmpires = umpireFilter.trim()
    ? umpirePerformance.filter((u) => String(u.name || "").toLowerCase().includes(umpireFilter.trim().toLowerCase()))
    : [];

  const videoAppeal = videoAppealId !== null ? appeals.find((a) => a.appeal_id === videoAppealId) : null;
  const judgementsAppeal = judgementsAppealId !== null ? appeals.find((a) => a.appeal_id === judgementsAppealId) : null;

  const openJudge = (item: any) => {
    setJudgingAppeal(item);
    setJudgementChoice("");
    setJudgementError("");
  };
  const openVideos = (item: any) => {
    const clips = getClips(item);
    setActiveClip((clips.all.find((c) => c.url) || clips.cams[0]).key);
    setNewComment("");
    setVideoAppealId(item.appeal_id);
  };

  // --- Cell pieces shared by the desktop table and the mobile cards ---
  const pill = "inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap";

  const renderMatch = (item: any) => {
    const [teamA, teamB] = String(item.match_name || "Match").split(/\s+vs\.?\s+/i);
    return (
      <div className="min-w-0">
        <p className="font-bold text-slate-900 leading-snug" title={item.match_name || undefined}>
          {shortTeamName(teamA)}
          {teamB && (
            <>
              {" "}<span className="text-slate-600 font-medium">vs</span> {shortTeamName(teamB)}
            </>
          )}
        </p>
        <p className="text-[11px] text-slate-600 mt-1">{ordinal(item.innings)} Innings</p>
        <p className="text-[11px] text-slate-600">
          Over {item.over_number || "0.0"}
          {String(item.over_number || "").includes(".") && <> · Ball {parseInt(String(item.over_number).split(".")[1], 10) || 1}</>}
        </p>
      </div>
    );
  };

  const renderAppealType = (item: any) => (
    <span className={`${pill} bg-slate-100 text-slate-600`}>{item.appeal_type || "Normal Ball"}</span>
  );

  const renderReview = (item: any) => {
    const mr = String(item.mr_judgement || "");
    const tone = finalDecisionTone(item);
    const decisionBox =
      tone === "red"
        ? { cls: "bg-red-50 text-red-700 border-red-200", icon: <XCircle className="w-4 h-4" /> }
        : tone === "green"
        ? { cls: "bg-emerald-50 text-emerald-700 border-emerald-200", icon: <CheckCircle2 className="w-4 h-4" /> }
        : { cls: "bg-slate-50 text-slate-700 border-slate-200", icon: <Clock className="w-4 h-4" /> };
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap gap-1.5">
          <span className={`${pill} ${item.drs_referred ? "bg-indigo-50 text-indigo-600" : "bg-slate-100 text-slate-700"}`}>
            DRS: {item.drs_referred ? "Yes" : "No"}
          </span>
          {mr && (
            <span className={`${pill} ${mr.toLowerCase() === "correct" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-600"}`}>
              MR Judgement: {mr}
            </span>
          )}
        </div>
        <div className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold ${decisionBox.cls}`}>
          {decisionBox.icon}
          Final decision: {finalDecisionText(item) || "Pending"}
        </div>
      </div>
    );
  };

  const renderDrs = (item: any) => (
    <span className={`${pill} ${item.drs_referred ? "bg-indigo-50 text-indigo-600" : "bg-slate-100 text-slate-600"}`}>
      {item.drs_referred ? ["Taken", drsReviewOutcome(item.decision)].filter(Boolean).join(" · ") : "Not Taken"}
    </span>
  );

  const renderDecision = (item: any) => {
    const tone = finalDecisionTone(item);
    const cls = tone === "red" ? "bg-red-50 text-red-700" : tone === "green" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600";
    return <span className={`${pill} ${cls}`}>{finalDecisionText(item) || "Pending"}</span>;
  };

  const renderOfficials = (item: any) => (
    <div className="space-y-2.5 text-xs">
      {[
        { role: "Umpire", name: item.umpire },
        { role: "Match Referee", name: item.referee },
      ].map((o) => (
        <div key={o.role} className="flex items-center gap-3">
          <span className="w-14 shrink-0 text-[11px] leading-tight text-slate-500">{o.role}</span>
          {o.name ? (
            <span className="flex items-center gap-2 min-w-0">
              <span className="w-6 h-6 shrink-0 rounded-full bg-slate-100 text-slate-600 text-[9px] font-bold flex items-center justify-center">
                {initials(o.name)}
              </span>
              <span className="font-medium text-slate-800 truncate">{o.name}</span>
            </span>
          ) : (
            <span className="text-slate-400">—</span>
          )}
        </div>
      ))}
    </div>
  );

  const renderVideosAndComments = (item: any) => {
    const videoCount = getClips(item).all.filter((c) => c.url).length;
    const commentCount = Array.isArray(item.comments) ? item.comments.length : 0;
    return (
      <button
        onClick={() => openVideos(item)}
        className="w-full max-w-[210px] flex items-center justify-between gap-3 px-3.5 py-2.5 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-left cursor-pointer transition-colors"
      >
        <div className="space-y-1.5">
          <p className="flex items-center gap-2 text-xs font-semibold text-slate-800">
            <Video className="w-3.5 h-3.5 text-slate-700" /> Videos ({videoCount})
          </p>
          <p className="flex items-center gap-2 text-xs font-semibold text-slate-800">
            <MessageSquare className="w-3.5 h-3.5 text-slate-700" /> Comments ({commentCount})
          </p>
        </div>
        <ChevronRight className="w-4 h-4 text-slate-600 shrink-0" />
      </button>
    );
  };

  const renderJudgements = (item: any) => {
    const count = allJudgements(item).length;
    return (
      <div className="space-y-2">
        <button
          onClick={() => setJudgementsAppealId(item.appeal_id)}
          className="w-full max-w-[190px] flex items-center justify-between gap-2 px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 cursor-pointer transition-colors"
        >
          <span className="flex items-center gap-2">
            <UmpireIcon className="w-4 h-4 text-slate-700" /> Judgements({count})
          </span>
          <ChevronRight className="w-4 h-4 text-slate-600" />
        </button>
        {canEditAppeal && (
        <button
          onClick={() => openJudge(item)}
          className="inline-flex items-center gap-1 px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-600 rounded-lg text-xs font-semibold cursor-pointer transition-colors"
        >
          <Plus className="w-3.5 h-3.5" /> Add Judgement
        </button>
        )}
      </div>
    );
  };

  return (
    <div className="max-w-[1600px] mx-auto p-4 sm:p-6 space-y-4 sm:space-y-6 bg-slate-50 min-h-screen">
      {/* Breadcrumb Navigation */}
      <div className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
        
        <button onClick={() => router.back()} className="text-slate-900 cursor-pointer" aria-label="Back">
          <ArrowLeft className="w-5 h-5" />
        </button>
        <span className="cursor-pointer hover:underline" onClick={() => router.push("/admin/tournament")}>Tournament</span>
        <ChevronRight className="w-4 h-4 text-slate-600" />
        <span className="cursor-pointer hover:underline" onClick={() => router.push(`/admin/tournament/${tournamentId}/matches`)}>Matches</span>
        <ChevronRight className="w-4 h-4 text-slate-600" />
        <span className="text-slate-900 font-medium">Appeal Analysis</span>
      </div>

      {/* Top Banner & Export Action */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-white p-4 rounded-xl border border-slate-200 shadow-xs items-center">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
          <div className="flex items-center gap-3 px-3 py-2 bg-slate-50 rounded-lg border border-slate-100 flex-1 min-w-0">
            
            <div>
              <p className="text-xs text-slate-600 font-medium">Tournament</p>
              <p className="text-sm font-bold text-slate-800 truncate max-w-full">
                {tournamentName ? decodeURIComponent(tournamentName) : tournamentId}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3 px-3 py-2 bg-slate-50 rounded-lg border border-slate-100 flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-600" />
            <div>
              <div className="relative flex items-center mt-0.5">
                <input 
                  type="text" 
                  placeholder="Search Match" 
                  value={matchFilter}
                  onChange={(e) => setMatchFilter(e.target.value)}
                  className="w-full px-2 py-1 text-sm font-bold text-slate-800 bg-transparent focus:outline-none focus:border-slate-800"
                />
              </div>
            </div>
          </div>
        </div>
        <div className="flex md:justify-end gap-3">
          <button
            onClick={handleExport}
            disabled={exporting || !tournamentId || loading || appeals.length === 0}
            title={!loading && appeals.length === 0 ? 'No appeals to export' : undefined}
            className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-sm font-semibold flex items-center gap-2 transition-all shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {exporting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Exporting...
              </>
            ) : (
              <>
                <FileSpreadsheet className="w-4 h-4" />
                Export Google Sheet
              </>
            )}
          </button>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Umpire Filter */}
        <div className="min-w-0">
          <label className="block text-xs font-medium text-slate-700 mb-1">Umpire</label>
          <div className="relative flex items-center">
            <Search className="w-4 h-4 text-slate-600 absolute left-3" />
            <input 
              type="text" 
              placeholder="Search Umpire" 
              value={umpireFilter}
              onChange={(e) => setUmpireFilter(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none text-black"
            />
          </div>
        </div>

        {/* Referee Filter */}
        <div className="min-w-0">
          <label className="block text-xs font-medium text-slate-700 mb-1">Referee</label>
          <div className="relative flex items-center">
            <Search className="w-4 h-4 text-slate-600 absolute left-3" />
            <input 
              type="text" 
              placeholder="Search Referee" 
              value={refereeFilter}
              onChange={(e) => setRefereeFilter(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none text-black"
            />
          </div>
        </div>

        {/* Appeal Type Filter */}
        <div className="min-w-0">
          <label className="block text-xs font-medium text-slate-700 mb-1">Appeal Type</label>
          <div className="relative flex items-center">
            <Search className="w-4 h-4 text-slate-600 absolute left-3" />
            <input 
              type="text" 
              placeholder="e.g. Normal Ball" 
              value={appealTypeFilter}
              onChange={(e) => setAppealTypeFilter(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none text-black"
            />
          </div>
        </div>

        {/* Decision Filter (Dropdown) */}
        <div className="min-w-0">
          <label className="block text-xs font-medium text-slate-700 mb-1">Decision</label>
          <FilterDropdown value={decisionFilter} options={DECISION_OPTIONS} onChange={setDecisionFilter} />
        </div>

        {/* Innings Filter (Dropdown) */}
        <div className="min-w-0">
          <label className="block text-xs font-medium text-slate-700 mb-1">Innings</label>
          <FilterDropdown value={inningsFilter} options={INNINGS_OPTIONS} onChange={setInningsFilter} />
        </div>

        {/* DRS Referred Filter */}
        <div className="min-w-0">
          <label className="block text-xs font-medium text-slate-700 mb-1">DRS Referred</label>
          <FilterDropdown value={drsFilter} options={DRS_OPTIONS} onChange={setDrsFilter} />
        </div>

        {/* MR Judgement Filter */}
        <div className="min-w-0">
          <label className="block text-xs font-medium text-slate-700 mb-1">MR Judgement</label>
          <FilterDropdown value={mrFilter} options={MR_OPTIONS} onChange={setMrFilter} />
        </div>

        {/* Umpire Report — always visible, enabled once the Umpire search matches someone */}
        <div className="min-w-0">
          <label className="block text-xs font-medium text-transparent mb-1 select-none" aria-hidden="true">Report</label>
          <button
            onClick={() => setShowUmpireReport(true)}
            disabled={matchedUmpires.length === 0}
            title={matchedUmpires.length === 0 ? "Search an umpire's name to view their report" : undefined}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-sm font-semibold cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-slate-900"
          >
            <UmpireIcon className="w-4 h-4" />
            Umpire Report{matchedUmpires.length > 1 ? ` (${matchedUmpires.length})` : ""}
          </button>
        </div>
      </div>

      {/* Appeals Data Table (desktop) / cards (mobile & tablet) */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center p-12 text-slate-600 gap-2">
            <Loader2 className="w-5 h-5 animate-spin" />
            <span>Loading appeals data...</span>
          </div>
        ) : loadError ? (
          <div className="flex flex-col items-center justify-center p-12 text-slate-700 gap-3">
            <p className="text-sm font-medium text-red-600">{loadError}</p>
            <button
              onClick={loadTournamentAndAppeals}
              className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-semibold cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : filteredAppeals.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-12 text-slate-600 gap-2">
            <MessageSquare className="w-8 h-8 text-slate-400" />
            <p className="text-sm font-medium">No appeal records found</p>
          </div>
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full min-w-[1150px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50/70">
                    <th className="py-4 pl-6 pr-3">Match</th>
                    <th className="py-4 px-3 text-center">Appeal</th>
                    <th className="py-4 px-3 text-center">DRS</th>
                    <th className="py-4 px-3 text-center">Final Decision</th>
                    <th className="py-4 px-3 text-center">Officials</th>
                    <th className="py-4 px-3 text-center">Cameras &amp; Comments</th>
                    <th className="py-4 pl-3 pr-6 text-center"> Judgement</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm text-slate-700">
                  {pagedAppeals.map((item) => (
                    <tr key={item.appeal_id} className="hover:bg-slate-50/60 transition-colors align-middle">
                      <td className="py-5 pl-6 pr-3">{renderMatch(item)}</td>
                      <td className="py-5 px-3 text-center">{renderAppealType(item)}</td>
                      <td className="py-5 px-3 text-center">{renderDrs(item)}</td>
                      <td className="py-5 px-3 text-center">{renderDecision(item)}</td>
                      <td className="py-5 px-3"><div className="flex justify-center">{renderOfficials(item)}</div></td>
                      <td className="py-5 px-3"><div className="flex justify-center">{renderVideosAndComments(item)}</div></td>
                      <td className="py-5 pl-3 pr-6"><div className="flex justify-center">{renderJudgements(item)}</div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile & tablet cards */}
            <div className="lg:hidden divide-y divide-slate-100">
              {pagedAppeals.map((item) => (
                <div key={item.appeal_id} className="p-4 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    {renderMatch(item)}
                    <div className="shrink-0">{renderAppealType(item)}</div>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-slate-600 uppercase mb-1.5">DRS Review &amp; Final Decision</p>
                    {renderReview(item)}
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-slate-600 uppercase mb-1.5">Officials</p>
                    {renderOfficials(item)}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <p className="text-[10px] font-bold text-slate-600 uppercase mb-1.5">Cameras &amp; Comments</p>
                      {renderVideosAndComments(item)}
                    </div>
                    <div>
                      <p className="text-[10px] font-bold text-slate-600 uppercase mb-1.5">Name Only Judgement</p>
                      {renderJudgements(item)}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Pagination — 100 appeals per page */}
            {totalPages > 1 && (
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-4 sm:px-6 py-4 border-t border-slate-100 bg-slate-50/50">
                <p className="text-xs text-slate-700">
                  Showing {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, filteredAppeals.length)} of {filteredAppeals.length} appeals
                </p>
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  <button
                    disabled={currentPage === 1}
                    onClick={() => setPage(currentPage - 1)}
                    className="px-3 py-1.5 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                  >
                    Back
                  </button>
                  {Array.from({ length: totalPages }, (_, i) => i + 1).map((n) => (
                    <button
                      key={n}
                      onClick={() => setPage(n)}
                      className={`w-8 h-8 text-xs font-semibold rounded-lg cursor-pointer ${
                        n === currentPage ? "bg-slate-900 text-white" : "text-slate-600 bg-white border border-slate-200 hover:bg-slate-100"
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                  <button
                    disabled={currentPage === totalPages}
                    onClick={() => setPage(currentPage + 1)}
                    className="px-3 py-1.5 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Umpire performance report */}
      {showUmpireReport && matchedUmpires.length > 0 && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex overflow-y-auto p-3 sm:p-4">
          <div className="bg-white w-full max-w-3xl rounded-3xl shadow-2xl border border-slate-200 m-auto overflow-hidden">
            <div className="flex items-start justify-between gap-3 px-5 sm:px-8 pt-6 pb-4">
              <div className="flex items-start gap-3 min-w-0">
                <span className="w-11 h-11 rounded-xl bg-indigo-50 text-indigo-500 flex items-center justify-center shrink-0">
                  <UmpireIcon className="w-5 h-5" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-lg font-bold text-slate-900">Umpire Performance Report</h3>
                  <p className="text-xs text-slate-600 mt-0.5">Summary of decisions, signals and review outcomes for match officials.</p>
                </div>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                {reportPeriod && (
                  <div className="hidden sm:flex items-center gap-2.5 border border-slate-200 rounded-xl px-3.5 py-2">
                    <CalendarDays className="w-5 h-5 text-indigo-500" />
                    <div>
                      <p className="text-[9px] font-semibold uppercase tracking-wide text-slate-500">Report Period</p>
                      <p className="text-xs font-bold text-slate-900">{reportPeriod}</p>
                    </div>
                  </div>
                )}
                <button
                  onClick={() => setShowUmpireReport(false)}
                  className="p-1.5 rounded-full text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                  aria-label="Close"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="max-h-[65vh] overflow-y-auto px-5 sm:px-8 pb-2 space-y-4">
              {matchedUmpires.map((u: any, i: number) => {
                const r = umpireReportStats(u);
                const circ = 2 * Math.PI * 26;
                const top = [
                  { label: "Matches Officiated", value: Number(u.matches_officiated) || 0, icon: <Trophy className="w-3.5 h-3.5" /> },
                  { label: "Total Decisions", value: r.totalDecisions, icon: <FileText className="w-3.5 h-3.5" /> },
                  { label: "Appeals Faced", value: r.appealsFaced, icon: <Trophy className="w-3.5 h-3.5" /> },
                  { label: "Undisputed Decisions", value: r.undisputed, icon: <MinusCircle className="w-3.5 h-3.5" /> },
                ];
                const outcomes = [
                  { title: "Match Referee", icon: <UserRound className="w-4 h-4 text-indigo-500" />, v: r.mr },
                  { title: "Umpire Committee", icon: <Users className="w-4 h-4 text-indigo-500" />, v: r.committee },
                ];
                return (
                  <div key={`${u.name}-${i}`} className="space-y-4">
                    <div className="border border-slate-200 rounded-2xl p-5">
                      <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100">
                        <div className="flex items-center gap-4 min-w-0">
                          <span className="w-14 h-14 shrink-0 rounded-full bg-indigo-50 text-indigo-500 text-xl font-bold flex items-center justify-center">
                            {String(u.name || "?").trim().charAt(0).toUpperCase()}
                          </span>
                          <div className="min-w-0">
                            <p className="text-lg font-bold text-slate-900 truncate">{u.name}</p>
                            <p className="text-xs text-slate-600">{u.role || "Umpire"}</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <div className="relative w-14 h-14">
                            <svg viewBox="0 0 60 60" className="w-14 h-14 -rotate-90">
                              <circle cx="30" cy="30" r="26" fill="none" stroke="#f1f5f9" strokeWidth="6" />
                              <circle cx="30" cy="30" r="26" fill="none" stroke="#16a34a" strokeWidth="6" strokeLinecap="round"
                                strokeDasharray={`${(r.accuracy / 100) * circ} ${circ}`} />
                            </svg>
                            <span className="absolute inset-0 flex items-center justify-center text-[11px] font-bold text-slate-900">{Math.round(r.accuracy)}%</span>
                          </div>
                          <div className="hidden sm:block">
                            <p className="text-sm font-bold text-slate-900">Decision Accuracy</p>
                            <p className="text-xs text-slate-500 max-w-[130px]">{r.correct} correct out of {r.totalDecisions} total decisions</p>
                          </div>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4">
                        {top.map((st) => (
                          <div key={st.label}>
                            <p className="flex items-center gap-1.5 text-[11px] text-slate-500">{st.icon}{st.label}</p>
                            <p className="text-xl font-bold text-slate-900 mt-1">{st.value}</p>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="border border-slate-200 rounded-2xl p-5">
                      <div className="flex items-start justify-between gap-3 mb-4">
                        <div className="flex items-start gap-3">
                          <UmpireIcon className="w-5 h-5 text-indigo-500 mt-0.5" />
                          <div>
                            <p className="text-sm font-bold text-slate-900">Signals Given</p>
                            <p className="text-xs text-slate-500">Total signals raised by the umpire during the matches.</p>
                          </div>
                        </div>
                        <div className="shrink-0 flex gap-2">
                          <div className="rounded-xl bg-indigo-50 px-3 py-1.5 text-center">
                            <p className="text-[9px] font-semibold text-slate-500">Total Decisions</p>
                            <p className="text-lg font-bold text-slate-900 leading-tight">{r.totalDecisions}</p>
                          </div>
                        </div>
                      </div>
                      <div className="flex h-7 rounded-full overflow-hidden bg-slate-100">
                        {r.signals.filter((x) => x.value > 0).map((x) => (
                          <div key={x.label} className={`${x.bar} ${x.text} flex items-center justify-center text-[11px] font-semibold`} style={{ width: `${(x.value / r.totalSignals) * 100}%` }}>
                            {x.value}
                          </div>
                        ))}
                      </div>
                      <div className="flex flex-wrap gap-x-6 gap-y-1.5 mt-3 text-xs text-slate-600">
                        {r.signals.map((x) => (
                          <span key={x.label} className="flex items-center gap-1.5"><span className={`w-2 h-2 rounded-full ${x.dot}`} />{x.label}{r.signalSum > 0 && <b className="text-slate-900">{Math.round((x.value / r.signalSum) * 100)}%</b>}</span>
                        ))}
                      </div>
                    </div>

                    <div className="border border-slate-200 rounded-2xl p-5">
                      <div className="flex items-start gap-3 mb-4">
                        <UmpireIcon className="w-5 h-5 text-indigo-500 mt-0.5" />
                        <div>
                          <p className="text-sm font-bold text-slate-900">Review Outcomes</p>
                          <p className="text-xs text-slate-500">Results after review by match referee and umpire committee.</p>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        {outcomes.map((o) => {
                          const total = o.v.correct + o.v.incorrect;
                          return (
                            <div key={o.title} className="border border-slate-200 rounded-xl p-4">
                              <div className="flex items-center justify-between gap-2 mb-3">
                                <p className="flex items-center gap-2 text-sm font-medium text-slate-900">{o.icon}{o.title}</p>
                                <span className="text-sm font-bold text-slate-900">
                                  {total > 0 ? `${Math.round((o.v.correct / total) * 100)}%` : "—"}
                                  <span className="ml-1 text-[10px] font-medium text-slate-500">correct</span>
                                </span>
                              </div>
                              <div className="flex h-2 rounded-full overflow-hidden bg-slate-100 mb-3">
                                {total > 0 && (
                                  <>
                                    <div className="bg-emerald-500" style={{ width: `${(o.v.correct / total) * 100}%` }} />
                                    <div className="bg-red-500" style={{ width: `${(o.v.incorrect / total) * 100}%` }} />
                                  </>
                                )}
                              </div>
                              <div className="flex items-center justify-between text-xs text-slate-600">
                                <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-emerald-500" />Correct <b className="text-slate-900">{o.v.correct}</b>{total > 0 && <span className="text-slate-500">({Math.round((o.v.correct / total) * 100)}%)</span>}</span>
                                <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-red-500" />Incorrect <b className="text-slate-900">{o.v.incorrect}</b>{total > 0 && <span className="text-slate-500">({Math.round((o.v.incorrect / total) * 100)}%)</span>}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex justify-end gap-3 px-5 sm:px-8 py-5">
              <button
                onClick={() => setShowUmpireReport(false)}
                className="px-6 py-2.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-900 text-sm font-semibold rounded-xl cursor-pointer transition-colors"
              >
                Close
              </button>
              <button
                onClick={exportUmpireReport}
                className="inline-flex items-center gap-2 px-6 py-2.5 bg-[#0F1117] hover:bg-slate-800 text-white text-sm font-semibold rounded-xl cursor-pointer transition-colors"
              >
                <Download className="w-4 h-4" /> Export Report
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Umpire Judgements list popup */}
      {judgementsAppeal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex overflow-y-auto p-3 sm:p-4">
          <div className="bg-white w-full max-w-2xl rounded-2xl shadow-2xl border border-slate-200 m-auto overflow-hidden">
            <div className="flex items-start justify-between gap-3 px-5 sm:px-6 py-4 border-b border-slate-100">
              <div className="flex items-start gap-3">
                <span className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                  <UmpireIcon className="w-4.5 h-4.5" />
                </span>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Judgements</h3>
                  <p className="text-xs text-slate-700 mt-0.5">View and manage official adjudications for this protocol incident.</p>
                </div>
              </div>
              <button
                onClick={() => setJudgementsAppealId(null)}
                className="p-1.5 rounded-full text-slate-600 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="max-h-[55vh] overflow-y-auto divide-y divide-slate-100">
              {allJudgements(judgementsAppeal).length === 0 ? (
                <p className="px-6 py-10 text-center text-sm text-slate-600 italic">No judgements recorded yet.</p>
              ) : (
                allJudgements(judgementsAppeal).map((j, i) => {
                  const correct = j.judgement.toLowerCase() === "correct";
                  return (
                    <div key={i} className="flex items-center justify-between gap-3 px-5 sm:px-6 py-3.5">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className={`w-9 h-9 shrink-0 rounded-full text-xs font-bold flex items-center justify-center ${correct ? "bg-indigo-50 text-indigo-600" : "bg-rose-50 text-rose-600"}`}>
                          {initials(j.name)}
                        </span>
                        <div className="min-w-0">
                          <p className="flex items-center gap-2 min-w-0">
                            <span className="text-sm font-semibold text-slate-900 truncate">{j.name}</span>
                            <span className="shrink-0 px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-600 text-[10px] font-medium">{j.role}</span>
                          </p>
                          {j.created_at && <p className="text-[11px] text-slate-600">Submitted {formatWhen(j.created_at)}</p>}
                        </div>
                      </div>
                      <span className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-xs font-semibold ${correct ? "bg-emerald-50 text-emerald-600 border-emerald-200" : "bg-red-50 text-red-600 border-red-200"}`}>
                        {correct ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                        {j.judgement}
                      </span>
                    </div>
                  );
                })
              )}
            </div>

            <div className="px-5 sm:px-6 py-3.5 border-t border-slate-100 bg-slate-50/60">
              <button
                onClick={() => openJudge(judgementsAppeal)}
                className="inline-flex items-center gap-1 px-3.5 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-600 rounded-lg text-xs font-semibold cursor-pointer transition-colors"
              >
                <Plus className="w-3.5 h-3.5" /> Add Judgement
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Judgement popup */}
      {judgingAppeal && (
        <div className="fixed inset-0 z-[60] bg-slate-900/60 backdrop-blur-xs flex overflow-y-auto p-3 sm:p-4">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-slate-200 m-auto overflow-hidden">
            <div className="flex items-start justify-between gap-3 px-5 sm:px-6 py-4 border-b border-slate-100">
              <div className="flex items-start gap-3">
                <span className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                  <UmpireIcon className="w-4.5 h-4.5" />
                </span>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Add Judgement</h3>
                  <p className="text-xs text-slate-700 mt-0.5">
                    {judgingAppeal.match_name} · Over {judgingAppeal.over_number} · {judgingAppeal.appeal_type}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setJudgingAppeal(null)}
                className="p-1.5 rounded-full text-slate-600 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-5 sm:px-6 py-5">
              <div className="grid grid-cols-2 gap-3">
                {(["Correct", "Incorrect"] as const).map((opt) => {
                  const active = judgementChoice === opt;
                  const good = opt === "Correct";
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => { setJudgementChoice(opt); setJudgementError(""); }}
                      className={`inline-flex items-center justify-center gap-1.5 py-3 rounded-xl border text-sm font-bold transition-all cursor-pointer ${
                        active
                          ? good
                            ? "bg-emerald-600 border-emerald-600 text-white shadow-md"
                            : "bg-red-600 border-red-600 text-white shadow-md"
                          : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      {good ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                      {opt}
                    </button>
                  );
                })}
              </div>

              <p className="text-[11px] text-slate-700 mt-4">
                Judged by <span className="font-semibold text-slate-700">{currentUserName}</span>
              </p>

              {judgementError && (
                <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{judgementError}</div>
              )}
            </div>

            <div className="flex flex-col-reverse sm:flex-row gap-3 px-5 sm:px-6 py-4 border-t border-slate-100 bg-slate-50/60">
              <button
                onClick={() => setJudgingAppeal(null)}
                disabled={submittingJudgement}
                className="flex-1 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleSubmitJudgement}
                disabled={submittingJudgement || !judgementChoice}
                className="flex-1 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold disabled:opacity-50 cursor-pointer"
              >
                {submittingJudgement ? "Saving..." : "Submit Judgement"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Videos (six cameras + appeal clips) & comments popup — dark, compact */}
      {videoAppeal && (() => {
        const clips = getClips(videoAppeal);
        const active = clips.all.find((c) => c.key === activeClip) || clips.cams[0];
        const comments: any[] = Array.isArray(videoAppeal.comments) ? videoAppeal.comments : [];
        const clipButton = (c: { key: string; label: string; url: string }) => (
          <button
            key={c.key}
            onClick={() => setActiveClip(c.key)}
            className={`shrink-0 w-28 lg:w-full flex items-center gap-2 px-2.5 py-2 text-left rounded-lg border transition-all cursor-pointer ${
              active.key === c.key
                ? "bg-slate-700 border-indigo-400 ring-1 ring-indigo-400/40"
                : "bg-slate-800 border-slate-700 hover:border-slate-500"
            }`}
          >
            <span className={`w-6 h-6 shrink-0 rounded-full bg-slate-900 flex items-center justify-center ${c.url ? "text-slate-100" : "text-slate-600"}`}>
              <Play className="w-3 h-3 fill-current" />
            </span>
            <span className={`text-[11px] font-bold truncate ${c.url ? "text-slate-100" : "text-slate-500"}`}>{c.label}</span>
          </button>
        );
        return (
          <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex overflow-y-auto p-2 sm:p-4">
            <div className="bg-slate-900 w-full max-w-5xl rounded-2xl shadow-2xl border border-slate-700 m-auto p-2.5 sm:p-3 space-y-2.5">
              <div className="grid grid-cols-1 lg:grid-cols-[1fr_160px] gap-2.5">
                <div className="relative bg-black rounded-xl overflow-hidden aspect-video max-h-[52vh] w-full flex items-center justify-center">
                  <div className="absolute top-2.5 left-2.5 z-10 bg-white/20 backdrop-blur px-3 py-1 rounded-lg text-white text-xs font-bold">
                    Over - {videoAppeal.over_number}
                  </div>
                  <div className="absolute bottom-2.5 left-2.5 z-10 bg-black/60 px-2 py-0.5 rounded-md text-white text-[10px] font-semibold pointer-events-none">
                    {active.label}
                  </div>
                  <button
                    onClick={() => setVideoAppealId(null)}
                    className="absolute top-2.5 right-2.5 z-10 p-1.5 bg-black/60 text-white rounded-full cursor-pointer hover:bg-black"
                    aria-label="Close"
                  >
                    <X className="w-4 h-4" />
                  </button>
                  {active.url ? (
                    <video key={active.url} controls autoPlay preload="auto" className="w-full h-full object-contain">
                      <source src={active.url} type="video/mp4" />
                      Your browser does not support the video tag.
                    </video>
                  ) : (
                    <div className="flex flex-col items-center justify-center text-slate-500 gap-1.5">
                      <Play className="w-9 h-9 text-slate-600" />
                      <p className="text-[11px]">No video available for {active.label}</p>
                    </div>
                  )}
                </div>

                <div className="flex lg:flex-col gap-1.5 overflow-x-auto lg:overflow-y-auto lg:max-h-[52vh] pb-1 lg:pb-0 [scrollbar-width:thin]">
                  {clips.cams.map(clipButton)}
                  {clips.appeal.length > 0 && (
                    <>
                      <p className="hidden lg:block text-[10px] font-bold text-slate-500 uppercase tracking-wider pt-1">Appeal Video</p>
                      {clips.appeal.map(clipButton)}
                    </>
                  )}
                </div>
              </div>

              <div className="bg-slate-800/70 border border-slate-700 rounded-xl overflow-hidden">
                <h3 className="px-4 py-2 text-sm font-bold text-slate-100 border-b border-slate-700">Comments ({comments.length})</h3>
                <div className="max-h-[170px] overflow-y-auto divide-y divide-slate-700/60 px-4 [scrollbar-width:thin]">
                  {comments.length === 0 ? (
                    <p className="py-3 text-xs text-slate-500 italic">No comments yet. Be the first to write one!</p>
                  ) : (
                    comments.map((c: any, i: number) => {
                      const when = c.created_at ? new Date(c.created_at) : null;
                      const validWhen = when && !Number.isNaN(when.getTime()) ? when : null;
                      return (
                        <div key={i} className="py-2 flex items-start gap-2.5">
                          <span className={`w-7 h-7 shrink-0 rounded-full text-white text-xs font-bold flex items-center justify-center ${AVATAR_COLORS[i % AVATAR_COLORS.length]}`}>
                            {c.commentor ? c.commentor.charAt(0).toUpperCase() : "U"}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                              <span className="text-xs font-bold text-slate-100">{c.commentor || "Unknown"}</span>
                              <span className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                                <Calendar className="w-3 h-3" />
                                {validWhen ? formatWhen(validWhen.toISOString()).split(",")[0] : "Just now"}
                              </span>
                              <span className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                                <Clock className="w-3 h-3" />
                                {validWhen ? validWhen.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-300 mt-0.5 break-words">{c.comment}</p>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
                {canCommentAppeal && (
                <div className="p-2 border-t border-slate-700">
                  <div className="flex items-center gap-2 bg-slate-900 border border-slate-700 rounded-lg px-3">
                    <input
                      type="text"
                      placeholder="Write Comment Here"
                      value={newComment}
                      onChange={(e) => setNewComment(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && handleAddComment()}
                      className="flex-1 bg-transparent py-2 text-xs focus:outline-none text-slate-100 placeholder:text-slate-500"
                    />
                    <button
                      onClick={handleAddComment}
                      disabled={submittingComment || !newComment.trim()}
                      className="p-1.5 text-indigo-400 hover:text-indigo-300 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                      aria-label="Send comment"
                    >
                      {submittingComment ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}