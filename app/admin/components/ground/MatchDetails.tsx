
 "use client";

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Search, ChevronDown, ChevronUp, Volleyball, RefreshCwIcon, UserCheck, ChevronLeft, X, MessageSquare, ShieldAlert, Trash2, Video, Edit2, User, Check, Play, Loader2 } from 'lucide-react';
import Link from 'next/link';

// Import all separate modal components
import { AddCommentModal, MrJudgementModal } from '../RefreeModals/AddComments';
import { decisionLabel } from '../../utils/appealDecision';
import { RefereeActionModal } from '../RefreeModals/ActionModals'; // <-- Import the 5-tab referee action modal
import { ScorecardView } from './ScorecardView';
import { WagonWheelModal } from './WagonWheelModal';
import { toScorecardArray, scorecardExtras as readScorecardExtras } from '@/lib/scorecardResponse';
import { buildWagonWheelDataFromApiResponse, WagonWheelApiResponse, WagonWheelData } from '@/lib/sampleWagonWheel';
import { usePermissions } from '../../hooks/usePermissions';
import { PERM } from '../../access/accessMap';

interface MatchAnalysisProps {
  matchId: string;
  externalActiveTab?: 'details' | 'referee' | 'scorecard';
  onTabChange?: (tab: 'details' | 'referee' | 'scorecard') => void;
  // The scorecard response carries no status field of its own — the Matches
  // list already knows the live match's status (from the fixture's nested
  // `match.status`), so it's passed through here instead of guessed at.
  initialStatus?: string;
}

interface Appeal {
  id: number;
  ball_id: number;
  appeal_type: string;
  over_number: string;
  innings: number;
  is_superover?: boolean;
  superover_number?: number;
  status: string;
  metadata?: {
    umpire?: string;
  };
}

interface AppealData {
  match_id: string;
  innings: number;
  main_match_appeals: Appeal[]; 
  superover_appeals: Appeal[];
  count: number;
}

interface ActiveFilter {
  id: string;
  category: 'ball' | 'appeal' | 'batsman' | 'moment';
  label: string;
}

interface CocCaseVideo {
  id: number;
  tag: string;
  upload_status: string;
  video_id: Record<string, string>;
  url: Record<string, string>;
  uploaded_at: string | null;
}

interface CocCase {
  id: number;
  ball_id: number;
  match_id: string;
  team: string | null;
  player: string | null;
  incident_category: string | null;
  offence_level: string | null;
  description: string | null;
  created_at: string;
  updated_at: string;
  
over_number?: string;
  videos?: CocCaseVideo[];
}

// One playable clip, flattened out of a CoC case's video records
// (a record can hold multiple camera angles, e.g. video1 + video2).
interface FlattenedCocClip {
  key: string;
  tag: string;
  clipLabel: string;
  url: string;
  uploadStatus: string;
  uploadedAt: string | null;
}

const flattenCocVideos = (videos: CocCaseVideo[] | undefined): FlattenedCocClip[] => {
  if (!videos || videos.length === 0) return [];
  const clips: FlattenedCocClip[] = [];
  videos.forEach((record) => {
    const clipKeys = Object.keys(record.url || {});
    clipKeys.forEach((clipKey) => {
      clips.push({
        key: `${record.id}-${clipKey}`,
        tag: record.tag,
        clipLabel: clipKey,
        url: record.url[clipKey],
        uploadStatus: record.upload_status,
        uploadedAt: record.uploaded_at,
      });
    });
  });
  return clips;
};

// One row of GET /matches/:id/suspect.
interface SuspectEntry {
  over: string;
  over_number?: number;
  ball_number: number;
  suspect: string;
  video: unknown[];
}

// The suspect endpoint's `video` list: strings (urls), CoC-style records ({ url: { video1: url } })
// or records with a single url — all become playable clips.
const flattenSuspectVideos = (videos: unknown[] | undefined, defaultTag = 'suspect'): FlattenedCocClip[] => {
  if (!Array.isArray(videos)) return [];
  const clips: FlattenedCocClip[] = [];
  videos.forEach((v: any, i) => {
    if (typeof v === 'string') {
      clips.push({ key: `s-${i}`, tag: defaultTag, clipLabel: `video${clips.length + 1}`, url: v, uploadStatus: 'uploaded', uploadedAt: null });
    } else if (v && typeof v === 'object') {
      if (v.url && typeof v.url === 'object') {
        Object.keys(v.url).forEach((clipKey) => {
          clips.push({ key: `s-${v.id ?? i}-${clipKey}`, tag: v.tag || defaultTag, clipLabel: clipKey, url: v.url[clipKey], uploadStatus: v.upload_status || 'uploaded', uploadedAt: v.uploaded_at ?? null });
        });
      } else if (typeof v.url === 'string') {
        clips.push({ key: `s-${v.id ?? i}`, tag: v.tag || defaultTag, clipLabel: v.clipLabel || `video${clips.length + 1}`, url: v.url, uploadStatus: v.upload_status || 'uploaded', uploadedAt: v.uploaded_at ?? null });
      }
    }
  });
  return clips.filter((c) => !!c.url);
};

// One row of GET /matches/:id/celebrations. The key-moment text may come back as a string or a list,
// under a few plausible names — read whichever is present.
interface KeyMomentEntry {
  over?: string;
  over_number?: number;
  ball_number?: number;
  celebration?: string | string[];
  celebrations?: string | string[];
  key_moment?: string | string[];
  video?: unknown[];
  videos?: unknown[];
}

const keyMomentLabel = (item: KeyMomentEntry): string => {
  const raw = item.celebration ?? item.celebrations ?? item.key_moment;
  return Array.isArray(raw) ? raw.join(', ') : String(raw ?? '');
};

const titleCaseSuspect = (value: string) =>
  String(value || '').replace(/[_-]+/g, ' ').trim().split(/\s+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');

const MatchAnalysis: React.FC<MatchAnalysisProps> = ({ matchId, externalActiveTab, onTabChange, initialStatus }) => {
  // The Referee's comment/judgement tools on a ball: only for roles that hold the referee permission (read-only users just see the results).
  const { can } = usePermissions();
  const canMrTools = can(PERM.mrJudgementSet);
  const [internalTab, setInternalTab] = useState<'details' | 'referee' | 'scorecard'>('details');
  const activeTab = externalActiveTab !== undefined ? externalActiveTab : internalTab;
  const setActiveTab = (tab: 'details' | 'referee' | 'scorecard') => {
    if (onTabChange) {
      onTabChange(tab);
    }
    setInternalTab(tab);
  };

  const [isViewMore, setIsViewMore] = useState(false);
  const [activeInnings, setActiveInnings] = useState<'1st' | '2nd'>('1st');
  const [scorecard, setScorecard] = useState<any>(null);
  // Core match record (match_type, current_inning) — decides between the limited-overs and Test scorecard layouts.
  const [matchMeta, setMatchMeta] = useState<any>(null);
  // Pitch number / dimension sit beside the scorecards in the scorecard response; the ground record
  // (capacity, number of pitches, boundaries) comes from the ground this match belongs to.
  const [scorecardExtras, setScorecardExtras] = useState<{ pitch_no?: unknown; dimension?: unknown }>({});
  const [matchGround, setMatchGround] = useState<any>(null);
  const [superOvers, setSuperOvers] = useState<any[]>([]);
  const [appeals, setAppeals] = useState<AppealData | null>(null);
  const [inningBalls, setInningBalls] = useState<any[]>([]);
  const [superoverBalls, setSuperoverBalls] = useState<any[]>([]);
  const [selectedBallData, setSelectedBallData] = useState<any>(null);
  // Hover card over a timeline ball: appeal + referee comment/judgement, positioned from the ball's screen rect.
  const [ballTip, setBallTip] = useState<{ ball: any; appeal?: Appeal; x: number; y: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [playerSearchTerm, setPlayerSearchTerm] = useState("");
  const [celebrationSearch, setCelebrationSearch] = useState("");

  // Batsman Filter State
  const [selectedBatsman, setSelectedBatsman] = useState<string>("");
  const [isBatsmanDropdownOpen, setIsBatsmanDropdownOpen] = useState<boolean>(false);
  const batsmanDropdownRef = useRef<HTMLDivElement>(null);
  const [isWagonWheelOpen, setIsWagonWheelOpen] = useState<boolean>(false);
  const [isWagonWheelLoading, setIsWagonWheelLoading] = useState<boolean>(false);
  const [wagonWheelData, setWagonWheelData] = useState<WagonWheelData | null>(null);
  const [wagonWheelError, setWagonWheelError] = useState<string>("");
  // Not an error: the batsman simply has no balls with a field position, so there's nothing to draw.
  const [wagonWheelNotice, setWagonWheelNotice] = useState<string>("");

  // Fetches this batsman's real wagon-wheel data and only opens the modal
  // once it's ready — opening first and fetching in parallel would let the
  // 3D scene's one-time auto-play animation start (and finish) on stale
  // sample data before the real response arrives.
  const handleOpenWagonWheel = async () => {
    if (!matchId || !selectedBatsman) return;
    setWagonWheelError("");
    setWagonWheelNotice("");
    setIsWagonWheelLoading(true);
    try {
      const innNum = activeInnings === '1st' ? 1 : 2;
      // Scorecard batsmen now carry a stable id — look it up by name instead
      // of sending the name itself (fragile if two players share a name).
      const targetInning = activeInnings === '1st' ? scorecard?.innings_1 : scorecard?.innings_2;
      const batsmanId = targetInning?.batsmen?.find(
        (bm: any) => (bm.name || bm.batsman_name) === selectedBatsman
      )?.id;
      if (!batsmanId) {
        throw new Error(`Could not find an id for "${selectedBatsman}" in the scorecard`);
      }

      const url = `${SCORING_API_BASE}/api/v1/matches/${matchId}/wagon-wheel?playerId=${encodeURIComponent(batsmanId)}&innings=${innNum}`;
      const res = await fetch(url, { credentials: 'include', headers: {} });
      if (!res.ok) throw new Error(`Failed to load wagon wheel (HTTP ${res.status})`);
      const json = await res.json();
      console.log('[WagonWheel] Raw response for', selectedBatsman, '(id:', batsmanId, '):', json);
      // Response is wrapped in { status, data: {...} } — unwrap it.
      const payload: WagonWheelApiResponse = json?.data ?? json;
      const data = buildWagonWheelDataFromApiResponse(payload);
      if (data.shots.length === 0) {
        setWagonWheelNotice('No wagon wheel data available');
        return;
      }
      setWagonWheelData(data);
      setIsWagonWheelOpen(true);
    } catch (err: any) {
      console.error('[WagonWheel] Failed to load:', err);
      setWagonWheelError(err.message || 'Failed to load wagon wheel data');
    } finally {
      setIsWagonWheelLoading(false);
    }
  };

  // The notice belongs to one batsman in one innings.
  useEffect(() => {
    setWagonWheelNotice("");
  }, [selectedBatsman, activeInnings]);

  // Context line and not-out star for the wagon wheel's info bar.
  const wagonWheelInnings = activeInnings === '1st' ? scorecard?.innings_1 : scorecard?.innings_2;
  const wagonWheelBatsman = wagonWheelInnings?.batsmen?.find(
    (bm: any) => (bm.name || bm.batsman_name) === selectedBatsman
  );
  const wagonWheelSubtitle = [
    scorecard?.innings_1?.team_name && scorecard?.innings_2?.team_name
      ? `${scorecard.innings_1.team_name} vs ${scorecard.innings_2.team_name}`
      : null,
    `${activeInnings} Innings`,
  ].filter(Boolean).join(' • ');

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (batsmanDropdownRef.current && !batsmanDropdownRef.current.contains(e.target as Node)) {
        setIsBatsmanDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Modal State Controllers
  const [isAddCommentOpen, setIsAddCommentOpen] = useState(false);
  const [isMrJudgementOpen, setIsMrJudgementOpen] = useState(false);
  const [isTakeActionOpen, setIsTakeActionOpen] = useState(false); // <-- Controller for 5-tab Action Modal

  const [cocCases, setCocCases] = useState<CocCase[]>([]);
  // "Action Taken" section: CoC cases and suspect balls, one tab each.
  const [actionTab, setActionTab] = useState<'coc' | 'suspect' | 'key_moments'>('coc');
  const [actionSearch, setActionSearch] = useState('');
  const [keyMoments, setKeyMoments] = useState<KeyMomentEntry[]>([]);
  const [isKeyMomentLoading, setIsKeyMomentLoading] = useState(false);
  const [suspects, setSuspects] = useState<SuspectEntry[]>([]);
  const [isSuspectLoading, setIsSuspectLoading] = useState(false);
  const [isCocLoading, setIsCocLoading] = useState(false);
  const [cocVideoGallery, setCocVideoGallery] = useState<{
    isOpen: boolean;
    title: string;
    clips: FlattenedCocClip[];
    activeIndex: number;
  }>({ isOpen: false, title: '', clips: [], activeIndex: 0 });

  const LENGTHS = ['Yorker', 'Bouncer', 'Full', 'Half Volley', 'Good', 'Full Toss', 'Short'];
  const VARIATIONS = ['Inswinger', 'Outswinger', 'Seam Up', 'Cross Seam', 'Late in', 'Scrambled Seam', 'Late Out', 'Slower', 'Reverse Swing', 'Off Cutter', 'Leg Cutter', 'Back Off Hand', 'Knuckle', 'Split Finger', 'Beamer', 'Wide Yorker'];
  const SHOTS = ['Cover Drive', 'Drive', 'Punch', 'Insight-Out', 'Cut Shot', 'Square Cut', 'Late Cut', 'Upper Cut', 'Slash', 'Straight Drive', 'Defence', 'Flick', 'Outside Edge', 'Pull', 'Sweep', 'Paddle Sweep', 'Leg Glance', 'On Drive', 'Reverse Sweep', 'Switch Hit', 'Scoop', 'Ramp Shot', 'Pick Up Shot', 'Helicopter Shot', 'Inside Edge', 'Top Edge'];
  const SUSPECTS = ["chucking", "ball_tampering", "time_wasting", "dangerous_delivery", "beamer"];
  // Dismissal filter — keys are namespaced ("dismissal:Bowled") so they can't clash with other filter names.
  const DISMISSALS = ['Bowled', 'Caught', 'LBW', 'Run Out', 'Stumped', 'Hit Wicket', 'Timed Out'];
  const dismissalKey = (label: string) => `dismissal:${label}`;
  const normalizeWicketType = (value?: string) => String(value ?? '').toLowerCase().replace(/[^a-z]/g, '');
  const RUNS = ['1', '2', '3','0'];
  const EXTRAS = ['Wide', 'No Ball', 'Leg Bye', 'Bye'];

  const filterKeys = [
    ...LENGTHS, 
    ...VARIATIONS, 
    ...SHOTS, 
    ...SUSPECTS, 
    ...RUNS,          
    ...EXTRAS,        
    ...DISMISSALS.map(dismissalKey),
    'Boundaries', 
    'Other Length', 
    'Other Variation', 
    'Other Shot', 
    'Other Suspect'
  ];

  const [filters, setFilters] = useState<Record<string, boolean>>(() => 
    filterKeys.reduce((acc, key) => ({ ...acc, [key]: false }), {})
  );

  const [draftFilters, setDraftFilters] = useState(filters);

  const handleToggle = (key: string) => {
    setDraftFilters(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const clearAllFilters = (e: React.MouseEvent) => {
    e.stopPropagation();
    const emptyFilters = filterKeys.reduce((acc, key) => ({ ...acc, [key]: false }), {});
    setDraftFilters(emptyFilters);
    setFilters(emptyFilters);
  };

  const [isAppealOpen, setIsAppealOpen] = useState(false);
  const [appealFilters, setAppealFilters] = useState<Record<string, boolean>>({
    "Umpire's Call": false,
    "Retained": false,
    "Overturned": false,
    "Umpire 1": false,
    "umpire 2": false,
  });

  const u1Name = scorecard?.umpire1 || "Umpire 1";
  const u2Name = scorecard?.umpire2 || "Umpire 2";

  const filterOptions = useMemo(() => ({
    "Umpire's Call": "Umpire's Call",
    "Retained": "Retained",
    "Overturned": "Overturned",
    [u1Name]: "Umpire 1", 
    [u2Name]: "Umpire 2"
  }), [u1Name, u2Name]);

  const [tempAppealFilters, setTempAppealFilters] = useState(appealFilters);

  useEffect(() => {
    if (isAppealOpen) {
      setTempAppealFilters(appealFilters);
    }
  }, [isAppealOpen, appealFilters]);

  const SCORING_API_BASE = process.env.NEXT_PUBLIC_Backend_URL || "http://localhost:5500/api/v1";

  const fetchAppeals = async () => {
    if (!matchId) return;
    const innNum = activeInnings === '1st' ? 1 : 2;
    try {
      const url = `${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/matches/${matchId}/appeals?innings=${innNum}`;
      const response = await fetch(url, { credentials: 'include',
        method: 'GET',
        headers: {

          "Content-Type": "application/json",
        }
      });
    
      if (!response.ok) throw new Error(`Error fetching appeals: ${response.statusText}`);
      const data = await response.json();
      console.log("Fetched Appeals Data:", data);
      return data;
    } catch (err) {
      console.error("Appeals Fetch Error:", err);
      return [];
    }
  };

  useEffect(() => {
    const getAppeals = async () => {
      if (!matchId) return;
      const data = await fetchAppeals();
      setAppeals(data);
    };
    getAppeals();
  }, [matchId, activeInnings]);

  // Fetch CoC Cases when activeTab is referee
  // `silent` skips the loading state so a refresh after Take Action doesn't flash the table.
  const fetchCocCases = async (silent = false) => {
    if (!matchId) return;
    if (!silent) setIsCocLoading(true);
    try {const res = await fetch(`${SCORING_API_BASE}/api/v1/matches/${matchId}/coc`,
       { credentials: 'include',
        headers: {}
      });
      if (!res.ok) throw new Error("Failed to fetch CoC cases");
      const data = await res.json();
      console.log("Fetched CoC Cases:", data);
      if (data && Array.isArray(data.coc_cases)) {
        setCocCases(data.coc_cases);
      }
    } catch (err) {
      console.error("Error fetching CoC actions:", err);
    } finally {
      if (!silent) setIsCocLoading(false);
    }
  };

  const fetchSuspects = async (silent = false) => {
    if (!matchId) return;
    if (!silent) setIsSuspectLoading(true);
    try {
      const res = await fetch(`${SCORING_API_BASE}/api/v1/matches/${matchId}/suspect`, { credentials: 'include',
        headers: {}
      });
      if (!res.ok) throw new Error("Failed to fetch suspect balls");
      const data = await res.json();
      console.log("Fetched Suspects:", data);
      setSuspects(Array.isArray(data?.suspects) ? data.suspects : []);
    } catch (err) {
      console.error("Error fetching suspects:", err);
    } finally {
      if (!silent) setIsSuspectLoading(false);
    }
  };

  // Search box in the Action Taken header — filters whichever tab is open.
  const actionQuery = actionSearch.trim().toLowerCase();
  const matchesAction = (...parts: unknown[]) =>
    !actionQuery || parts.some((p) => String(p ?? '').toLowerCase().includes(actionQuery));
  const filteredCoc = cocCases.filter((c) =>
    matchesAction(c.over_number, c.team, c.player, c.incident_category, c.offence_level, c.description));
  const filteredSuspects = suspects.filter((x) =>
    matchesAction(x.over, x.over_number, x.ball_number, x.suspect, titleCaseSuspect(x.suspect)));
  const filteredKeyMoments = keyMoments.filter((k) =>
    matchesAction(k.over, k.over_number, k.ball_number, keyMomentLabel(k), titleCaseSuspect(keyMomentLabel(k))));

  const fetchKeyMoments = async (silent = false) => {
    if (!matchId) return;
    if (!silent) setIsKeyMomentLoading(true);
    try {
      const res = await fetch(`${SCORING_API_BASE}/api/v1/matches/${matchId}/celebrations`, { credentials: 'include',
        headers: {}
      });
      if (!res.ok) throw new Error("Failed to fetch key moments");
      const data = await res.json();
      console.log("Fetched Key Moments:", data);
      const list = data?.celebrations ?? data?.key_moments ?? data?.data;
      setKeyMoments(Array.isArray(list) ? list : []);
    } catch (err) {
      console.error("Error fetching key moments:", err);
    } finally {
      if (!silent) setIsKeyMomentLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'referee') {
      fetchCocCases();
      fetchSuspects();
      fetchKeyMoments();
    }
  }, [activeTab, matchId, SCORING_API_BASE]);

  // `matchId` (from the URL) is already the scoring service's own match id —
  // no need to resolve it via the core backend first, fetch the scorecard
  // directly.
  useEffect(() => {
    const fetchInitialData = async () => {
      if (!matchId) return;
      try {
        setLoading(true);
        const sRes = await fetch(`${SCORING_API_BASE}/api/v1/matches/${matchId}/scorecard`, { credentials: 'include',
          headers: {}
        });
        

        try {
          const mRes = await fetch(`${SCORING_API_BASE}/api/v1/matches/${matchId}`, { credentials: 'include',
            headers: {}
          });
          if (mRes.ok) {
            const mJson = await mRes.json();
            setMatchMeta(mJson?.data ?? mJson?.match ?? mJson);
          }
        } catch (err) {
          console.error("Error fetching match meta:", err);
        }

        if (sRes.ok) {
          const scJson = await sRes.json();
          console.log("Fetched Scorecard Data:", scJson);
          // The response is either an array or an object keyed "0", "1", ... (plus pitch_no / dimension).
          const scDataArray = toScorecardArray(scJson);
          setScorecardExtras(readScorecardExtras(scJson));
          if (scDataArray.length > 0) {
            setScorecard(scDataArray[0]);
            // Element 0 is the main match; any further elements are
            // sequential super-overs (scoring-frontend's scoreboard page
            // uses this same `data.slice(1)` split).
            setSuperOvers(scDataArray.length > 1 ? scDataArray.slice(1) : []);
          }
        }
      } catch (err) {
        console.error("Fetch Error:", err);
      } finally {
        setLoading(false);
      }
    };
    fetchInitialData();
  }, [matchId, SCORING_API_BASE]);

  // Ground this match is played at: the match record names it (id or name); the ground list has its details.
  useEffect(() => {
    if (!matchMeta) return;
    const gid = matchMeta.ground_id ?? matchMeta.groundId ?? matchMeta.ground?.id;
    const gname = String(matchMeta.ground_name ?? matchMeta.venue ?? matchMeta.ground?.name ?? '').trim().toLowerCase();
    if (!gid && !gname) return;
    (async () => {
      try {
        const res = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/ground/my-grounds`, {
          method: 'GET',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
        });
        if (!res.ok) return;
        const json = await res.json();
        const list: any[] = Array.isArray(json) ? json : json?.data || json?.grounds || [];
        const found =
          list.find((g) => gid && String(g.id) === String(gid)) ||
          list.find((g) => gname && String(g.name ?? g.groundName ?? '').trim().toLowerCase() === gname);
        console.log("Match ground:", found ?? null);
        setMatchGround(found ?? null);
      } catch (err) {
        console.error("Error fetching match ground:", err);
      }
    })();
  }, [matchMeta]);

  useEffect(() => {
    const fetchBalls = async () => {
      if (!matchId) return;
      const innNum = activeInnings === '1st' ? 1 : 2;
      try {
        const bRes = await fetch(`${SCORING_API_BASE}/api/v1/matches/${matchId}/innings/${innNum}/balls`, { credentials: 'include',
          method: 'GET',
          headers: {

            "Content-Type": "application/json"
          }
        });
        if (bRes.ok) {
          const data = await bRes.json();
          console.log("Fetched Balls Data:", data);
          const balls = data.balls || [];
          const soBalls = data.superover_balls || [];
          setInningBalls(balls);
          setSuperoverBalls(soBalls);
          setSelectedBallData(balls.length > 0 ? balls[0] : null);
        }
      } catch (err) {
        console.error("Ball Fetch Error:", err);
      }
    };
    fetchBalls();
  }, [activeInnings, matchId, SCORING_API_BASE]);

  // Balls the ops team has marked (release/pitch/impact) — only these can open Ball Trajectory.
  // Re-fetched when a ball is selected and when the tab regains focus, so a ball
  // submitted while this page is open enables without a reload.
  const [trajectoryBallIds, setTrajectoryBallIds] = useState<Set<number>>(new Set());
  const selectedBallId = selectedBallData?.id;
  useEffect(() => {
    if (!matchId) return;
    const fetchTrajectoryBalls = async () => {
      try {
        const res = await fetch(`${SCORING_API_BASE}/api/v1/matches/${matchId}/trajectory-balls`, { credentials: 'include',
          headers: {}
        });
        if (res.ok) {
          const data = await res.json();
          setTrajectoryBallIds(new Set((data.data || []).map((t: { ball_id: number }) => Number(t.ball_id))));
        }
      } catch (err) {
        console.error("Trajectory balls fetch error:", err);
      }
    };
    fetchTrajectoryBalls();
    window.addEventListener("focus", fetchTrajectoryBalls);
    return () => window.removeEventListener("focus", fetchTrajectoryBalls);
  }, [matchId, SCORING_API_BASE, selectedBallId]);

  // Reflect a freshly saved referee comment/judgement on the ball without refetching.
  const patchBall = (ballId: number | undefined, patch: Record<string, unknown>) => {
    if (ballId === undefined) return;
    const apply = (list: any[]) => list.map((b) => (b.id === ballId ? { ...b, ...patch } : b));
    setInningBalls(apply);
    setSuperoverBalls(apply);
    setSelectedBallData((prev: any) => (prev && prev.id === ballId ? { ...prev, ...patch } : prev));
  };

  const topBatsmen = useMemo(() => {
    const targetInning = activeInnings === '1st' ? scorecard?.innings_1 : scorecard?.innings_2;
    if (!targetInning?.batsmen) return [];
    return [...targetInning.batsmen].sort((a, b) => b.runs - a.runs).slice(0, 4);
  }, [scorecard, activeInnings]); 

  const appealLookup = useMemo(() => {
    const map: Record<string, Appeal> = {};
    const appealList = [
      ...(appeals?.main_match_appeals || []),
      ...(appeals?.superover_appeals || [])
    ];
    appealList.forEach((appeal: Appeal) => {
      const type = appeal.appeal_type?.trim();
      const status = appeal.status?.trim() || "";
      let key = appeal.innings === 1 && appeal.is_superover 
        ? `SO${appeal.superover_number}_${appeal.over_number}` 
        : appeal.over_number;
      if (status !== "Overturned") {
        if (type === "Wide") key += "_WD";
        else if (type === "No Ball") key += "_NB";
      }
      map[key] = { ...appeal, status };
    });
    return map;
  }, [appeals]);

  const allBalls = useMemo(() => {
    return [...inningBalls, ...superoverBalls].map(b => ({
      ...b,
      isSuperOver: !!b.superover_number
    }));
  }, [inningBalls, superoverBalls]);

  // Extract unique, sorted batsman names from active inning balls and scorecard
  const batsmanList = useMemo(() => {
    const names = new Set<string>();

    // 1. From all balls of active inning
    allBalls.forEach((b: any) => {
      const bName = b.batsman_name;
      if (bName && typeof bName === 'string' && bName.trim() && bName.trim().toUpperCase() !== 'N/A') {
        names.add(bName.trim());
      }
    });

    // 2. From scorecard inning batsmen if available
    const targetInning = activeInnings === '1st' ? scorecard?.innings_1 : scorecard?.innings_2;
    if (targetInning?.batsmen && Array.isArray(targetInning.batsmen)) {
      targetInning.batsmen.forEach((bm: any) => {
        const name = typeof bm === 'string' ? bm : (bm.name || bm.batsman_name);
        if (name && typeof name === 'string' && name.trim() && name.trim().toUpperCase() !== 'N/A') {
          names.add(name.trim());
        }
      });
    }

    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [allBalls, scorecard, activeInnings]);

  // Reset selected batsman when switching between 1st and 2nd innings
  useEffect(() => {
    setSelectedBatsman("");
    setIsBatsmanDropdownOpen(false);
  }, [activeInnings]);

  // "1,3" (or "1.3") in the over search = that exact ball, using the same
  // "over.ball" numbering as ball.over_number (1.3 = 2nd over, 3rd ball).
  const exactBallQuery = useMemo(() => {
    const m = searchTerm.trim().match(/^(\d+)\s*[,.]\s*(\d+)$/);
    return m ? { over: parseInt(m[1], 10), ball: parseInt(m[2], 10) } : null;
  }, [searchTerm]);

  const filteredBalls = useMemo(() => {
    const activeFilters = Object.keys(filters).filter(key => filters[key]);
    const activeAppealFilters = Object.keys(appealFilters).filter(key => appealFilters[key]);

    const celebSearch = celebrationSearch.trim().toLowerCase();
    const pSearch = playerSearchTerm.trim().toLowerCase();
    const bFilter = selectedBatsman.trim().toLowerCase();

    return allBalls.filter(ball => {
      // Batsman Dropdown Filter
      const matchesSelectedBatsman = !bFilter || ball.batsman_name?.trim().toLowerCase() === bFilter;

      // The "Search over..." box only narrows the timeline rows (see
      // filteredTimelineKeys) — it must not also filter balls by player name,
      // or typing an over number empties every row.
      const matchesName = true;

      const matchesExactBall = !exactBallQuery || (() => {
        if (ball.isSuperOver) return false;
        const [o, b] = String(ball.over_number).split('.').map(Number);
        return o === exactBallQuery.over && b === exactBallQuery.ball;
      })();
      
      const matchesPlayerName = !pSearch || 
        ball.batsman_name?.toLowerCase().includes(pSearch) || 
        ball.bowler_name?.toLowerCase().includes(pSearch);

      const celebrations = Array.isArray(ball.celebrations) ? ball.celebrations : (ball.celebrations ? [ball.celebrations] : []);
      const matchesCelebration = !celebSearch || celebrations.some((c: string) => c.toLowerCase().includes(celebSearch));

      const matchesStandard =
        activeFilters.length === 0 ||
        activeFilters.some(filterKey => {
          if (filterKey === "1") return ball.total_runs === 1;
          if (filterKey === "2") return ball.total_runs === 2;
          if (filterKey === "3") return ball.total_runs === 3;
          if (filterKey === "0") return ball.total_runs === 0;
          if (filterKey === "Wide") return ball.is_wide || ball.wide_runs > 0;
          if (filterKey === "No Ball") return ball.is_no_ball;
          if (filterKey === "Leg Bye") return ball.is_leg_bye;
          if (filterKey === "Bye") return ball.is_bye;
          if (filterKey === "Boundaries") return ball.is_boundary;
          if (filterKey.startsWith("dismissal:")) {
            if (!ball.is_wicket) return false;
            const wanted = normalizeWicketType(filterKey.slice("dismissal:".length));
            const actual = normalizeWicketType(ball.wicket_type);
            // "Caught" also covers variants like caught_behind / caught & bowled.
            return actual === wanted || (wanted === 'caught' && actual.startsWith('caught'));
          }

          if (filterKey === "Other Length") return ball.balling_length && !LENGTHS.some(l => l.toLowerCase() === ball.balling_length.toLowerCase());
          if (filterKey === "Other Variation") return ball.balling_variation && !VARIATIONS.some(v => v.toLowerCase() === ball.balling_variation.toLowerCase());
          if (filterKey === "Other Shot") return ball.shot_type && !SHOTS.some(s => s.toLowerCase() === ball.shot_type.toLowerCase());
          if (filterKey === "Other Suspect") return ball.suspect && !SUSPECTS.some(s => s.toLowerCase() === ball.suspect.toLowerCase());

          const val = filterKey.toLowerCase();
          return (
            ball.balling_length?.toLowerCase() === val ||
            ball.balling_variation?.toLowerCase() === val ||
            ball.shot_type?.toLowerCase() === val ||
            ball.fielding_type?.toLowerCase() === val ||
            ball.suspect?.toLowerCase() === val
          );
        });

      const appealKey = ball.is_superover 
        ? `SO${ball.superover_number}_${ball.over_number}`
        : `${ball.over_number}${ball.is_wide ? "_WD" : ball.is_no_ball ? "_NB" : ""}`;

      let appeal = appealLookup[appealKey] || appealLookup[ball.over_number];

      const matchesAppeal =
        activeAppealFilters.length === 0 ||
        (appeal &&
          activeAppealFilters.some((filterKey) => {
            if (["Retained", "Umpire's Call", "Overturned"].includes(filterKey)) return appeal.status === filterKey;
            const u1 = scorecard?.umpire1;
            const u2 = scorecard?.umpire2;
            const currentUmpire = appeal.metadata?.umpire;
            if (filterKey === u1) return currentUmpire === u1;
            if (filterKey === u2) return currentUmpire === u2;
            return false;
          }));

      return matchesSelectedBatsman && matchesName && matchesExactBall && matchesPlayerName && matchesCelebration && matchesStandard && matchesAppeal;
    });
  }, [allBalls, filters, appealFilters, appealLookup, scorecard, celebrationSearch, playerSearchTerm, selectedBatsman, exactBallQuery]);

  // When filteredBalls changes, if the selected ball is no longer in view, select the first filtered ball
  useEffect(() => {
    if (selectedBatsman && filteredBalls.length > 0) {
      const currentStillValid = filteredBalls.some(b => b.id === selectedBallData?.id);
      if (!currentStillValid) {
        setSelectedBallData(filteredBalls[0]);
      }
    }
  }, [selectedBatsman, filteredBalls]);

  // Jump the Ball Details panel to the ball that an exact "over,ball" search found.
  useEffect(() => {
    if (exactBallQuery && filteredBalls.length > 0) setSelectedBallData(filteredBalls[0]);
  }, [exactBallQuery, filteredBalls]);

  const ballTimeline = useMemo(() => {
    const map: Record<string, any[]> = {};
    filteredBalls.forEach((ball) => {
      let key;
      if (ball.isSuperOver) {
        key = `SO-${ball.superover_number}`;
      } else {
        const [over, ballNo] = ball.over_number.split('.').map(Number);
        key = `Over ${ballNo === 0 ? over : over + 1}`;
      }
      if (!map[key]) map[key] = [];
      map[key].push(ball);
    });
    return map;
  }, [filteredBalls]);

  const sortedTimelineKeys = useMemo(() => {
    return Object.keys(ballTimeline).sort((a, b) => {
      const isASO = a.startsWith("SO");
      const isBSO = b.startsWith("SO");
      if (isASO && !isBSO) return 1;
      if (!isASO && isBSO) return -1;
      return parseInt(a.replace(/\D/g, '')) - parseInt(b.replace(/\D/g, ''));
    });
  }, [ballTimeline]);

  const filteredTimelineKeys = useMemo(() => {
    const allKeys = sortedTimelineKeys;
    // Exact-ball search already narrowed the balls themselves.
    if (exactBallQuery) return allKeys;
    const wanted = searchTerm.replace(/\D/g, '');
    if (!wanted) return allKeys;
    // Exact over number ("1" -> Over 1 only, not Over 10/11...); super-over
    // rows are matched only when the query starts with "so".
    const wantSuper = searchTerm.trim().toLowerCase().startsWith('so');
    return allKeys.filter(key => {
      const isSuper = key.startsWith('SO');
      if (isSuper !== wantSuper) return false;
      return String(parseInt(key.replace(/\D/g, ''), 10)) === String(parseInt(wanted, 10));
    });
  }, [sortedTimelineKeys, searchTerm, exactBallQuery]);

  const getBallDisplay = (ball: any) => {
    let label = ball.total_runs.toString();
    let bgColor = "bg-slate-200 border-slate-100 text-slate-700";
    const isBoundary = (ball.is_boundary) && 
                       !ball.is_wide && 
                       !ball.is_no_ball && 
                       !ball.is_bye && 
                       !ball.is_leg_bye && 
                       !ball.is_wicket;

    if (ball.is_wicket) {
      bgColor = "bg-red-200 border-red-100 text-red-600";
      let wicketLabel = "W";
      if (ball.is_no_ball) wicketLabel = `NB+W`;
      else if (ball.is_wide) wicketLabel = `WD+W`;
      if (ball.total_runs > 0) {
        label = `${wicketLabel}+${ball.total_runs}`;
      } else {
        label = wicketLabel;
      }
    } else if (isBoundary) {
      label = ball.batsman_runs.toString();
      bgColor = "bg-blue-200 border-blue-100 text-blue-600";
    } else if (ball.is_wide || ball.is_no_ball || ball.is_bye || ball.is_leg_bye) {
      bgColor = "bg-yellow-200 border-yellow-100 text-yellow-600";
      if (ball.is_no_ball) {
        label = ball.batsman_runs > 0 ? `NB+${ball.batsman_runs}` : "NB";
      } else if (ball.is_wide) {
        label = ball.total_runs > 1 ? `WD+${ball.total_runs - 1}` : "WD";
      } else if (ball.is_leg_bye) {
        label = ball.total_runs > 0 ? `LB+${ball.total_runs}` : "LB";
      } else if (ball.is_bye) {
        label = ball.total_runs > 0 ? `B+${ball.total_runs}` : "B";
      }
    }
    return { label, bgColor };
  };

  // Status comes from the match data the API returns (GET /matches/:id), so the badge is
  // the same whichever page the user arrived from. The ?status= URL param (only the
  // tournament Matches list passes it) is just a fallback until/unless the API has none.
  const status = useMemo(() => {
    const liveStatus = matchMeta?.status || scorecard?.status || initialStatus;
    if (!liveStatus) return { text: "N/A", color: "bg-slate-400" };
    const normalized = liveStatus.toString().trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (normalized === 'in_progress' || normalized === 'live') return { text: "LIVE", color: "bg-red-600" };
    if (normalized === 'completed' || normalized === 'finished') return { text: "FINISHED", color: "bg-green-500" };
    if (normalized === 'scheduled' || normalized === 'upcoming') return { text: "UPCOMING", color: "bg-blue-600" };
    return { text: liveStatus.toString().toUpperCase(), color: "bg-slate-400" };
  }, [matchMeta, scorecard, initialStatus]);

  const currentInningsData = activeInnings === '1st' ? scorecard?.innings_1 : scorecard?.innings_2;

  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [filterView, setFilterView] = useState<'main' | 'ball-type' | 'shot-type' | 'fielding'>('main');
  const [openSections, setOpenSections] = useState({ ballType: false, shotType: false, fielding: false, suspect: false, dismissal: false });

  const toggleSection = (section: keyof typeof openSections) => {
    setOpenSections(prev => ({ ...prev, [section]: !prev[section] }));
  };

  const activeFiltersList = useMemo(() => {
    const active: ActiveFilter[] = []; 
    if (selectedBatsman) {
      active.push({ id: selectedBatsman, category: 'batsman', label: `Batsman: ${selectedBatsman}` });
    }
    if (celebrationSearch.trim()) {
      active.push({ id: celebrationSearch, category: 'moment', label: `Key Moment: ${celebrationSearch.split('_').filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')}` });
    }
    Object.entries(filters).forEach(([key, value]) => {
      if (value) active.push({ id: key, category: 'ball', label: key.startsWith('dismissal:') ? `Dismissal: ${key.slice('dismissal:'.length)}` : key });
    });
    Object.entries(appealFilters).forEach(([key, value]) => {
      if (value) active.push({ id: key, category: 'appeal', label: decisionLabel(key) });
    });
    return active;
  }, [filters, appealFilters, selectedBatsman, celebrationSearch]);

  const renderFilterContent = () => (
    <div className="space-y-1 text-slate-900">
      {['Boundaries'].map(item => (
        <label key={item} className="flex items-center gap-3 p-2 hover:bg-slate-50 rounded cursor-pointer font-medium border border-transparent">
          <input 
            type="checkbox" 
            className="w-4 h-4 rounded border-slate-300 accent-violet-600"
            checked={!!draftFilters[item]}
            onChange={() => handleToggle(item)}
          /> 
          {item}
        </label>
      ))}

      <div className="border-b border-slate-200 pb-2 mb-2">
        <p className="text-slate-400 font-bold uppercase text-[10px] px-2 mb-2">Runs & Extras</p>
        <div className="grid grid-cols-2 gap-2 px-2">
          {['1', '2', '3','0'].map(item => (
            <label key={item} className="flex items-center gap-2 text-slate-700 text-sm">
              <input type="checkbox" className="w-4 h-4 rounded border-slate-300 accent-violet-600" checked={!!draftFilters[item]} onChange={() => handleToggle(item)}/> 
              {item}s
            </label>
          ))}
          {['Wide', 'No Ball', 'Leg Bye', 'Bye'].map(item => (
            <label key={item} className="flex items-center gap-2 text-slate-700 text-sm">
              <input type="checkbox" className="w-4 h-4 rounded border-slate-300 accent-violet-600" checked={!!draftFilters[item]} onChange={() => handleToggle(item)}/> 
              {item}
            </label>
          ))}
        </div>
      </div>

      <div className="border-t border-slate-200 pt-1">
        <div className="flex justify-between p-2 hover:bg-slate-50 cursor-pointer font-bold" onClick={() => toggleSection('dismissal')}>
          Dismissal {openSections.dismissal ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
        </div>
        {openSections.dismissal && (
          <div className="pl-4 pr-2 pb-3 text-sm grid grid-cols-2 gap-2">
            {DISMISSALS.map(o => (
              <label key={o} className="flex items-center gap-2 text-slate-700">
                <input type="checkbox" className="w-4 h-4 rounded border-slate-300 accent-violet-600" checked={!!draftFilters[dismissalKey(o)]} onChange={() => handleToggle(dismissalKey(o))}/> {o}
              </label>
            ))}
          </div>
        )}
      </div>

      <div className="border-t border-slate-200 pt-1">
        <div className="flex justify-between p-2 hover:bg-slate-50 cursor-pointer font-bold" onClick={() => toggleSection('ballType')}>
          Ball Type {openSections.ballType ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
        </div>
        {openSections.ballType && (
          <div className="pl-4 pr-2 space-y-3 pb-3 text-sm">
            <p className="text-slate-400 font-bold uppercase text-[10px]">Bowling Length</p>
            <div className="grid grid-cols-2 gap-2">
              {LENGTHS.map(o => (
                <label key={o} className="flex items-center gap-2 text-slate-700">
                  <input type="checkbox" className="w-4 h-4 rounded border-slate-300 accent-[#6379FC]" checked={!!draftFilters[o]} onChange={() => handleToggle(o)}/> {o}
                </label>
              ))}
              <label className="flex items-center gap-2 text-orange-600 font-bold">
                <input type="checkbox" className="w-4 h-4 rounded border-slate-300 accent-orange-500" checked={!!draftFilters['Other Length']} onChange={() => handleToggle('Other Length')}/> Other
              </label>
            </div>
            <p className="text-slate-400 font-bold uppercase text-[10px] pt-2">Bowling Variations</p>
            <div className="grid grid-cols-2 gap-2">
              {VARIATIONS.map(o => (
                <label key={o} className="flex items-center gap-2 text-slate-700">
                  <input type="checkbox" className="w-4 h-4 rounded border-slate-300 accent-[#6379FC]" checked={!!draftFilters[o]} onChange={() => handleToggle(o)}/> {o}
                </label>
              ))}
              <label className="flex items-center gap-2 text-orange-600 font-bold">
                <input type="checkbox" className="w-4 h-4 rounded border-slate-300 accent-orange-500" checked={!!draftFilters['Other Length']} onChange={() => handleToggle('Other Length')}/> Other
              </label>
            </div>
          </div>
        )}
      </div>

      <div className="border-t border-slate-200 pt-1">
        <div className="flex justify-between p-2 hover:bg-slate-50 cursor-pointer font-bold" onClick={() => toggleSection('shotType')}>
          Shot Type {openSections.shotType ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
        </div>
        {openSections.shotType && (
          <div className="pl-4 pr-2 pb-3 text-sm grid grid-cols-2 gap-2">
            {SHOTS.map(o => (
              <label key={o} className="flex items-center gap-2 text-slate-700">
                <input type="checkbox" className="w-4 h-4 rounded border-slate-300 accent-[#6379FC]" checked={!!draftFilters[o]} onChange={() => handleToggle(o)}/> {o}
              </label>
            ))}
            <label className="flex items-center gap-2 text-orange-600 font-bold">
              <input type="checkbox" className="w-4 h-4 rounded border-slate-300 accent-orange-500" checked={!!draftFilters['Other Length']} onChange={() => handleToggle('Other Length')}/> Other
            </label>
          </div>
        )}
      </div>

      <div className="border-t border-slate-200 pt-1">
        <div className="flex justify-between p-2 hover:bg-slate-50 cursor-pointer font-bold" onClick={() => toggleSection('fielding')}>
          Fielding Area {openSections.fielding ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
        </div>
        {openSections.fielding && (
          <div className="pl-4 pr-2 pb-3 text-sm grid grid-cols-2 gap-2">
            {['Deep Cover', 'Long Off', 'Long On', 'Deep Mid Wicket', 'Deep Square Leg', 'Deep Fine Leg', 'Third Man', 'Deep Point'].map(o => (
              <label key={o} className="flex items-center gap-2 text-slate-700">
                <input type="checkbox" className="w-4 h-4 rounded border-slate-300 accent-violet-600" checked={!!draftFilters[o]} onChange={() => handleToggle(o)}/> {o}
              </label>
            ))}
          </div>
        )}
      </div>

      <div className="border-t border-slate-200 pt-1">
        <div className="flex justify-between p-2 hover:bg-slate-50 cursor-pointer font-bold" onClick={() => toggleSection('suspect')}>
          Suspect Actions {openSections.suspect ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
        </div>
        {openSections.suspect && (
          <div className="pl-4 pr-2 pb-3 text-sm grid grid-cols-2 gap-2">
            {["chucking", "ball_tampering", "time_wasting", "dangerous_delivery", "beamer"].map(o => (
              <label key={o} className="flex items-center gap-2 text-slate-700">
                <input type="checkbox" className="w-4 h-4 rounded border-slate-300 accent-violet-600" checked={!!draftFilters[o]} onChange={() => handleToggle(o)}/> 
                {o.split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')}
              </label>
            ))}
            <label className="flex items-center gap-2 text-orange-600 font-bold border-t border-slate-100 pt-2 col-span-2">
              <input type="checkbox" className="w-4 h-4 rounded border-slate-300 accent-orange-500" checked={!!draftFilters['Other Suspect']} onChange={() => handleToggle('Other Suspect')}/> Other
            </label>
          </div>
        )}
      </div>
    </div>
  );

  const BASE_MOMENTS = ["wicket", "first_ball_wicket", "hat_trick_wicket", "hat_trick_four", "super_four", "hat_trick_six", "super_six", "five_wicket_haul", "team_all_out"];
  const formatLabel = (str: string) => str.split('_').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');

  useEffect(() => {
    setDisplayValue(formatLabel(celebrationSearch));
  }, [celebrationSearch]);

  const DYNAMIC_PREFIXES = ["team_", "player_", "partnership_"];
  const MILESTONES = ["50", "100", "150", "200"];

  const [displayValue, setDisplayValue] = useState("");
  const [showSuggestions, setShowSuggestions] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const getDisplayOutcome = (ball: any) => {
    if (!ball) return 0;
    if (ball.is_wicket) {
      const typeLabel = ball.wicket_type ? ` (${ball.wicket_type})` : "";
      let wicketLabel = `Wicket${typeLabel}`;
      if (ball.is_no_ball) wicketLabel = `NB + Wicket${typeLabel}`;
      else if (ball.is_wide) wicketLabel = `WD + Wicket${typeLabel}`;
      return ball.total_runs > 0 ? `${wicketLabel} + ${ball.total_runs} Runs` : wicketLabel;
    }
    if (ball.is_wide) {
      return ball.total_runs > 1 ? `Wide + ${ball.total_runs - 1} Runs` : "Wide";
    }
    if (ball.is_no_ball) {
      return ball.total_runs > 0 ? `No Ball + ${ball.total_runs} Runs` : "No Ball";
    }
    return `${ball.total_runs || 0} Runs`;
  };

  // Matches a super-over's innings to a side (home/away) by team_name first
  // (scoring-frontend's own matching logic), falling back to the main
  // match's innings_1/innings_2 position if team_name isn't present.
  const getSoInnings = (so: any, side: 'home' | 'away') => {
    const homeTeamName = scorecard?.innings_1?.team_name || scorecard?.homeTeam;
    const awayTeamName = scorecard?.innings_2?.team_name || scorecard?.awayTeam;
    const targetName = side === 'home' ? homeTeamName : awayTeamName;
    if (targetName && so?.innings_1?.team_name === targetName) return so.innings_1;
    if (targetName && so?.innings_2?.team_name === targetName) return so.innings_2;
    return side === 'home' ? so?.innings_1 : so?.innings_2;
  };

  // If the match went to a super over, the last one played is the actual
  // result of the match — mirrors scoring-frontend's
  // `data[data.length - 1]?.result || mainMatchData.result`.
  const rawFinalResult = superOvers.length > 0
    ? (superOvers[superOvers.length - 1]?.result || scorecard?.result)
    : scorecard?.result;
  // A scheduled match hasn't started (no toss, no innings), so the backend's
  // "1st Innings in Progress" style text must not be shown for it.
  const notStarted = status.text === 'UPCOMING';
  const finalResult = notStarted ? 'Yet to start' : rawFinalResult;

  if (loading) return <div className="p-10 text-center font-bold text-slate-400 italic">Loading Match Analytics...</div>;

  return (
    <div className="flex flex-col gap-6 max-w-[1400px] mx-auto">
      
      {/* --- SCOREBOARD SECTION --- */}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm">
        <div className="p-4 flex flex-col lg:flex-row items-center justify-between gap-6">
          <div className="flex flex-col sm:flex-row items-center gap-4 w-full lg:w-auto">
            <span className={`px-2.5 py-0.5 text-[10px] md:text-[11px] font-bold text-white ${status.color} rounded-md border shrink-0`}>
              {status.text}
            </span>
            <div className="h-[1px] w-full sm:w-[1px] sm:h-8 bg-slate-200 hidden md:block" />
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 bg-green-700 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0">
                {scorecard?.homeTeam?.substring(0, 2).toUpperCase() || "SA"}
              </div>
              <div className="flex flex-col items-center sm:items-start gap-1">
                <span className="font-bold text-slate-900 text-base md:text-lg text-center whitespace-nowrap">
                  {scorecard?.homeTeam?.toUpperCase() || "SA"}
                  <span className="text-slate-800 font-medium text-sm md:text-base ml-1">
                    {scorecard?.innings_1?.runs ?? 0}/{scorecard?.innings_1?.wickets ?? 0} ({scorecard?.innings_1?.overs ?? 0})
                  </span>
                </span>
                {superOvers.length > 0 && (
                  <div className="flex flex-wrap justify-center sm:justify-start gap-1">
                    {superOvers.map((so, idx) => {
                      const soInnings = getSoInnings(so, 'home');
                      return (
                        <span key={idx} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-50 border border-amber-100 text-[10px] font-bold text-amber-700 whitespace-nowrap">
                          SO{idx + 1} {soInnings?.runs ?? 0}-{soInnings?.wickets ?? 0} <span className="text-amber-500 font-medium">({soInnings?.overs ?? 0} ov)</span>
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="hidden lg:block h-8 w-[1px] bg-slate-200" />

          <div className="flex flex-col items-center gap-1.5 text-slate-800 font-medium text-center text-sm md:text-base w-full lg:w-auto order-first lg:order-none border-b lg:border-b-0 pb-4 lg:pb-0 border-slate-100">
            {superOvers.length > 0 && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-500 text-white text-[10px] font-bold uppercase tracking-wider">Super Over</span>
            )}
            {finalResult && <span>{finalResult}</span>}
          </div>

          <div className="h-8 w-[1px] bg-slate-200 hidden lg:block" />

          <div className="flex flex-col sm:flex-row items-center gap-4 w-full lg:w-auto justify-between lg:justify-end">
            <div className="flex items-center gap-3">
              <div className="flex flex-col items-center sm:items-end gap-1">
                <span className="font-bold text-slate-900 text-base md:text-lg text-right whitespace-nowrap">
                  {scorecard?.awayTeam?.toUpperCase() || "ENG"}
                  <span className="text-slate-800 font-medium text-sm md:text-base ml-1">
                    {scorecard?.innings_2?.runs ?? 0}/{scorecard?.innings_2?.wickets ?? 0} ({scorecard?.innings_2?.overs ?? 0})
                  </span>
                </span>
                {superOvers.length > 0 && (
                  <div className="flex flex-wrap justify-center sm:justify-end gap-1">
                    {superOvers.map((so, idx) => {
                      const soInnings = getSoInnings(so, 'away');
                      return (
                        <span key={idx} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-50 border border-amber-100 text-[10px] font-bold text-amber-700 whitespace-nowrap">
                          SO{idx + 1} {soInnings?.runs ?? 0}-{soInnings?.wickets ?? 0} <span className="text-amber-500 font-medium">({soInnings?.overs ?? 0} ov)</span>
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="w-8 h-8 bg-red-700 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0">
                {scorecard?.awayTeam?.substring(0, 2).toUpperCase() || "ENG"}
              </div>
            </div>
            
            <button 
              onClick={() => setIsViewMore(!isViewMore)} 
              className="flex items-center gap-1 px-3 py-1.5 border border-slate-200 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-50 w-full sm:w-auto justify-center"
            >
              {isViewMore ? 'View Less' : 'View More'} 
              {isViewMore ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="flex items-center gap-1 px-3 py-1.5 border border-slate-200 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-50 w-full sm:w-auto justify-center cursor-pointer"
            >
              <RefreshCwIcon className="w-4 h-4" />
              Refresh
            </button>
          </div>
        </div>

        {isViewMore && (
          <div className="p-6 border-t border-slate-100 bg-white grid grid-cols-1 lg:grid-cols-3 gap-8 animate-in slide-in-from-top duration-300">
            <div>
              <h3 className="text-slate-900 font-bold mb-4">Innings Details</h3>
              <div className="flex items-center justify-between p-4 border border-slate-100 rounded-2xl">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 bg-blue-50 rounded-full flex items-center justify-center text-2xl">📈</div>
                  <div>
                    <p className="font-bold text-slate-900">Run Rate</p>
                    <p className="text-slate-600 text-sm font-medium">Current Inning</p>
                  </div>
                </div>
                <span className="text-xl font-bold text-black">{currentInningsData?.run_rate || '0.0'}</span>
              </div>
            </div>
            <div>
              <h3 className="text-slate-900 font-bold mb-4">Quick Stats (Extras)</h3>
              <div className="flex gap-2 text-slate-900">
                {[ 
                  {l: 'Wides', v: currentInningsData?.extras?.wides || 0}, 
                  {l: 'No Balls', v: currentInningsData?.extras?.no_balls || 0}, 
                  {l: 'Total Extras', v: currentInningsData?.extras?.total || 0} 
                ].map((stat, i) => (
                  <div key={i} className="flex-1 p-3 border border-slate-100 rounded-xl text-center">
                    <p className="text-xs font-medium text-slate-600 mb-2 truncate">{stat.l}</p>
                    <div className="text-sm font-bold text-slate-900">{stat.v}</div>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <h3 className="text-slate-900 font-bold mb-4">Key Performers</h3>
              <div className="flex gap-2 overflow-x-auto pb-2 custom-scrollbar">
                {topBatsmen.length > 0 ? topBatsmen.map((player, i) => (
                  <div key={i} className="min-w-[110px] p-3 border border-slate-100 rounded-xl bg-slate-50/30">
                    <p className="text-xs text-slate-600 font-semibold truncate uppercase">{player.name}</p>
                    <p className="font-bold text-slate-900 mt-1">{player.runs}({player.balls})</p>
                  </div>
                )) : (
                    <div className="text-slate-600 text-sm italic">No data available</div>
                )}
              </div>
            </div>

            {(() => {
              const show = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : String(v));
              // Pitch number and dimension come from the scorecard response; `dimension` is
              // { straight_boundary: "60m", side_boundary: "120m" } (values already carry the unit).
              const dim: any = scorecardExtras.dimension;
              const withUnit = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : /^\d+(\.\d+)?$/.test(String(v).trim()) ? `${v} m` : String(v));
              const dimObj = dim && typeof dim === 'object' ? dim : null;
              const straight = dimObj ? (dimObj.straight_boundary ?? dimObj.straight) : null;
              const side = dimObj ? (dimObj.side_boundary ?? dimObj.side) : null;
              const dimension =
                typeof dim === 'string' && dim.trim()
                  ? dim
                  : straight != null || side != null
                  ? `Straight ${withUnit(straight)} · Side ${withUnit(side)}`
                  : '—';
              const groundName = matchGround?.name ?? matchMeta?.ground_name ?? matchMeta?.venue ?? scorecard?.ground_name;
              const umpires = [scorecard?.umpire1, scorecard?.umpire2].filter((u) => u && String(u).trim());
              return (
                <>
                  <div className="lg:col-span-2">
                    <h3 className="text-slate-900 font-bold mb-4">Ground Info</h3>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-slate-900">
                      {[
                        { l: 'Ground', v: show(groundName) },
                        { l: 'Ground Capacity', v: show(matchGround?.groundCapacity) },
                        { l: 'No. of Pitches', v: show(matchGround?.numberOfPitches) },
                        { l: 'Pitch Number', v: show(scorecardExtras.pitch_no) },
                        { l: 'Dimension', v: dimension },
                      ].map((item) => (
                        <div key={item.l} className="p-3 border border-slate-100 rounded-xl">
                          <p className="text-xs text-slate-600 mb-1.5 font-medium truncate">{item.l}</p>
                          <p className="text-sm font-semibold text-slate-900 break-words">{item.v}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div>
                    <h3 className="text-slate-900 font-bold mb-4">Match Officials</h3>
                    <div className="grid grid-cols-1 gap-2 text-slate-900">
                      {[
                        { l: umpires.length > 1 ? 'Umpires' : 'Umpire', v: umpires.length ? umpires.join(', ') : '—' },
                        { l: 'Third Umpire', v: show(scorecard?.third_umpire) },
                        { l: 'Match Referee', v: show(scorecard?.referee) },
                      ].map((item) => (
                        <div key={item.l} className="p-3 border border-slate-100 rounded-xl flex items-center justify-between gap-3">
                          <p className="text-xs text-slate-600 font-medium">{item.l}</p>
                          <p className="text-sm font-semibold text-slate-900 text-right break-words">{item.v}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              );
            })()}
          </div>
        )}
      </div>

      {/* --- SCORECARD TAB --- */}
      {activeTab === 'scorecard' && <ScorecardView
        scorecard={scorecard}
        superOvers={superOvers}
        matchId={matchId}
        isTest={
          String(matchMeta?.match_type ?? matchMeta?.matchType ?? '').toUpperCase() === 'TEST' ||
          !!(scorecard?.innings_3 || scorecard?.third_inning)
        }
        currentInning={Number(matchMeta?.current_inning ?? matchMeta?.test_details?.current_inning) || 1}
        match={matchMeta}
        completed={['completed', 'finished'].includes(String(matchMeta?.status ?? scorecard?.status ?? initialStatus ?? '').toLowerCase())}
      />}

      {/* --- MATCH TIMELINE SECTION (Details & Referee tabs only) --- */}
      {activeTab !== 'scorecard' && (
      <div className="bg-white rounded-2xl border border-slate-100 p-4 sm:p-6 shadow-xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between mb-6 gap-4 border-b border-slate-50 pb-4">
          <h2 className="text-lg font-bold text-slate-900">Match Timeline</h2>
          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-3 md:gap-4">
            <div className="relative w-full sm:w-auto">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
              <input 
                type="text" 
                placeholder="Search over (e.g. 1,3)" 
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full sm:w-36 md:w-44 pl-9 pr-4 py-2 text-gray-900 bg-slate-50 border border-slate-100 rounded-lg text-sm outline-none focus:ring-1 ring-blue-500" 
              />
            </div>
            {/* OLD: Player Search Input (commented out, not deleted)
            <div className="relative w-full sm:w-auto">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
              <input 
                type="text" 
                placeholder="Search player..." 
                value={playerSearchTerm}
                onChange={(e) => setPlayerSearchTerm(e.target.value)}
                className="w-full sm:w-44 md:w-52 pl-9 pr-4 py-2 text-gray-900 bg-slate-50 border border-slate-100 rounded-lg text-sm outline-none focus:ring-1 ring-blue-500" 
              />
            </div>
            */}

            {/* NEW: Standard Custom Batsman Dropdown (matches exact page colors & UI) */}
            <div className="relative w-full sm:w-auto" ref={batsmanDropdownRef}>
              <button
                type="button"
                onClick={() => setIsBatsmanDropdownOpen(prev => !prev)}
                className="w-full sm:w-44 md:w-52 pl-9 pr-3 py-2 text-left text-sm bg-slate-50 border border-slate-100 rounded-lg flex items-center justify-between hover:bg-slate-100/70 transition-colors cursor-pointer outline-none focus:ring-1 ring-blue-500"
              >
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4 pointer-events-none" />
                <span className={`truncate text-sm ${selectedBatsman ? "font-semibold text-slate-900" : "text-slate-400"}`}>
                  {selectedBatsman || "All Batsmen"}
                </span>
                <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform duration-150 shrink-0 ml-1 ${isBatsmanDropdownOpen ? "rotate-180" : ""}`} />
              </button>

              {isBatsmanDropdownOpen && (
                <div className="absolute top-full left-0 mt-1.5 w-full min-w-[200px] bg-white border border-slate-100 rounded-xl shadow-xl p-1 z-50 max-h-60 overflow-y-auto">
                  {/* All Batsmen option */}
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedBatsman("");
                      setIsBatsmanDropdownOpen(false);
                    }}
                    className={`w-full flex items-center justify-between px-3 py-2 text-xs rounded-lg transition-colors text-left ${
                      !selectedBatsman
                        ? "bg-slate-100 text-slate-900 font-bold"
                        : "text-slate-700 hover:bg-slate-50 hover:text-slate-900 font-normal"
                    }`}
                  >
                    <span>All Batsmen</span>
                    {!selectedBatsman && <Check className="w-3.5 h-3.5 text-slate-900 shrink-0" />}
                  </button>

                  {/* Individual batsmen */}
                  {batsmanList.map((name) => {
                    const isSelected = selectedBatsman.toLowerCase() === name.toLowerCase();
                    return (
                      <button
                        key={name}
                        type="button"
                        onClick={() => {
                          setSelectedBatsman(name);
                          setIsBatsmanDropdownOpen(false);
                        }}
                        className={`w-full flex items-center justify-between px-3 py-2 text-xs rounded-lg transition-colors text-left ${
                          isSelected
                            ? "bg-slate-100 text-slate-900 font-bold"
                            : "text-slate-700 hover:bg-slate-50 hover:text-slate-900 font-normal"
                        }`}
                      >
                        <span className="truncate">{name}</span>
                        {isSelected && <Check className="w-3.5 h-3.5 text-slate-900 shrink-0" />}
                      </button>
                    );
                  })}

                  {batsmanList.length === 0 && (
                    <div className="px-3 py-2.5 text-xs text-slate-400 text-center">
                      No batsmen recorded
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Wagon Wheel Button */}
            <button
              type="button"
              onClick={handleOpenWagonWheel}
              disabled={!selectedBatsman || isWagonWheelLoading}
              title={!selectedBatsman ? 'Select a batsman first' : undefined}
              className="flex items-center gap-2 px-3 md:px-4 py-2 bg-slate-50 hover:bg-slate-100 border border-slate-100 rounded-lg text-sm font-semibold text-slate-800 transition-colors shadow-2xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isWagonWheelLoading ? (
                <Loader2 className="w-4 h-4 text-indigo-600 animate-spin" />
              ) : (
                <svg
                  viewBox="0 0 723 723"
                  fill="none"
                  className="w-4 h-4 text-indigo-600"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <path d="M658.899 156.541C654.477 150.124 645.693 148.508 639.274 152.926C632.857 157.347 631.239 166.133 635.659 172.551C673.973 228.171 694.226 293.412 694.226 361.224C694.226 450.172 659.588 533.797 596.691 596.692C533.796 659.589 450.171 694.226 361.223 694.226C272.274 694.226 188.649 659.589 125.754 596.692C62.8576 533.797 28.2196 450.172 28.2196 361.224C28.2196 272.275 62.8576 188.65 125.754 125.755C188.649 62.8585 272.274 28.2206 361.223 28.2206C429.017 28.2206 494.247 48.4646 549.86 86.7642C556.276 91.1821 565.063 89.5637 569.485 83.1463C573.904 76.7275 572.284 67.9425 565.867 63.5217C505.524 21.9655 434.758 0 361.223 0C264.736 0 174.026 37.5729 105.798 105.8C37.5733 174.027 -0.000976562 264.737 -0.000976562 361.224C-0.000976562 457.71 37.5733 548.421 105.798 616.647C174.026 684.874 264.736 722.447 361.223 722.447C457.709 722.447 548.42 684.874 616.647 616.647C684.872 548.421 722.446 457.71 722.446 361.224C722.446 287.669 700.472 216.891 658.899 156.541Z" fill="currentColor" />
                  <path d="M361.223 91.5977C254.692 91.5977 168.022 178.267 168.022 284.799V437.647C168.022 544.178 254.692 630.848 361.223 630.848C467.755 630.848 554.424 544.178 554.424 437.647V284.799C554.424 178.267 467.755 91.5977 361.223 91.5977ZM526.204 437.647C526.204 528.617 452.194 602.627 361.223 602.627C270.253 602.627 196.243 528.617 196.243 437.647V284.799C196.243 193.828 270.253 119.818 361.223 119.818C452.194 119.818 526.204 193.828 526.204 284.799V437.647Z" fill="currentColor" />
                  <path d="M416.779 213.07H305.666C297.874 213.07 291.556 219.387 291.556 227.181V495.271C291.556 503.064 297.874 509.381 305.666 509.381H416.779C424.571 509.381 430.889 503.064 430.889 495.271V227.181C430.889 219.387 424.572 213.07 416.779 213.07ZM402.669 481.16H319.776V241.291H402.669V481.16Z" fill="currentColor" />
                  <path d="M606.742 129.779C614.535 129.779 620.852 123.462 620.852 115.669C620.852 107.876 614.535 101.559 606.742 101.559C598.949 101.559 592.632 107.876 592.632 115.669C592.632 123.462 598.949 129.779 606.742 129.779Z" fill="currentColor" />
                </svg>
              )}
              <span>{isWagonWheelLoading ? 'Loading...' : 'Wagon Wheel'}</span>
            </button>
            {wagonWheelNotice && (
              <span className="text-xs font-medium text-slate-500">{wagonWheelNotice}</span>
            )}
            {wagonWheelError && (
              <span className="text-xs font-medium text-red-600">{wagonWheelError}</span>
            )}
            <div className="flex bg-slate-50 p-1 rounded-lg border border-slate-100 w-full sm:w-auto">
              {['1st', '2nd'].map((inn) => (
                <button
                  key={inn}
                  onClick={() => { setActiveInnings(inn as any); setSearchTerm(""); }}
                  className={`flex-1 sm:flex-none px-4 md:px-6 py-1.5 text-xs font-bold rounded-md transition-all
                    ${activeInnings === inn ? 'bg-[#0F1117] text-white shadow-md' : 'text-slate-500 hover:text-slate-700'}`}
                >
                  {(inn === '1st' ? scorecard?.innings_1?.team_name : scorecard?.innings_2?.team_name)
                    || (inn === '1st' ? scorecard?.homeTeam : scorecard?.awayTeam)
                    || `${inn} Innings`}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="relative z-20">
          <div className="flex flex-wrap items-center gap-3 mb-6 pb-2 z-50">
            <div className="relative">
              <button 
                onClick={() => {
                  setIsFilterOpen(!isFilterOpen);
                  setFilterView('main');
                }}
                className="flex items-center gap-2 px-4 py-2 border border-slate-200 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <Volleyball className="w-4 h-4 text-slate-400" />
                Ball By Ball Tagging
                <ChevronDown className="w-4 h-4 text-slate-400" />
              </button>
            </div>

            {isFilterOpen && (
              <div className="absolute top-full left-0 mt-2 w-[min(20rem,calc(100vw-3rem))] bg-white rounded-xl shadow-2xl border border-slate-200 p-4 z-[9999]">
                <div className="flex justify-between items-center mb-4">
                  <div className="flex items-center gap-2">
                    {filterView !== 'main' && (
                      <ChevronLeft 
                        className="w-5 h-5 cursor-pointer hover:text-black" 
                        onClick={(e) => { e.stopPropagation(); setFilterView('main'); }} 
                      />
                    )}
                    <h3 className="font-bold text-slate-800">Ball By Ball Tagging</h3>
                  </div>
                  <X 
                    className="w-4 h-4 cursor-pointer text-slate-400 hover:text-black" 
                    onClick={(e) => { e.stopPropagation(); setIsFilterOpen(false); }} 
                  />
                </div>
                
                <div className="max-h-[400px] overflow-y-auto pr-2" onClick={(e) => e.stopPropagation()}>
                  {renderFilterContent()}
                </div>

                <div className="mt-4 pt-4 border-t flex gap-2">
                  <button className="flex-1 py-2 text-sm font-bold border border-slate-200 rounded-lg hover:bg-slate-50 text-slate-900" onClick={clearAllFilters}>
                    Clear All
                  </button>
                  <button className="flex-1 py-2 text-sm font-bold bg-black text-white rounded-lg hover:bg-slate-800" onClick={(e) => { e.stopPropagation(); setFilters(draftFilters); setIsFilterOpen(false); }}>
                    Apply
                  </button>
                </div>
              </div>
            )}

            <div className="relative">
              <button 
                onClick={() => setIsAppealOpen(!isAppealOpen)}
                className="flex items-center gap-2 px-4 py-2 border border-slate-200 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <UserCheck className="w-4 h-4 text-slate-400" />
                Appeals Tagging
                <ChevronDown className="w-4 h-4 text-slate-400" />
              </button>

              {isAppealOpen && (
                <div className="absolute top-full left-0 mt-2 w-72 bg-white rounded-xl shadow-2xl border border-slate-200 p-4 z-[9999]">
                  <div className="flex justify-between items-center mb-4">
                    <div className="flex items-center gap-2">
                      <UserCheck className="w-5 h-5 text-slate-400" />
                      <h3 className="font-bold text-slate-800">Appeal Tagging</h3>
                    </div>
                    <button onClick={(e) => { e.stopPropagation(); setIsAppealOpen(false); }} className="text-slate-400 hover:text-black transition-colors">
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  
                  <div className="space-y-1">
                    {Object.keys(filterOptions).map((displayName) => (
                      <label key={displayName} className="flex items-center gap-3 p-2 hover:bg-slate-50 rounded cursor-pointer font-medium border border-transparent text-slate-900">
                        <input 
                          type="checkbox" 
                          className="w-4 h-4 rounded border-slate-300 accent-violet-600"
                          checked={!!tempAppealFilters[displayName]}
                          onChange={() => setTempAppealFilters(prev => ({ ...prev, [displayName]: !prev[displayName] }))}
                        /> 
                        {decisionLabel(displayName)}
                      </label>
                    ))}
                  </div>

                  <div className="mt-4 pt-4 border-t flex gap-2">
                    <button className="flex-1 py-2 text-sm font-bold border border-slate-200 rounded-lg hover:bg-slate-50 text-slate-900" onClick={() => setTempAppealFilters(prev => Object.keys(prev).reduce((acc, k) => ({...acc, [k]: false}), {}))}>
                      Clear All
                    </button>
                    <button className="flex-1 py-2 text-sm font-bold bg-black text-white rounded-lg hover:bg-slate-800" onClick={() => { setAppealFilters(tempAppealFilters); setIsAppealOpen(false); }}>
                      Apply
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="relative w-full sm:w-64" ref={dropdownRef}>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-600" />
                <input
                  type="text"
                  placeholder="Search Key Moments..."
                  value={displayValue}
                  onChange={(e) => {
                    const rawValue = e.target.value.toLowerCase().replace(/ /g, '_');
                    setCelebrationSearch(rawValue);
                    setDisplayValue(e.target.value);
                    setShowSuggestions(true);
                  }}
                  onFocus={() => setShowSuggestions(true)}
                  className="w-full pl-9 pr-8 py-2 border border-slate-200 rounded-lg text-sm outline-none focus:ring-1 ring-blue-500 text-gray-900"
                />
                {(displayValue || celebrationSearch) && (
                  <button
                    type="button"
                    aria-label="Clear key moment search"
                    onClick={() => { setCelebrationSearch(""); setDisplayValue(""); setShowSuggestions(false); }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-full text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {showSuggestions && (
                <div className="absolute z-50 w-full mt-2 bg-white border border-slate-100 rounded-xl shadow-xl p-3 max-h-80 overflow-y-auto">
                  <p className="text-[10px] font-bold text-slate-400 uppercase mb-2">Key Moments</p>
                  <div className="flex flex-wrap gap-2 mb-4">
                    {BASE_MOMENTS.filter(m => m.includes(celebrationSearch.toLowerCase())).map((m) => (
                      <button key={m} onClick={() => { setCelebrationSearch(m); setShowSuggestions(false); }} className="px-2 py-1 bg-slate-100 hover:bg-blue-100 text-slate-700 text-[10px] font-bold rounded-md border border-slate-200 transition-colors">
                        {formatLabel(m)}
                      </button>
                    ))}
                  </div>

                  <p className="text-[10px] font-bold text-slate-400 uppercase mb-2">Milestones</p>
                  <div className="space-y-3">
                    {DYNAMIC_PREFIXES.map(prefix => (
                      <div key={prefix} className="flex items-center gap-2">
                        <span className="text-[10px] font-bold text-slate-500 w-20 uppercase">{prefix.replace('_', '')}</span>
                        <div className="flex gap-1 flex-wrap">
                          {MILESTONES.map(m => (
                            <button key={m} onClick={() => { setCelebrationSearch(`${prefix}${m}`); setShowSuggestions(false); }} className="px-2 py-1 bg-orange-50 hover:bg-orange-100 text-orange-600 text-[10px] font-bold rounded border border-orange-200 transition-colors">
                              {m}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <button 
              onClick={() => {
                const cleared = Object.keys(filters).reduce((acc, k) => ({...acc, [k]: false}), {});
                setFilters(cleared);
                setDraftFilters(cleared);
                const clearedAppeals = Object.keys(appealFilters).reduce((acc, k) => ({...acc, [k]: false}), {});
                setAppealFilters(clearedAppeals);
                setTempAppealFilters(clearedAppeals);
                setSelectedBatsman("");
                setPlayerSearchTerm("");
                setCelebrationSearch("");
                setDisplayValue("");
                setShowSuggestions(false);
              }}
              className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-500 hover:text-slate-900 border border-slate-200 rounded-lg"
            >
              <RefreshCwIcon className="w-4 h-4 text-slate-700" />
              Reset
            </button>

            <div className="flex flex-row items-center gap-2 border border-slate-200 rounded-lg px-3 py-1.5 overflow-hidden w-full sm:w-auto max-w-full">
              <span className="text-sm font-bold text-slate-900 whitespace-nowrap">Active Filter -</span>
              <div className="flex gap-2 overflow-x-auto no-scrollbar max-w-full">
                {activeFiltersList.length > 0 ? (
                  activeFiltersList.map((filter) => (
                    <div key={filter.id} className="flex items-center gap-1 bg-slate-100 px-3 py-1 rounded-lg border border-slate-200 text-xs text-slate-700 shadow-sm whitespace-nowrap">
                      {filter.label}
                      <button 
                        onClick={() => {
                          if (filter.category === 'batsman') {
                            setSelectedBatsman("");
                          } else if (filter.category === 'moment') {
                            setCelebrationSearch("");
                            setDisplayValue("");
                          } else if (filter.category === 'ball') {
                            setFilters(prev => ({ ...prev, [filter.id]: false }));
                            setDraftFilters(prev => ({ ...prev, [filter.id]: false }));
                          } else {
                            setAppealFilters(prev => ({ ...prev, [filter.id]: false }));
                          }
                        }}
                        className="hover:text-red-500 font-bold ml-1"
                      >
                        ×
                      </button>
                    </div>
                  ))
                ) : (
                  <span className="text-xs text-slate-400 italic">None</span>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-2">
          <div className="lg:col-span-2 space-y-3 max-h-[500px] overflow-y-auto pr-2 custom-scrollbar">
            {filteredTimelineKeys.length > 0 ? filteredTimelineKeys.map((key) => (
              <div key={key} className="flex items-center gap-3 sm:gap-6 p-2 sm:p-3 border border-slate-50 rounded-xl hover:bg-slate-50/50 transition-colors">
                <span className="font-bold text-slate-900 min-w-[56px] sm:min-w-[70px]">{key}</span>
                <div className="h-6 w-[1px] bg-slate-200" />
                <div className="flex p-2 gap-4 overflow-x-auto no-scrollbar">
                  {ballTimeline[key].sort((a, b) => a.id - b.id).map((ball) => {
                    const { label, bgColor } = getBallDisplay(ball);
                    const isSelected = selectedBallData?.id === ball.id;
                    const ballAppealKey = ball.is_superover
                      ? `SO${ball.superover_number}_${ball.over_number}`
                      : `${ball.over_number}${ball.is_wide ? "_WD" : ball.is_no_ball ? "_NB" : ""}`;
                    const ballAppeal: Appeal | undefined = appealLookup[ballAppealKey] || appealLookup[ball.over_number];
                    const hasAppeal = !!ballAppeal;
                    const hasTipInfo = hasAppeal || !!ball.mr_comments || !!ball.mr_judgement;

                    return (
                      <div
                        key={ball.id}
                        className="relative flex-shrink-0"
                        onMouseEnter={(e) => {
                          if (!hasTipInfo) return;
                          const r = e.currentTarget.getBoundingClientRect();
                          setBallTip({ ball, appeal: ballAppeal, x: r.left + r.width / 2, y: r.bottom });
                        }}
                        onMouseLeave={() => setBallTip(null)}
                      >
                        {hasAppeal && (
                          <span title="Appeal" className="absolute -top-2 -right-2 z-10 px-1 rounded bg-violet-600 text-white border border-violet-700 text-[8px] leading-3 font-bold uppercase pointer-events-none">
                            AP
                          </span>
                        )}
                        <button
                          onClick={() => setSelectedBallData(ball)}
                          className={`w-10 h-10 rounded-xl flex-shrink-0 flex items-center justify-center text-[12px] font-bold border-2 transition-all
                          ${isSelected ? 'ring-2 ring-offset-2 ring-green-400' : ''} ${bgColor}`}
                        >
                          {label}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )) : (
              <div className="py-20 text-center text-slate-400 font-medium italic">
                {searchTerm || playerSearchTerm ? `No results found` : "No data available."}
              </div>
            )}
          </div>
             
          <div className="lg:col-span-1">
            <div className="bg-white rounded-xl border border-slate-100 p-4 sm:p-5 lg:sticky lg:top-4 shadow-xs">
              
              {activeTab === 'referee' && canMrTools && (
                <div className="flex gap-2 mb-6">
                  <button 
                    onClick={() => setIsAddCommentOpen(true)}
                    disabled={!selectedBallData?.id}
                    className="flex-1 py-3 px-3 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 flex flex-col items-center justify-center gap-1.5 transition-all shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                  >
                    <MessageSquare className="w-5 h-5 text-slate-600" />
                    Add Comment
                  </button>
                  <button 
                    onClick={() => setIsMrJudgementOpen(true)}
                    disabled={!selectedBallData?.id}
                    className="flex-1 py-3 px-3 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 flex flex-col items-center justify-center gap-1.5 transition-all shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                  >
                    <ShieldAlert className="w-5 h-5 text-slate-600" />
                    MR Judgement
                  </button>
                </div>
              )}

              <h3 className="font-bold text-slate-900 mb-6">Ball Details</h3>
              {!selectedBallData ? (
                <p className="py-10 text-center text-sm text-slate-400 italic">
                  No ball data yet — details appear once scoring begins.
                </p>
              ) : (
              <>
              <div className="flex justify-between items-center mb-8 border-b border-gray-100 pb-4">
                <div>
                  <p className="text-md text-slate-600 mb-1">
                    {selectedBallData?.isSuperOver ? "Super Over Ball" : "Ball No."} 
                    <span className="text-lg font-semibold text-slate-900">
                      {selectedBallData?.isSuperOver 
                        ? ` : SO${selectedBallData?.superover_number || '1'} (${selectedBallData?.over_number})` 
                        : ` : ${selectedBallData?.over_number || '—'}`
                      }
                    </span>
                  </p>
                </div>
                <div className="h-10 w-[1px] bg-slate-100" />
                <div className="text-right">
                  <p className="text-md text-slate-600 mb-1">Outcome <span className="text-lg font-semibold text-slate-900">: {selectedBallData?.total_runs || 0} Runs</span></p>
                </div>
              </div>

              <div className="flex items-center justify-between bg-slate-50/50 p-4 rounded-xl mb-6 border-b border-gray-100">
                <div className="text-center">
                  <p className="text-[10px] text-slate-600 uppercase font-bold mb-1">Bowler</p>
                  <p className="font-bold text-slate-900">{selectedBallData?.bowler_name || '—'}</p>
                </div>
                <span className="text-slate-600 font-bold italic">VS</span>
                <div className="text-center">
                  <p className="text-[10px] text-slate-600 uppercase font-bold mb-1">Batsman</p>
                  <p className="font-bold text-slate-900">{selectedBallData?.batsman_name || '—'}</p>
                </div>
              </div>

              <div className="space-y-4">
                {[
                  { l: 'Length', v: selectedBallData?.balling_length || '—' },
                  { l: 'Area', v: selectedBallData?.fielding_type || '—' },
                  { l: 'Shot Type', v: selectedBallData?.shot_type || '—' },
                  { l: 'Wicket', v: selectedBallData?.is_wicket ? `Yes (${selectedBallData.wicket_type})` : 'No' },
                  { l: 'Extra Runs', v: selectedBallData?.extra_runs || 0 },
                ].map((item, i) => (
                  <div key={i} className="flex justify-between items-center">
                    <span className="text-sm text-slate-600 font-medium">{item.l}</span>
                    <span className={`text-sm font-bold ${item.l === 'Wicket' && selectedBallData?.is_wicket ? 'text-red-600' : 'text-slate-900'}`}>{item.v}</span>
                  </div>
                ))}
              </div>
              
              {activeTab === 'referee' ? (
                <button 
                  onClick={() => setIsTakeActionOpen(true)}
                  className="w-full mt-8 py-3 bg-[#0F1117] text-white rounded-xl font-bold text-xs hover:bg-slate-800 transition-all active:scale-95 shadow-lg shadow-slate-100 cursor-pointer"
                >
                  Take Action
                </button>
              ) : (
                <div className="flex gap-3 mt-8">
                  <Link className="flex-1" href={`/admin/analytics/${matchId}?ball=${selectedBallData?.over_number}&ballId=${selectedBallData?.id}&inning=${activeInnings}&isSuperOver=${!!selectedBallData?.isSuperOver}&soNumber=${selectedBallData?.superover_number || '1'}&isWide=${!!selectedBallData?.is_wide}&isNoBall=${!!selectedBallData?.is_noball}&batsman=${encodeURIComponent(selectedBallData?.batsman_name || 'N/A')}&bowler=${encodeURIComponent(selectedBallData?.bowler_name || 'N/A')}&outcome=${encodeURIComponent(getDisplayOutcome(selectedBallData))}`}>
                    <button className="w-full py-3 bg-[#0F1117] text-white rounded-xl font-bold text-xs hover:bg-slate-800 transition-all active:scale-95 shadow-lg shadow-slate-100 cursor-pointer">
                      Analyse Ball
                    </button>
                  </Link>
                  {selectedBallData && trajectoryBallIds.has(Number(selectedBallData.id)) ? (
                    <Link className="flex-1" href={`/admin/trajectory/${matchId}?ball=${selectedBallData?.over_number}&ballId=${selectedBallData?.id}&inning=${activeInnings}&isSuperOver=${!!selectedBallData?.isSuperOver}&soNumber=${selectedBallData?.superover_number || '1'}&batsman=${encodeURIComponent(selectedBallData?.batsman_name || 'N/A')}&bowler=${encodeURIComponent(selectedBallData?.bowler_name || 'N/A')}&outcome=${encodeURIComponent(getDisplayOutcome(selectedBallData))}`}>
                      <button className="w-full py-3 bg-white text-[#0F1117] border border-[#0F1117] rounded-xl font-bold text-xs hover:bg-slate-50 transition-all active:scale-95 shadow-lg shadow-slate-100 cursor-pointer">
                        Ball Trajectory
                      </button>
                    </Link>
                  ) : (
                    <button
                      disabled
                      title="This ball hasn't been marked by the ops team yet"
                      className="flex-1 py-3 bg-white text-slate-400 border border-slate-200 rounded-xl font-bold text-xs cursor-not-allowed"
                    >
                      Ball Trajectory
                    </button>
                  )}
                </div>
              )}
              </>
              )}
            </div>
          </div>
        </div>
      </div>
      )}

      {/* --- MATCH REFEREE ACTIONS TABLE SECTION (Only visible on Match Referee Tab) --- */}
      {activeTab === 'referee' && (
        <div className="bg-white rounded-2xl border border-slate-100 p-4 sm:p-6 shadow-xs animate-in fade-in duration-300">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4 border-b border-slate-100 pb-4">
            <h3 className="text-lg font-bold text-slate-900">Action Taken</h3>
            <div className="relative w-full sm:w-56 sm:ml-auto">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
              <input
                type="text"
                value={actionSearch}
                onChange={(e) => setActionSearch(e.target.value)}
                placeholder="Search..."
                className="w-full pl-9 pr-8 py-1.5 bg-slate-50 rounded-lg border border-slate-100 text-sm text-slate-700 outline-none focus:ring-1 focus:ring-blue-500"
              />
              {actionSearch && (
                <button
                  onClick={() => setActionSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  aria-label="Clear search"
                >
                  <X size={14} />
                </button>
              )}
            </div>
            <div className="flex bg-slate-50 p-1 rounded-lg border border-slate-100">
              {([
                { id: 'coc', label: 'CoC', count: cocCases.length },
                { id: 'suspect', label: 'Suspect', count: suspects.length },
                { id: 'key_moments', label: 'Key Moments', count: keyMoments.length },
              ] as const).map((t) => (
                <button
                  key={t.id}
                  onClick={() => { setActionTab(t.id); setActionSearch(''); }}
                  className={`px-4 py-1.5 text-xs font-bold rounded-md transition-all cursor-pointer ${
                    actionTab === t.id ? 'bg-[#0F1117] text-white shadow-md' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t.label} ({t.count})
                </button>
              ))}
            </div>
          </div>

          {actionTab === 'coc' && (
          <div className="overflow-x-auto overflow-y-auto max-h-[320px] custom-scrollbar">
            <table className="w-full min-w-[800px] text-left border-collapse">
              <thead className="bg-[#F8FAFC] text-[11px] font-bold text-slate-500 uppercase tracking-wider sticky top-0 z-10">
                <tr>
                  <th className="py-3 px-4">Over</th>
                  <th className="py-3 px-4">Ball</th>
                  <th className="py-3 px-4">Batter / Bowler</th>
                  <th className="py-3 px-4">Action(s) Taken</th>
                  <th className="py-3 px-4">Details</th>
                  <th className="py-3 px-4">By</th>
                  <th className="py-3 px-4">Time</th>
                  <th className="py-3 px-4">Videos</th>
                  {/* Actions column hidden for now
                  <th className="py-3 px-4 text-center">Actions</th>
                  */}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {isCocLoading ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-400 font-medium">
                      Loading CoC actions...
                    </td>
                  </tr>
                ) : filteredCoc.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-400 font-medium">
                      {actionQuery ? 'No CoC actions match your search.' : 'No CoC actions found for this match.'}
                    </td>
                  </tr>
                ) : (
                  filteredCoc.map((item) => {
                    const formattedDateObj = item.created_at ? new Date(item.created_at) : new Date();
                    const timeStr = formattedDateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                    const dateStr = formattedDateObj.toLocaleDateString();

                    // Over/ball notation now comes straight from the backend per-case.
                    const overNumberStr = item.over_number || null;
                    const overNumFloat = overNumberStr ? parseFloat(overNumberStr) : null;
                    const calculatedOver = overNumFloat !== null ? Math.floor(overNumFloat) + 1 : null;
                    const cocClips = flattenCocVideos(item.videos);

                    return (
                      <tr key={item.id} className="hover:bg-slate-50/60 transition-colors">
                        <td className="py-4 px-4 font-bold text-slate-900">{calculatedOver ?? '—'}</td>
                        <td className="py-4 px-4 font-semibold text-blue-600">{overNumberStr ?? '—'}</td>
                        <td className="py-4 px-4 font-medium text-slate-800">
                          {item.player || item.team ? (
                            <div>
                              <span className="font-bold text-slate-900">{item.player || "Team Incident"}</span>
                              {item.team && <p className="text-[11px] text-slate-500">{item.team}</p>}
                            </div>
                          ) : (
                            <span className="text-slate-400 italic">General Incident</span>
                          )}
                        </td>
                        <td className="py-4 px-4">
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-bold border border-slate-200">
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-500"></span>
                            {item.incident_category || item.offence_level || "Code of Conduct"}
                          </div>
                          {item.offence_level && item.incident_category && (
                            <p className="text-[10px] text-slate-400 font-semibold mt-0.5">{item.offence_level}</p>
                          )}
                        </td>
                        <td className="py-4 px-4 text-xs text-slate-600 font-medium whitespace-pre-line leading-relaxed max-w-xs">
                          {item.description || "No description provided."}
                        </td>
                        <td className="py-4 px-4">
                          <p className="font-bold text-slate-900 text-xs">{scorecard?.referee || "Match Referee"}</p>
                          <p className="text-[10px] text-slate-400 font-semibold">Referee</p>
                        </td>
                        <td className="py-4 px-4">
                          <p className="font-medium text-slate-700 text-xs">{timeStr}</p>
                          <p className="text-[10px] text-slate-400">{dateStr}</p>
                        </td>
                        <td className="py-4 px-4">
                          {cocClips.length === 0 ? (
                            <span className="text-slate-400 text-xs">—</span>
                          ) : (
                            <button
                              onClick={() => setCocVideoGallery({
                                isOpen: true,
                                title: item.incident_category || item.player || 'Code of Conduct',
                                clips: cocClips,
                                activeIndex: 0,
                              })}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-600 hover:bg-indigo-100 text-[11px] font-bold transition-colors cursor-pointer"
                            >
                              <Video size={12} />
                              {cocClips.length} Clip{cocClips.length > 1 ? 's' : ''}
                            </button>
                          )}
                        </td>
                        {/* Actions column hidden for now
                        <td className="py-4 px-4 text-center">
                          <div className="flex items-center justify-center gap-2">
                            <button title="Delete" className="p-1.5 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors cursor-pointer">
                              <Trash2 size={15} />
                            </button>
                            <button title="Edit" className="p-1.5 text-slate-400 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer">
                              <Edit2 size={15} />
                            </button>
                          </div>
                        </td>
                        */}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          )}

          {actionTab === 'suspect' && (
          <div className="overflow-x-auto overflow-y-auto max-h-[320px] custom-scrollbar">
            <table className="w-full min-w-[520px] text-left border-collapse">
              <thead className="bg-[#F8FAFC] text-[11px] font-bold text-slate-500 uppercase tracking-wider sticky top-0 z-10">
                <tr>
                  <th className="py-3 px-4">Over</th>
                  <th className="py-3 px-4">Ball Number</th>
                  <th className="py-3 px-4">Suspect</th>
                  <th className="py-3 px-4">Video</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {isSuspectLoading ? (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-slate-400 font-medium">Loading suspect actions...</td>
                  </tr>
                ) : filteredSuspects.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-slate-400 font-medium">{actionQuery ? 'No suspect actions match your search.' : 'No suspect actions found for this match.'}</td>
                  </tr>
                ) : (
                  filteredSuspects.map((item, idx) => {
                    const overFloat = item.over !== undefined && item.over !== null ? parseFloat(String(item.over)) : NaN;
                    const overDisplay = item.over_number ?? (Number.isNaN(overFloat) ? '—' : Math.floor(overFloat) + 1);
                    const clips = flattenSuspectVideos(item.video);
                    return (
                      <tr key={`${item.over}-${item.ball_number}-${idx}`} className="hover:bg-slate-50/60 transition-colors">
                        <td className="py-4 px-4 font-bold text-slate-900">{overDisplay}</td>
                        <td className="py-4 px-4 text-slate-700">{item.over ?? '—'}</td>
                        <td className="py-4 px-4">
                          <span className="inline-flex px-2.5 py-1 rounded-md bg-amber-50 text-amber-700 border border-amber-100 text-xs font-semibold">
                            {titleCaseSuspect(item.suspect) || '—'}
                          </span>
                        </td>
                        <td className="py-4 px-4">
                          {clips.length === 0 ? (
                            <span className="text-slate-400 text-xs">—</span>
                          ) : (
                            <button
                              onClick={() => setCocVideoGallery({
                                isOpen: true,
                                title: `Suspect — ${titleCaseSuspect(item.suspect)} (Over ${item.over})`,
                                clips,
                                activeIndex: 0,
                              })}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-600 hover:bg-indigo-100 text-[11px] font-bold transition-colors cursor-pointer"
                            >
                              <Video size={12} />
                              {clips.length} Clip{clips.length > 1 ? 's' : ''}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          )}

          {actionTab === 'key_moments' && (
          <div className="overflow-x-auto overflow-y-auto max-h-[320px] custom-scrollbar">
            <table className="w-full min-w-[520px] text-left border-collapse">
              <thead className="bg-[#F8FAFC] text-[11px] font-bold text-slate-500 uppercase tracking-wider sticky top-0 z-10">
                <tr>
                  <th className="py-3 px-4">Over</th>
                  <th className="py-3 px-4">Ball Number</th>
                  <th className="py-3 px-4">Key Moment</th>
                  <th className="py-3 px-4">Video</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {isKeyMomentLoading ? (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-slate-400 font-medium">Loading key moments...</td>
                  </tr>
                ) : filteredKeyMoments.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-slate-400 font-medium">{actionQuery ? 'No key moments match your search.' : 'No key moments found for this match.'}</td>
                  </tr>
                ) : (
                  filteredKeyMoments.map((item, idx) => {
                    const overFloat = item.over !== undefined && item.over !== null ? parseFloat(String(item.over)) : NaN;
                    const overDisplay = item.over_number ?? (Number.isNaN(overFloat) ? '—' : Math.floor(overFloat) + 1);
                    const clips = flattenSuspectVideos(item.video ?? item.videos, 'key_moments');
                    const label = keyMomentLabel(item);
                    return (
                      <tr key={`${item.over}-${item.ball_number}-${idx}`} className="hover:bg-slate-50/60 transition-colors">
                        <td className="py-4 px-4 font-bold text-slate-900">{overDisplay}</td>
                        <td className="py-4 px-4 text-slate-700">{item.over ?? '—'}</td>
                        <td className="py-4 px-4">
                          {label ? (
                            <span className="inline-flex px-2.5 py-1 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-100 text-xs font-semibold">
                              {titleCaseSuspect(label)}
                            </span>
                          ) : (
                            <span className="text-slate-400 text-xs">—</span>
                          )}
                        </td>
                        <td className="py-4 px-4">
                          {clips.length === 0 ? (
                            <span className="text-slate-400 text-xs">—</span>
                          ) : (
                            <button
                              onClick={() => setCocVideoGallery({
                                isOpen: true,
                                title: `Key Moment — ${titleCaseSuspect(label)} (Over ${item.over})`,
                                clips,
                                activeIndex: 0,
                              })}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-600 hover:bg-indigo-100 text-[11px] font-bold transition-colors cursor-pointer"
                            >
                              <Video size={12} />
                              {clips.length} Clip{clips.length > 1 ? 's' : ''}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          )}
        </div>
      )}

      {ballTip && (
        <div
          className="fixed z-[60] w-64 -translate-x-1/2 rounded-xl border border-slate-200 bg-white p-3 text-left shadow-xl pointer-events-none"
          style={{ left: Math.min(Math.max(ballTip.x, 140), (typeof window !== 'undefined' ? window.innerWidth : 1200) - 140), top: ballTip.y + 8 }}
        >
          <p className="mb-1.5 text-xs font-bold text-slate-900">Ball {ballTip.ball.over_number}</p>
          <div className="space-y-1 text-xs text-slate-700">
            {ballTip.appeal && (
              <p className="font-semibold">
                <span className="text-slate-500">Appeal : </span>
                {[ballTip.appeal.appeal_type, ballTip.appeal.status].filter(Boolean).join(' • ')}
                {ballTip.appeal.metadata?.umpire ? ` (${ballTip.appeal.metadata.umpire})` : ''}
              </p>
            )}
            {ballTip.ball.mr_comments && (
              <p className="max-h-20 overflow-hidden break-words font-semibold">
                <span className="text-slate-500">Comment : </span>{String(ballTip.ball.mr_comments)}
              </p>
            )}
            {ballTip.ball.mr_judgement && (
              <p className="max-h-20 overflow-hidden break-words font-semibold">
                <span className="text-slate-500">Judgement : </span>{String(ballTip.ball.mr_judgement)}
              </p>
            )}
          </div>
        </div>
      )}

      {/* --- ADD COMMENT MODAL COMPONENT RENDER --- */}
      <AddCommentModal 
        isOpen={isAddCommentOpen} 
        onClose={() => setIsAddCommentOpen(false)} 
        ballInfo={selectedBallData} 
        matchId={matchId} 
        matchData={scorecard}
        existingComment={selectedBallData?.mr_comments}
        onConfirm={(comment) => patchBall(selectedBallData?.id, { mr_comments: comment })} 
      />

      {/* --- MR JUDGEMENT MODAL COMPONENT RENDER --- */}
      <MrJudgementModal 
        isOpen={isMrJudgementOpen} 
        onClose={() => setIsMrJudgementOpen(false)} 
        matchId={matchId} 
        ballId={selectedBallData?.id} 
        existingJudgement={selectedBallData?.mr_judgement}
        onConfirm={(judgement) => patchBall(selectedBallData?.id, { mr_judgement: judgement })} 
      />

      {/* --- TAKE ACTION 5-TAB MODAL COMPONENT RENDER --- */}
      <RefereeActionModal 
        isOpen={isTakeActionOpen} 
        onClose={() => setIsTakeActionOpen(false)} 
        matchId={matchId}
        ballInfo={selectedBallData ? { ...selectedBallData, innings: activeInnings === '1st' ? 1 : 2 } : null} 
        matchData={scorecard}
        onSaveAction={async () => {
          // A Take Action submit (CoC, appeal, ...) just changed server data —
          // reload the CoC table and appeals right away instead of waiting
          // for a page refresh.
          await Promise.all([
            fetchCocCases(true),
            fetchSuspects(true),
            fetchKeyMoments(true),
            fetchAppeals().then((data) => data && setAppeals(data)),
          ]);
        }}
      />

      {/* --- CoC VIDEO GALLERY MODAL --- */}
      {cocVideoGallery.isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-[32px] shadow-2xl w-full max-w-[800px] overflow-hidden relative flex flex-col p-6 text-black">
            <button
              onClick={() => setCocVideoGallery({ isOpen: false, title: '', clips: [], activeIndex: 0 })}
              className="absolute top-6 right-6 text-black hover:text-gray-600 w-9 h-9 flex items-center justify-center rounded-full border border-gray-100 bg-gray-50 hover:bg-gray-100 transition-colors cursor-pointer z-10"
            >
              <X size={18} />
            </button>

            <h3 className="text-lg font-bold text-slate-900 pr-12 mb-4">{cocVideoGallery.title}</h3>

            <div className="w-full h-[400px] bg-black rounded-2xl relative overflow-hidden flex items-center justify-center mb-4">
              {cocVideoGallery.clips[cocVideoGallery.activeIndex]?.url ? (
                <video
                  key={cocVideoGallery.clips[cocVideoGallery.activeIndex].key}
                  src={cocVideoGallery.clips[cocVideoGallery.activeIndex].url}
                  controls
                  autoPlay
                  className="w-full h-full object-contain"
                />
              ) : (
                <p className="text-slate-400 text-sm">No video source available</p>
              )}
            </div>

            {cocVideoGallery.clips.length > 1 && (
              <div className="flex gap-3 overflow-x-auto pb-1 custom-scrollbar">
                {cocVideoGallery.clips.map((clip, idx) => (
                  <button
                    key={clip.key}
                    onClick={() => setCocVideoGallery(prev => ({ ...prev, activeIndex: idx }))}
                    className={`shrink-0 w-28 rounded-lg overflow-hidden border-2 transition-colors ${
                      idx === cocVideoGallery.activeIndex ? 'border-indigo-500' : 'border-transparent'
                    }`}
                  >
                    <div className="w-28 h-16 bg-slate-900 flex items-center justify-center relative">
                      <Play size={14} className="text-white fill-white drop-shadow-md" />
                    </div>
                    <p className="text-[10px] font-semibold text-slate-600 mt-1 truncate">
                      {clip.tag} · {clip.clipLabel}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Wagon Wheel 3D Modal */}
      <WagonWheelModal
        isOpen={isWagonWheelOpen}
        onClose={() => setIsWagonWheelOpen(false)}
        batsmanName={selectedBatsman || 'All Batsmen'}
        data={wagonWheelData || undefined}
        subtitle={wagonWheelSubtitle}
        notOut={!!wagonWheelBatsman && !wagonWheelBatsman.outdetails}
      />

    </div>
  );
};

export default MatchAnalysis;
// "use client";

// import React, { useState, useEffect, useMemo,useRef } from 'react';
// import { Search, ChevronDown, ChevronUp, Volleyball, RefreshCwIcon, UserCheck, ChevronLeft, X, ChevronRight } from 'lucide-react';
// import Link from 'next/link';

// interface MatchAnalysisProps {
//   matchId: string;
// }

// // 1. First, define the base 'Appeal' interface
// interface Appeal {
//   id: number;
//   ball_id: number;
//   appeal_type: string;
//   over_number: string;
//   innings: number;
//   is_superover?: boolean;
//   superover_number?: number;
//   status: string;
//   metadata?: {
//     umpire?: string;
//   };
// }

// // 2. Now 'Appeal' is known, so this will work without errors
// interface AppealData {
//   match_id: string;
//   innings: number;
//   main_match_appeals: Appeal[]; 
//   superover_appeals: Appeal[];
//   count: number;
// }

// // 3. This will also work now
// interface AppealLookup {
//   [key: string]: Appeal;
// }

// interface ActiveFilter {
//   id: string;
//   category: 'ball' | 'appeal';
//   label: string;
// }

// const MatchAnalysis: React.FC<MatchAnalysisProps> = ({ matchId }) => {
//   const [isViewMore, setIsViewMore] = useState(false);
//   const [activeInnings, setActiveInnings] = useState<'1st' | '2nd'>('1st');
//   const [matchData, setMatchData] = useState<any>(null);
//   const [scorecard, setScorecard] = useState<any>(null);
//   // Use "as AppealData | null" to handle the initial empty state
// const [appeals, setAppeals] = useState<AppealData | null>(null);
//   const [inningBalls, setInningBalls] = useState<any[]>([]);
//   const [superoverBalls, setSuperoverBalls] = useState<any[]>([]);
//   const [selectedBallData, setSelectedBallData] = useState<any>(null);
//   const [loading, setLoading] = useState(true);
//   const [searchTerm, setSearchTerm] = useState("");
//   const [playerSearchTerm, setPlayerSearchTerm] = useState("");
//   const [celebrationSearch, setCelebrationSearch] = useState("");

//   const LENGTHS = ['Yorker', 'Bouncer', 'Full', 'Half Volley', 'Good', 'Full Toss', 'Short'];
// const VARIATIONS = ['Inswinger', 'Outswinger', 'Seam Up', 'Cross Seam', 'Late in', 'Scrambled Seam', 'Late Out', 'Slower', 'Reverse Swing', 'Off Cutter', 'Leg Cutter', 'Back Off Hand', 'Knuckle', 'Split Finger', 'Beamer', 'Wide Yorker'];
// const SHOTS = ['Cover Drive', 'Drive', 'Punch', 'Insight-Out', 'Cut Shot', 'Square Cut', 'Late Cut', 'Upper Cut', 'Slash', 'Straight Drive', 'Defence', 'Flick', 'Outside Edge', 'Pull', 'Sweep', 'Paddle Sweep', 'Leg Glance', 'On Drive', 'Reverse Sweep', 'Switch Hit', 'Scoop', 'Ramp Shot', 'Pick Up Shot', 'Helicopter Shot', 'Inside Edge', 'Top Edge'];
// const SUSPECTS = ["chucking", "ball_tampering", "time_wasting", "dangerous_delivery", "beamer"];
// const RUNS = ['1', '2', '3','0'];
// const EXTRAS = ['Wide', 'No Ball', 'Leg Bye', 'Bye'];

//   // 1. All available filter keys
// //const filterKeys = [ 'Boundaries', 'Yorker', 'Bouncer', 'Full', 'Half Volley', 'Good', 'Full Toss', 'Short', 'Inswinger', 'Outswinger', 'Seam Up', 'Cross Seam', 'Late in', 'Scrambled Seam', 'Late Out', 'Slower', 'Reverse Swing', 'Off Cutter', 'Leg Cutter', 'Back Off Hand', 'Knuckle', 'Split Finger', 'Beamer', 'Wide Yorker', 'Cover Drive', 'Drive', 'Punch', 'Insight-Out', 'Cut Shot', 'Square Cut', 'Late Cut', 'Upper Cut', 'Slash', 'Straight Drive', 'Defence', 'Flick', 'Outside Edge', 'Pull', 'Sweep', 'Paddle Sweep', 'Leg Glance', 'On Drive', 'Reverse Sweep', 'Switch Hit', 'Scoop', 'Ramp Shot', 'Pick Up Shot', 'Helicopter Shot', 'Inside Edge', 'Top Edge', 'Deep Cover', 'Long Off', 'Long On', 'Deep Mid Wicket', 'Deep Square Leg', 'Deep Fine Leg', 'Third Man', 'Deep Point', 'Suspect Actions', "chucking", "ball_tampering", "time_wasting", "dangerous_delivery", "beamer"];
// const filterKeys = [
//   ...LENGTHS, 
//   ...VARIATIONS, 
//   ...SHOTS, 
//   ...SUSPECTS, 
//   ...RUNS,          // Added
//   ...EXTRAS,        // Added
//   'Boundaries', 
//   'Other Length', 
//   'Other Variation', 
//   'Other Shot', 
//   'Other Suspect'
// ];
// // 2. Define State
// // Change this line in your component:
// const [filters, setFilters] = useState<Record<string, boolean>>(() => 
//   filterKeys.reduce((acc, key) => ({ ...acc, [key]: false }), {})
// );

// // Add this:
// const [draftFilters, setDraftFilters] = useState(filters);

// // Update your handleToggle to modify draftFilters instead of real filters:
// const handleToggle = (key: string) => {
//   setDraftFilters(prev => ({ ...prev, [key]: !prev[key] }));
// };

// const clearAllFilters = (e: React.MouseEvent) => {
//   e.stopPropagation();
//   const emptyFilters = filterKeys.reduce((acc, key) => ({ ...acc, [key]: false }), {});
//   setDraftFilters(emptyFilters); // Reset the visual checkboxes
//   setFilters(emptyFilters);      // Reset the actual active filter
// };

// // Keep your existing state and add:
// const [isAppealOpen, setIsAppealOpen] = useState(false);
// const [appealFilters, setAppealFilters] = useState<Record<string, boolean>>({
//   "Umpire's Call": false,
//   "Stay": false,
//   "Overturned": false,
//   "Umpire 1":false,
//   "umpire 2":false,
  
// });

// const u1Name = scorecard?.umpire1 || "Umpire 1";
// const u2Name = scorecard?.umpire2 || "Umpire 2";

// // 2. Map of internal keys vs Display names
// const filterOptions = useMemo(() => ({
//   "Umpire's Call": "Umpire's Call",
//   "Stay": "Stay",
//   "Overturned": "Overturned",
//   [u1Name]: "Umpire 1", // Key is the name, Value is the mapping type
//   [u2Name]: "Umpire 2"
// }), [u1Name, u2Name]);

// const [tempAppealFilters, setTempAppealFilters] = useState(appealFilters);

// // Update temp state whenever the dropdown is opened to sync with current active filters
// useEffect(() => {
//   if (isAppealOpen) {
//     setTempAppealFilters(appealFilters);
//   }
// }, [isAppealOpen, appealFilters]);

//   const SCORING_API_BASE = process.env.NEXT_PUBLIC_Backend_URL || "http://localhost:5500/api/v1";
// const fetchAppeals = async () => {
//   if (!matchData?.scoring_match_id) return;
//       const innNum = activeInnings === '1st' ? 1 : 2;
//   try {
//     // Constructing the URL with query parameters
//     const url = `${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/matches/${matchData.scoring_match_id}/appeals?innings=${innNum}`;
    
//     const response = await fetch(url, {
//       method: 'GET',
//       headers: {
//
//         "Content-Type": "application/json",
         
//       }
//     });

//     if (!response.ok) {
//       throw new Error(`Error fetching appeals: ${response.statusText}`);
//     }

//     const data = await response.json();
//     console.log("Appeals Data:", data);
//     return data;
    
//   } catch (err) {
//     console.error("Appeals Fetch Error:", err);
//     return [];
//   }
// };
// useEffect(() => {
//   const getAppeals = async () => {
//     if (!matchData?.scoring_match_id) return;
    
//     const innNum = activeInnings === '1st' ? 1 : 2;
//     const data = await fetchAppeals();
//     console.log(`Appeals Data for ${activeInnings} Innings:`, data);
//     setAppeals(data);
//   };
  
//   getAppeals();
// }, [matchData, activeInnings]);
//   useEffect(() => {
//     const fetchInitialData = async () => {
//       try {
//         setLoading(true);
//         const mRes = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/matches/${matchId}`, { credentials: 'include' });
//         const associationData = await mRes.json();
//         setMatchData(associationData);
//         console.log("Association Data:", associationData);

//         if (associationData?.scoring_match_id) {
//           //const sRes = await fetch(`${SCORING_API_BASE}/matches/${associationData.scoring_match_id}/scorecard`);
//           const sRes = await fetch(`${SCORING_API_BASE}/api/v1/matches/${associationData.scoring_match_id}/scorecard`, {
//   headers: {
//
//   }
// });
//           if (sRes.ok) {
//   const scDataArray = await sRes.json();
  
//   // Ensure the array is not empty before accessing index 0
//   if (Array.isArray(scDataArray) && scDataArray.length > 0) {
//     const scData = scDataArray[0]; 
//     setScorecard(scData);
//     console.log("Scorecard Data:", scData);
//   } else {
//     console.warn("Received empty or invalid scorecard data");
//   }
// }
//         }
//       } catch (err) {
//         console.error("Fetch Error:", err);
//       } finally {
//         setLoading(false);
//       }
//     };
//     fetchInitialData();
//   }, [matchId]);

//   useEffect(() => {
//     const fetchBalls = async () => {
//       if (!matchData?.scoring_match_id) return;
//       const innNum = activeInnings === '1st' ? 1 : 2;
//       try {
//         //const bRes = await fetch(`${SCORING_API_BASE}/matches/${matchData.scoring_match_id}/innings/${innNum}/balls`);
//         const bRes = await fetch(`${SCORING_API_BASE}/api/v1/matches/${matchData.scoring_match_id}/innings/${innNum}/balls`, {
//   method: 'GET', // or your required method
//   headers: {
//
//     "Content-Type": "application/json" // Include if your API requires it
//   }
// });
//         if (bRes.ok) {
//           const data = await bRes.json();
//           console.log(`Balls Data for ${activeInnings} Innings:`, data);
//           const balls = data.balls || [];
//           const soBalls = data.superover_balls || [];
//           setInningBalls(balls);
//           setSuperoverBalls(soBalls);
//           if (balls.length > 0) setSelectedBallData(balls[0]);
//         }
//       } catch (err) {
//         console.error("Ball Fetch Error:", err);
//       }
//     };
//     fetchBalls();
//   }, [activeInnings, matchData]);

//   // Sort batsmen by runs for Key Performers
//   const topBatsmen = useMemo(() => {
//   // Determine which inning data to use
//   const targetInning = activeInnings === '1st' ? scorecard?.innings_1 : scorecard?.innings_2;
  
//   if (!targetInning?.batsmen) return [];

//   return [...targetInning.batsmen]
//     .sort((a, b) => b.runs - a.runs)
//     .slice(0, 4);
// }, [scorecard, activeInnings]); 


// // const appealLookup = useMemo(() => {
// //   const map: Record<string, Appeal> = {};

// //   const appealList = appeals?.main_match_appeals || [];

// //   appealList.forEach((appeal: Appeal) => {
// //     const type = appeal.appeal_type?.trim();
// //     const status = appeal.status?.trim() || "";

// //     let key = appeal.over_number;

// //     // Only append suffix if the appeal was NOT overturned
// //     if (status !== "Overturned") {
// //       if (type === "Wide") {
// //         key += "_WD";
// //       } else if (type === "No Ball") {
// //         key += "_NB";
// //       }
// //     }

// //     map[key] = {
// //       ...appeal,
// //       status,
// //     };
// //   });

// //   console.log("Appeal Lookup:", map);

// //   return map;
// // }, [appeals]);

// // Combine balls and appeals

// const appealLookup = useMemo(() => {
//   const map: Record<string, Appeal> = {};

//   // Combine both arrays
//   const appealList = [
//     ...(appeals?.main_match_appeals || []),
//     ...(appeals?.superover_appeals || [])
//   ];

//   appealList.forEach((appeal: Appeal) => {
//     const type = appeal.appeal_type?.trim();
//     const status = appeal.status?.trim() || "";

//     // Generate Key: Use SO prefix for superovers, otherwise use over_number
//     let key = appeal.innings === 1 && appeal.is_superover 
//       ? `SO${appeal.superover_number}_${appeal.over_number}` 
//       : appeal.over_number;

//     // Only append suffix if NOT overturned
//     if (status !== "Overturned") {
//       if (type === "Wide") key += "_WD";
//       else if (type === "No Ball") key += "_NB";
//     }

//     map[key] = { ...appeal, status };
//   });

//   return map;
// }, [appeals]);


// const allBalls = useMemo(() => {
//   return [...inningBalls, ...superoverBalls].map(b => ({
//     ...b,
//     isSuperOver: !!b.superover_number // Add a flag for easy checking
//   }));
// }, [inningBalls, superoverBalls]);


// const filteredBalls = useMemo(() => {
//   const activeFilters = Object.keys(filters).filter(key => filters[key]);
//   const activeAppealFilters = Object.keys(appealFilters).filter(key => appealFilters[key]);

//   // Normalize search term
//   const celebSearch = celebrationSearch.trim().toLowerCase();
//   const playerSearch = searchTerm.trim().toLowerCase();
//   const pSearch = playerSearchTerm.trim().toLowerCase();

//   return allBalls.filter(ball => {
    
//     // ------------------------
//     // Search Filters (Name + Celebration)
//     // ------------------------
//     const matchesName = !playerSearch || 
//       ball.batsman_name?.toLowerCase().includes(playerSearch) || 
//       ball.bowler_name?.toLowerCase().includes(playerSearch);
    
//     const matchesPlayerName = !pSearch || 
//       ball.batsman_name?.toLowerCase().includes(pSearch) || 
//       ball.bowler_name?.toLowerCase().includes(pSearch);

//     const celebrations = Array.isArray(ball.celebrations) ? ball.celebrations : (ball.celebrations ? [ball.celebrations] : []);
//     const matchesCelebration = !celebSearch || celebrations.some((c: string) => c.toLowerCase().includes(celebSearch));

//     // ------------------------
//     // Standard/Checkbox Filters
//     // ------------------------
//     const matchesStandard =
//       activeFilters.length === 0 ||
//       activeFilters.some(filterKey => {
//         // Run Filters
//         if (filterKey === "1") return ball.total_runs === 1;
//         if (filterKey === "2") return ball.total_runs === 2;
//         if (filterKey === "3") return ball.total_runs === 3;
//         if (filterKey === "0") return ball.total_runs === 0;

//         // Extra Filters (Ensure these keys match your API response properties)
//         if (filterKey === "Wide") return ball.is_wide || ball.wide_runs > 0;
//         if (filterKey === "No Ball") return ball.is_no_ball;
//         if (filterKey === "Leg Bye") return ball.is_leg_bye;
//         if (filterKey === "Bye") return ball.is_bye;
        
//         // Boundaries
//         if (filterKey === "Boundaries") return ball.is_boundary;

//         // Logic for "Other"
//         if (filterKey === "Other Length") return ball.balling_length && !LENGTHS.some(l => l.toLowerCase() === ball.balling_length.toLowerCase());
//         if (filterKey === "Other Variation") return ball.balling_variation && !VARIATIONS.some(v => v.toLowerCase() === ball.balling_variation.toLowerCase());
//         if (filterKey === "Other Shot") return ball.shot_type && !SHOTS.some(s => s.toLowerCase() === ball.shot_type.toLowerCase());
//         if (filterKey === "Other Suspect") return ball.suspect && !SUSPECTS.some(s => s.toLowerCase() === ball.suspect.toLowerCase());

//         // Default Match
//         const val = filterKey.toLowerCase();
//         return (
//           ball.balling_length?.toLowerCase() === val ||
//           ball.balling_variation?.toLowerCase() === val ||
//           ball.shot_type?.toLowerCase() === val ||
//           ball.fielding_type?.toLowerCase() === val ||
//           ball.suspect?.toLowerCase() === val
//         );
//       });

//     // ------------------------
//     // Appeal Filters
//     // ------------------------
//     // (Your existing appeal logic remains here)
//     const appealKey = ball.is_superover 
//       ? `SO${ball.superover_number}_${ball.over_number}`
//       : `${ball.over_number}${ball.is_wide ? "_WD" : ball.is_no_ball ? "_NB" : ""}`;

//     let appeal = appealLookup[appealKey] || appealLookup[ball.over_number];

//     const matchesAppeal =
//       activeAppealFilters.length === 0 ||
//       (appeal &&
//         activeAppealFilters.some((filterKey) => {
//           if (["Stay", "Umpire's Call", "Overturned"].includes(filterKey)) return appeal.status === filterKey;
//           const u1 = scorecard?.umpire1;
//           const u2 = scorecard?.umpire2;
//           const currentUmpire = appeal.metadata?.umpire;
//           if (filterKey === u1) return currentUmpire === u1;
//           if (filterKey === u2) return currentUmpire === u2;
//           return false;
//         }));

//     // ------------------------
//     // Final Calculation
//     // ------------------------
//     return matchesName && matchesPlayerName && matchesCelebration && matchesStandard && matchesAppeal;
//   });
// }, [
//   inningBalls,
//   filters,
//   appealFilters,
//   appealLookup,
//   scorecard,
//   celebrationSearch,
//   searchTerm,
//   playerSearchTerm // Added as dependency
// ]);




// const ballTimeline = useMemo(() => {
//   const map: Record<string, any[]> = {};
  
//   filteredBalls.forEach((ball) => {
//     let key;
//     if (ball.isSuperOver) {
//       key = `SO-${ball.superover_number}`; // e.g., "SO-1", "SO-2"
//     } else {
//       const [over, ballNo] = ball.over_number.split('.').map(Number);
//       key = `Over ${ballNo === 0 ? over : over + 1}`;
//     }

//     if (!map[key]) map[key] = [];
//     map[key].push(ball);
//   });

//   return map;
// }, [filteredBalls]);
// // Get all keys and sort them properly
// const sortedTimelineKeys = useMemo(() => {
//   return Object.keys(ballTimeline).sort((a, b) => {
//     const isASO = a.startsWith("SO");
//     const isBSO = b.startsWith("SO");
    
//     if (isASO && !isBSO) return 1;  // Put Super Overs at the bottom
//     if (!isASO && isBSO) return -1;
    
//     // Sort numerically for the same category
//     return parseInt(a.replace(/\D/g, '')) - parseInt(b.replace(/\D/g, ''));
//   });
// }, [ballTimeline]);
//   const filteredTimelineKeys = useMemo(() => {
//   // Use the pre-sorted keys (Over 1, Over 2, SO-1...)
//   const allKeys = sortedTimelineKeys;
  
//   if (!searchTerm.trim()) return allKeys;

//   return allKeys.filter(key => {
//     // Check if the search term matches the label (e.g., "1" matches "Over 1")
//     // This removes all non-digit characters to compare just the numbers
//     const keyNumber = key.replace(/\D/g, ''); 
//     return keyNumber.includes(searchTerm.trim());
//   });
// }, [sortedTimelineKeys, searchTerm]);

//   const getBallDisplay = (ball: any) => {
//   let label = ball.total_runs.toString();
//   let bgColor = "bg-slate-200 border-slate-100 text-slate-700";
// // A boundary should only be blue if it's "clean" (no extras, no wickets)
// const isBoundary = (ball.is_boundary ) && 
//                    !ball.is_wide && 
//                    !ball.is_no_ball && 
//                    !ball.is_bye && 
//                    !ball.is_leg_bye && 
//                    !ball.is_wicket;
//   // 1. Wicket Logic (Highest Priority - Always Red)
//   if (ball.is_wicket) {
//     bgColor = "bg-red-200 border-red-100 text-red-600";
    
//     // Construct label for wicket combinations
//     let wicketLabel = "W";
    
//     if (ball.is_no_ball) wicketLabel = `NB+W`;
//     else if (ball.is_wide) wicketLabel = `WD+W`;
    
//     // Append runs if any (e.g., W+1, NB+W+2)
//     if (ball.total_runs > 0) {
//       label = `${wicketLabel}+${ball.total_runs}`;
//     } else {
//       label = wicketLabel;
//     }
//   } 
  
//   // 2. Boundary Logic (Blue)
//   else if ( isBoundary) {
//     label = ball.batsman_runs.toString();
//     bgColor = "bg-blue-200 border-blue-100 text-blue-600";
//   } 
//   // 3. Extra Logic (Yellow)
//   else if (ball.is_wide || ball.is_no_ball || ball.is_bye || ball.is_leg_bye) {
//     bgColor = "bg-yellow-200 border-yellow-100 text-yellow-600";
    
//     if (ball.is_no_ball) {
//       label = ball.batsman_runs > 0 ? `NB+${ball.batsman_runs}` : "NB";
//     } else if (ball.is_wide) {
//       label = ball.total_runs > 1 ? `WD+${ball.total_runs - 1}` : "WD";
//     } else if (ball.is_leg_bye) {
//       label = ball.total_runs > 0 ? `LB+${ball.total_runs}` : "LB";
//     } else if (ball.is_bye) {
//       label = ball.total_runs > 0 ? `B+${ball.total_runs}` : "B";
//     }
//   }

//   return { label, bgColor };
// };

//   const status = useMemo(() => {
//     if (!matchData?.date) return { text: "N/A", color: "bg-slate-400" };
//     const today = new Date(); today.setHours(0, 0, 0, 0);
//     const mDate = new Date(matchData.date); mDate.setHours(0, 0, 0, 0);
//     if (mDate.getTime() === today.getTime()) return { text: "LIVE", color: "bg-red-600" };
//     if (mDate.getTime() > today.getTime()) return { text: "UPCOMING", color: "bg-blue-600" };
//     return { text: "FINISHED", color: "bg-green-500" };
//   }, [matchData]);

//   const currentInningsData = activeInnings === '1st' ? scorecard?.innings_1 : scorecard?.innings_2;
//   const getBallSuffix = (ball: any) => {
//   if (ball?.is_wide) return "_WD";
//   if (ball?.is_no_ball) return "_NB";
//   return ""; // Normal ball (includes Bye/Leg Bye)
// };

// // 1. Add these states inside your MatchAnalysis component
// const [isFilterOpen, setIsFilterOpen] = useState(false);
// const [filterView, setFilterView] = useState<'main' | 'ball-type' | 'shot-type' | 'fielding'>('main');
// const [openSections, setOpenSections] = useState({ ballType: false, shotType: false, fielding: false, suspect: false });

// const toggleSection = (section: keyof typeof openSections) => {
//   setOpenSections(prev => ({ ...prev, [section]: !prev[section] }));
// };

// const activeFiltersList = useMemo(() => {
//   // Fix: Explicitly type the array as ActiveFilter[]
//   const active: ActiveFilter[] = []; 

//   // Standard Filters
//   Object.entries(filters).forEach(([key, value]) => {
//     if (value) active.push({ id: key, category: 'ball', label: key });
//   });

//   // Appeal Filters
//   Object.entries(appealFilters).forEach(([key, value]) => {
//     if (value) active.push({ id: key, category: 'appeal', label: key });
//   });

//   return active;
// }, [filters, appealFilters]);

// // 2. The Full Content Renderer
// const renderFilterContent = () => (
//   <div className="space-y-1 text-slate-900">
//     {/* Basic Checkboxes */}
//     {[ 'Boundaries'].map(item => (
//       <label key={item} className="flex items-center gap-3 p-2 hover:bg-slate-50 rounded cursor-pointer font-medium border border-transparent">
//         <input 
//           type="checkbox" 
//           className="w-4 h-4 rounded border-slate-300 accent-violet-600"
//           checked={!!draftFilters[item]}
//           onChange={() => handleToggle(item)}
//         /> 
//         {item}
//       </label>
//     ))}

//     {/* --- NEW: Scoring & Extras Section --- */}
//     <div className="border-b border-slate-200 pb-2 mb-2">
//       <p className="text-slate-400 font-bold uppercase text-[10px] px-2 mb-2">Runs & Extras</p>
//       <div className="grid grid-cols-2 gap-2 px-2">
//         {/* Runs */}
//         {['1', '2', '3','0'].map(item => (
//           <label key={item} className="flex items-center gap-2 text-slate-700 text-sm">
//             <input type="checkbox" className="w-4 h-4 rounded border-slate-300 accent-violet-600" checked={!!draftFilters[item]} onChange={() => handleToggle(item)}/> 
//             {item}s
//           </label>
//         ))}
//         {/* Extras */}
//         {['Wide', 'No Ball', 'Leg Bye', 'Bye'].map(item => (
//           <label key={item} className="flex items-center gap-2 text-slate-700 text-sm">
//             <input type="checkbox" className="w-4 h-4 rounded border-slate-300 accent-violet-600" checked={!!draftFilters[item]} onChange={() => handleToggle(item)}/> 
//             {item}
//           </label>
//         ))}
//       </div>
//     </div>

//     {/* --- Ball Type --- */}
//     <div className="border-t border-slate-200 pt-1">
//       <div className="flex justify-between p-2 hover:bg-slate-50 cursor-pointer font-bold" onClick={() => toggleSection('ballType')}>
//         Ball Type {openSections.ballType ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
//       </div>
//       {openSections.ballType && (
//         <div className="pl-4 pr-2 space-y-3 pb-3 text-sm">
//           <p className="text-slate-400 font-bold uppercase text-[10px]">Bowling Length</p>
//           <div className="grid grid-cols-2 gap-2">
//   {LENGTHS.map(o => (
//     <label key={o} className="flex items-center gap-2 text-slate-700">
//       <input type="checkbox" className="w-4 h-4 rounded border-slate-300 accent-[#6379FC]" checked={!!draftFilters[o]} onChange={() => handleToggle(o)}/> {o}
//     </label>
//   ))}
//   {/* Add "Other" here */}
//   <label className="flex items-center gap-2 text-orange-600 font-bold">
//     <input type="checkbox" className="w-4 h-4 rounded border-slate-300 accent-orange-500" checked={!!draftFilters['Other Length']} onChange={() => handleToggle('Other Length')}/> Other
//   </label>
// </div>
//           <p className="text-slate-400 font-bold uppercase text-[10px] pt-2">Bowling Variations</p>
//           <div className="grid grid-cols-2 gap-2">
//   {VARIATIONS.map(o => (
//     <label key={o} className="flex items-center gap-2 text-slate-700">
//       <input type="checkbox" className="w-4 h-4 rounded border-slate-300 accent-[#6379FC]" checked={!!draftFilters[o]} onChange={() => handleToggle(o)}/> {o}
//     </label>
//   ))}
//   {/* Add "Other" here */}
//   <label className="flex items-center gap-2 text-orange-600 font-bold">
//     <input type="checkbox" className="w-4 h-4 rounded border-slate-300 accent-orange-500" checked={!!draftFilters['Other Length']} onChange={() => handleToggle('Other Length')}/> Other
//   </label>
// </div>
//         </div>
//       )}
//     </div>

//     {/* --- Shot Type --- */}
//     <div className="border-t border-slate-200 pt-1">
//       <div className="flex justify-between p-2 hover:bg-slate-50 cursor-pointer font-bold" onClick={() => toggleSection('shotType')}>
//         Shot Type {openSections.shotType ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
//       </div>
//       {openSections.shotType && (
//         <div className="pl-4 pr-2 pb-3 text-sm grid grid-cols-2 gap-2">
          
//   {SHOTS.map(o => (
//     <label key={o} className="flex items-center gap-2 text-slate-700">
//       <input type="checkbox" className="w-4 h-4 rounded border-slate-300 accent-[#6379FC]" checked={!!draftFilters[o]} onChange={() => handleToggle(o)}/> {o}
//     </label>
//   ))}
//   {/* Add "Other" here */}
//   <label className="flex items-center gap-2 text-orange-600 font-bold">
//     <input type="checkbox" className="w-4 h-4 rounded border-slate-300 accent-orange-500" checked={!!draftFilters['Other Length']} onChange={() => handleToggle('Other Length')}/> Other
//   </label>

//         </div>
//       )}
//     </div>

//     {/* --- Fielding Area --- */}
//     <div className="border-t border-slate-200 pt-1">
//       <div className="flex justify-between p-2 hover:bg-slate-50 cursor-pointer font-bold" onClick={() => toggleSection('fielding')}>
//         Fielding Area {openSections.fielding ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
//       </div>
//       {openSections.fielding && (
//         <div className="pl-4 pr-2 pb-3 text-sm grid grid-cols-2 gap-2">
//           {['Deep Cover', 'Long Off', 'Long On', 'Deep Mid Wicket', 'Deep Square Leg', 'Deep Fine Leg', 'Third Man', 'Deep Point'].map(o => (
//             <label key={o} className="flex items-center gap-2 text-slate-700">
//               <input type="checkbox" className="w-4 h-4 rounded border-slate-300 accent-violet-600"  checked={!!draftFilters[o]} onChange={() => handleToggle(o)}/> {o}
//             </label>
//           ))}
//         </div>
//       )}
//     </div>

//     {/* Footer Checkboxes */}
//    {/* --- Suspect Actions --- */}
// <div className="border-t border-slate-200 pt-1">
//   <div className="flex justify-between p-2 hover:bg-slate-50 cursor-pointer font-bold" onClick={() => toggleSection('suspect')}>
//     Suspect Actions {openSections.suspect ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
//   </div>
  
//   {openSections.suspect && (
//     <div className="pl-4 pr-2 pb-3 text-sm grid grid-cols-2 gap-2">
//       {/* 1. Map existing suspect list */}
//       {["chucking", "ball_tampering", "time_wasting", "dangerous_delivery", "beamer"].map(o => (
//         <label key={o} className="flex items-center gap-2 text-slate-700">
//           <input 
//             type="checkbox" 
//             className="w-4 h-4 rounded border-slate-300 accent-violet-600" 
//             checked={!!draftFilters[o]}
//             onChange={() => handleToggle(o)}
//           /> 
//           {o.split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')}
//         </label>
//       ))}

//       {/* 2. Add the "Other" option */}
//       <label className="flex items-center gap-2 text-orange-600 font-bold border-t border-slate-100 pt-2 col-span-2">
//         <input 
//           type="checkbox" 
//           className="w-4 h-4 rounded border-slate-300 accent-orange-500" 
//           checked={!!draftFilters['Other Suspect']}
//           onChange={() => handleToggle('Other Suspect')}
//         /> 
//         Other
//       </label>
//     </div>
//   )}
// </div>
//   </div>
// );

// const BASE_MOMENTS = [
//   "wicket", "first_ball_wicket", "hat_trick_wicket", 
//   "hat_trick_four", "super_four", "hat_trick_six", 
//   "super_six", "five_wicket_haul", "team_all_out"
// ];
// const formatLabel = (str: string) => {
//     return str
//       .split('_')
//       .map(word => word.charAt(0).toUpperCase() + word.slice(1))
//       .join(' ');
//   };
//   useEffect(() => {
//     setDisplayValue(formatLabel(celebrationSearch));
//   }, [celebrationSearch]);
// const DYNAMIC_PREFIXES = ["team_", "player_", "partnership_"];
// const MILESTONES = ["50", "100", "150", "200"];

// // ... inside your component
// const [displayValue, setDisplayValue] = useState("");
// const [showSuggestions, setShowSuggestions] = useState(false);
// const dropdownRef = useRef<HTMLDivElement>(null);

// // Close on outside click
// useEffect(() => {
//     const handleClickOutside = (e: MouseEvent) => {
//         if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
//             setShowSuggestions(false);
//         }
//     };
//     document.addEventListener("mousedown", handleClickOutside);
//     return () => document.removeEventListener("mousedown", handleClickOutside);
// }, []);

// const getFileSuffix = (ball: any) => {
//   if (ball.is_wide) return "_wd";
//   if (ball.is_noball) return "_nb";
//   return "";
// };
// const getDisplayOutcome = (ball: any) => {
//   if (!ball) return 0;

//   // 1. Wicket Logic (Handle Wicket + Type + Extra/Runs)
//   if (ball.is_wicket) {
//     // Start with the base wicket label and type (e.g., "Wicket (Caught)")
//     const typeLabel = ball.wicket_type ? ` (${ball.wicket_type})` : "";
//     let wicketLabel = `Wicket${typeLabel}`;

//     if (ball.is_no_ball) wicketLabel = `NB + Wicket${typeLabel}`;
//     else if (ball.is_wide) wicketLabel = `WD + Wicket${typeLabel}`;
    
//     // Add runs if they exist (e.g., "NB + Wicket (Caught) + 2 Runs")
//     return ball.total_runs > 0 
//       ? `${wicketLabel} + ${ball.total_runs} Runs` 
//       : wicketLabel;
//   }

//   // 2. Extra Logic (Wide/No Ball + Runs)
//   if (ball.is_wide) {
//     return ball.total_runs > 1 
//       ? `Wide + ${ball.total_runs - 1} Runs` 
//       : "Wide";
//   }
  
//   if (ball.is_no_ball) {
//     return ball.total_runs > 0 
//       ? `No Ball + ${ball.total_runs} Runs` 
//       : "No Ball";
//   }

//   // 3. Fallback for standard deliveries
//   return `${ball.total_runs || 0} Runs`;
// };

//   if (loading) return <div className="p-10 text-center font-bold text-slate-400 italic">Loading Match Analytics...</div>;

//   return (
//     <div className="flex flex-col gap-6 max-w-[1400px] mx-auto">
      
//       {/* --- SCOREBOARD SECTION --- */}
//       <div className="bg-white rounded-2xl border border-slate-100 shadow-sm ">
//         <div className="p-4 flex flex-col lg:flex-row items-center justify-between gap-6">
//   {/* Left Section: Status & Home Team */}
//   <div className="flex flex-col sm:flex-row items-center gap-4 w-full lg:w-auto">
//     <span className={`px-2.5 py-0.5 text-[10px] md:text-[11px] font-bold text-white ${status.color} rounded-md border shrink-0`}>
//       {status.text}
//     </span>
    
//     <div className="h-[1px] w-full sm:w-[1px] sm:h-8 bg-slate-200 hidden md:block" />
    
//     <div className="flex items-center gap-3">
//       <div className="w-8 h-8 bg-green-700 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0">
//         {scorecard?.homeTeam?.substring(0, 2).toUpperCase() || "T1"}
//       </div>
//       <span className="font-bold text-slate-900 text-base md:text-lg text-center">
//         {scorecard?.homeTeam?.toUpperCase() || "TEAM 1"} 
//         <span className="text-slate-700 font-medium text-sm md:text-base ml-1">
//           {scorecard?.innings_1?.runs}/{scorecard?.innings_1?.wickets} ({scorecard?.innings_1?.overs})
//         </span>
//       </span>
//     </div>
//   </div>

//   {/* Middle Section: Result (Visible on larger screens) */}
//   <div className="hidden lg:block h-8 w-[1px] bg-slate-200" />
  
//   <div className="text-slate-700 font-medium text-center text-sm md:text-base w-full lg:w-auto order-first lg:order-none border-b lg:border-b-0 pb-4 lg:pb-0 border-slate-100">
//     {scorecard?.result || 'Match Results will be displayed here'}
//   </div>

//   {/* Right Section: Away Team & Action */}
//   <div className="h-8 w-[1px] bg-slate-200 hidden lg:block" />
  
//   <div className="flex flex-col sm:flex-row items-center gap-4 w-full lg:w-auto justify-between lg:justify-end">
//     <div className="flex items-center gap-3">
//       <span className="font-bold text-slate-900 text-base md:text-lg text-right">
//         {scorecard?.awayTeam?.toUpperCase() || "TEAM 2"} 
//         <span className="text-slate-700 font-medium text-sm md:text-base ml-1">
//           {scorecard?.innings_2?.runs}/{scorecard?.innings_2?.wickets} ({scorecard?.innings_2?.overs})
//         </span>
//       </span>
//       <div className="w-8 h-8 bg-red-700 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0">
//         {scorecard?.awayTeam?.substring(0, 2).toUpperCase() || "T2"}
//       </div>
//     </div>
    
//     <button 
//       onClick={() => setIsViewMore(!isViewMore)} 
//       className="flex items-center gap-1 px-3 py-1.5 border border-slate-200 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-50 w-full sm:w-auto justify-center"
//     >
//       {isViewMore ? 'View Less' : 'View More'} 
//       {isViewMore ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
//     </button>
//   </div>
// </div>

//         {isViewMore && (
//           <div className="p-6 border-t border-slate-100 bg-white grid grid-cols-1 lg:grid-cols-3 gap-8 animate-in slide-in-from-top duration-300">
//             <div>
//               <h3 className="text-slate-900 font-bold mb-4">Innings Details</h3>
//               <div className="flex items-center justify-between p-4 border border-slate-100 rounded-2xl">
//                 <div className="flex items-center gap-3">
//                   <div className="w-12 h-12 bg-blue-50 rounded-full flex items-center justify-center text-2xl">📈</div>
//                   <div>
//                     <p className="font-bold text-slate-900">Run Rate</p>
//                     <p className="text-slate-400 text-xs">Current Inning</p>
//                   </div>
//                 </div>
//                 <span className="text-xl font-bold text-black">{currentInningsData?.run_rate || '0.0'}</span>
//               </div>
//             </div>
//             <div>
//               <h3 className="text-slate-900 font-bold mb-4">Quick Stats (Extras)</h3>
//               <div className="flex gap-2 text-slate-900">
//                 {[ 
//                   {l: 'Wides', v: currentInningsData?.extras?.wides || 0}, 
//                   {l: 'No Balls', v: currentInningsData?.extras?.no_balls || 0}, 
//                   {l: 'Total Extras', v: currentInningsData?.extras?.total || 0} 
//                 ].map((stat, i) => (
//                   <div key={i} className="flex-1 p-3 border border-slate-100 rounded-xl text-center">
//                     <p className="text-[10px] text-slate-400 mb-2 truncate">{stat.l}</p>
//                     <div className="text-xs font-bold text-slate-900">{stat.v}</div>
//                   </div>
//                 ))}
//               </div>
//             </div>
//             <div>
//               <h3 className="text-slate-900 font-bold mb-4">Key Performers</h3>
//               <div className="flex gap-2 overflow-x-auto pb-2 custom-scrollbar">
//                 {topBatsmen.length > 0 ? topBatsmen.map((player, i) => (
//                   <div key={i} className="min-w-[110px] p-3 border border-slate-100 rounded-xl bg-slate-50/30">
//                     <p className="text-[10px] text-slate-400 font-bold truncate uppercase">{player.name}</p>
//                     <p className="font-bold text-slate-900 mt-1">{player.runs}({player.balls})</p>
//                   </div>
//                 )) : (
//                     <div className="text-slate-400 text-xs italic">No data available</div>
//                 )}
//               </div>
//             </div>
//           </div>
//         )}
//       </div>

//       {/* --- MATCH TIMELINE SECTION --- */}
//       <div className="bg-white rounded-2xl border border-slate-100 p-6 shadow-xs">
//         <div className="flex flex-col md:flex-row md:items-center justify-between mb-6 gap-4 border-b border-slate-50 pb-4">
//           <h2 className="text-lg font-bold text-slate-900">Match Timeline</h2>
//           <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 md:gap-4">
//             <div className="relative w-full sm:w-auto">
//               <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
//               <input 
//                 type="text" 
//                 placeholder="Search over..." 
//                 value={searchTerm}
//                 onChange={(e) => setSearchTerm(e.target.value)}
//                 className="w-full sm:w-36 md:w-44 pl-9 pr-4 py-2 text-gray-900 bg-slate-50 border border-slate-100 rounded-lg text-sm outline-none focus:ring-1 ring-blue-500" 
//               />
//             </div>
//             <div className="relative w-full sm:w-auto">
//               <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
//               <input 
//                 type="text" 
//                 placeholder="Search player..." 
//                 value={playerSearchTerm}
//                 onChange={(e) => setPlayerSearchTerm(e.target.value)}
//                 className="w-full sm:w-44 md:w-52 pl-9 pr-4 py-2 text-gray-900 bg-slate-50 border border-slate-100 rounded-lg text-sm outline-none focus:ring-1 ring-blue-500" 
//               />
//             </div>
//             <div className="flex bg-slate-50 p-1 rounded-lg border border-slate-100 w-full sm:w-auto">
//               {['1st', '2nd'].map((inn) => (
//                 <button 
//                   key={inn} 
//                   onClick={() => { setActiveInnings(inn as any); setSearchTerm(""); }}
//                   className={`flex-1 sm:flex-none px-4 md:px-6 py-1.5 text-xs font-bold rounded-md transition-all 
//                     ${activeInnings === inn ? 'bg-[#0F1117] text-white shadow-md' : 'text-slate-500 hover:text-slate-700'}`}
//                 >
//                   {inn} Innings
//                 </button>
//               ))}
//             </div>
//           </div>
//         </div>
//         <div className="relative z-20">
// {/* --- NEW FILTER ROW --- */}
// <div className="">
//   <div className="flex items-center gap-3 mb-6 overflow-visible pb-2 z-50">
//     {/* 1. Parent wrapper handles the positioning */}
// <div className="relative">
  
//   {/* 2. The Button triggers the state */}
//   <button 
//     onClick={() => {
//       setIsFilterOpen(!isFilterOpen);
//       setFilterView('main');
//     }}
//     className="flex items-center gap-2 px-4 py-2 border border-slate-200 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50"
//   >
//     <Volleyball className="w-4 h-4 text-slate-400" />
//     Ball By Ball Tagging
//     <ChevronDown className="w-4 h-4 text-slate-400" />
//   </button>
// </div>
//   {/* 3. Dropdown is now a sibling, not a child */}
//   {isFilterOpen && (
//     <div className="absolute top-full left-0 mt-2 w-80 bg-white rounded-xl shadow-2xl border border-slate-200 p-4 z-[9999]">
//       <div className="flex justify-between items-center mb-4">
//         <div className="flex items-center gap-2">
//           {filterView !== 'main' && (
//             <ChevronLeft 
//               className="w-5 h-5 cursor-pointer hover:text-black" 
//               onClick={(e) => { e.stopPropagation(); setFilterView('main'); }} 
//             />
//           )}
//           <h3 className="font-bold text-slate-800">Ball By Ball Tagging</h3>
//         </div>
//         <X 
//           className="w-4 h-4 cursor-pointer text-slate-400 hover:text-black" 
//           onClick={(e) => { e.stopPropagation(); setIsFilterOpen(false); }} 
//         />
//       </div>
      
//       <div className="max-h-[400px] overflow-y-auto pr-2" onClick={(e) => e.stopPropagation()}>
//         {renderFilterContent()}
//       </div>

//       <div className="mt-4 pt-4 border-t flex gap-2">
//   <button 
//     className="flex-1 py-2 text-sm font-bold border border-slate-200 rounded-lg hover:bg-slate-50 text-slate-900" 
//     onClick={clearAllFilters}
//   >
//     Clear All
//   </button>
  
// <button 
//   className="flex-1 py-2 text-sm font-bold bg-black text-white rounded-lg hover:bg-slate-800" 
//   onClick={(e) => { 
//     e.stopPropagation(); 
//     setFilters(draftFilters); // Save the current selection as the active filter
//     setIsFilterOpen(false); 
//   }}
// >
//   Apply
// </button>



// </div>
//     </div>
//   )}

//     <div className="relative">
//   {/* 1. The Trigger Button */}
//   <button 
//     onClick={() => setIsAppealOpen(!isAppealOpen)}
//     className="flex items-center gap-2 px-4 py-2 border border-slate-200 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50"
//   >
//     <UserCheck className="w-4 h-4 text-slate-400" />
//     Appeals Tagging
//     <ChevronDown className="w-4 h-4 text-slate-400" />
//   </button>

//   {/* 2. The Dropdown (Sibling to button, NOT inside a constrained container) */}
//   {isAppealOpen && (
//     <div className="absolute top-full left-0 mt-2 w-72 bg-white rounded-xl shadow-2xl border border-slate-200 p-4 z-[9999]">
//       <div className="flex justify-between items-center mb-4">
//         <div className="flex items-center gap-2">
//           <UserCheck className="w-5 h-5 text-slate-400" />
//           <h3 className="font-bold text-slate-800">Appeal Tagging</h3>
//         </div>
//         {/* X Close Button */}
//         <button 
//           onClick={(e) => { e.stopPropagation(); setIsAppealOpen(false); }}
//           className="text-slate-400 hover:text-black transition-colors"
//         >
//           <X className="w-4 h-4" />
//         </button>
//       </div>
      
//      <div className="space-y-1">
//   {Object.keys(filterOptions).map((displayName) => (
//     <label key={displayName} className="flex items-center gap-3 p-2 hover:bg-slate-50 rounded cursor-pointer font-medium border border-transparent text-slate-900">
//       <input 
//         type="checkbox" 
//         className="w-4 h-4 rounded border-slate-300 accent-violet-600"
//         checked={!!tempAppealFilters[displayName]}
//         onChange={() => setTempAppealFilters(prev => ({ 
//           ...prev, 
//           [displayName]: !prev[displayName] 
//         }))}
//       /> 
//       {displayName}
//     </label>
//   ))}
// </div>

//       <div className="mt-4 pt-4 border-t flex gap-2">
//       <button 
//         className="flex-1 py-2 text-sm font-bold border border-slate-200 rounded-lg hover:bg-slate-50 text-slate-900" 
//         onClick={() => setTempAppealFilters(prev => Object.keys(prev).reduce((acc, k) => ({...acc, [k]: false}), {}))}
//       >
//         Clear All
//       </button>
//       <button 
//         className="flex-1 py-2 text-sm font-bold bg-black text-white rounded-lg hover:bg-slate-800" 
//         onClick={() => {
//           setAppealFilters(tempAppealFilters);
//           setIsAppealOpen(false);
//         }}
//       >
//         Apply
//       </button>
//     </div>
//     </div>
//   )}
// </div>
// <div className="relative w-64" ref={dropdownRef}>
//       <div className="relative">
//         <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-600" />
//         <input
//           type="text"
//           placeholder="Search Key Moments..."
//           value={displayValue}
//           onChange={(e) => {
//             // Convert user input "Team 50" -> "team_50" for internal state
//             const rawValue = e.target.value.toLowerCase().replace(/ /g, '_');
//             setCelebrationSearch(rawValue);
//             setDisplayValue(e.target.value);
//             setShowSuggestions(true);
//           }}
//           onFocus={() => setShowSuggestions(true)}
//           className="w-full pl-9 pr-4 py-2 border border-slate-200 rounded-lg text-sm outline-none focus:ring-1 ring-blue-500 text-gray-900"
//         />
//       </div>

//       {showSuggestions && (
//         <div className="absolute z-50 w-full mt-2 bg-white border border-slate-100 rounded-xl shadow-xl p-3 max-h-80 overflow-y-auto">
//           <p className="text-[10px] font-bold text-slate-400 uppercase mb-2">Key Moments</p>
//           <div className="flex flex-wrap gap-2 mb-4">
//             {BASE_MOMENTS.filter(m => m.includes(celebrationSearch.toLowerCase())).map((m) => (
//               <button 
//                 key={m} 
//                 onClick={() => { setCelebrationSearch(m); setShowSuggestions(false); }}
//                 className="px-2 py-1 bg-slate-100 hover:bg-blue-100 text-slate-700 text-[10px] font-bold rounded-md border border-slate-200 transition-colors"
//               >
//                 {formatLabel(m)}
//               </button>
//             ))}
//           </div>

//           <p className="text-[10px] font-bold text-slate-400 uppercase mb-2">Milestones</p>
//           <div className="space-y-3">
//             {DYNAMIC_PREFIXES.map(prefix => (
//               <div key={prefix} className="flex items-center gap-2">
//                 <span className="text-[10px] font-bold text-slate-500 w-20 uppercase">
//                   {prefix.replace('_', '')}
//                 </span>
//                 <div className="flex gap-1 flex-wrap">
//                   {MILESTONES.map(m => (
//                     <button 
//                       key={m} 
//                       onClick={() => { setCelebrationSearch(`${prefix}${m}`); setShowSuggestions(false); }}
//                       className="px-2 py-1 bg-orange-50 hover:bg-orange-100 text-orange-600 text-[10px] font-bold rounded border border-orange-200 transition-colors"
//                     >
//                       {m}
//                     </button>
//                   ))}
//                 </div>
//               </div>
//             ))}
//           </div>
//         </div>
//       )}
//     </div>
//     <button 
//   onClick={() => {
//     // Clear Standard
//     const cleared = Object.keys(filters).reduce((acc, k) => ({...acc, [k]: false}), {});
//     setFilters(cleared);
//     setDraftFilters(cleared);
//     // Clear Appeals
//     const clearedAppeals = Object.keys(appealFilters).reduce((acc, k) => ({...acc, [k]: false}), {});
//     setAppealFilters(clearedAppeals);
//     setTempAppealFilters(clearedAppeals);
//   }}
//   className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-500 hover:text-slate-900 border border-slate-200 rounded-lg"
// >
//   <RefreshCwIcon className="w-4 h-4 text-slate-700" />
//   Reset
// </button>
//     <div className="flex flex-row items-center gap-2 border border-slate-200 rounded-lg px-3 py-1.5 overflow-hidden">
//   <span className="text-sm font-bold text-slate-900 whitespace-nowrap">Active Filter -</span>
  
//   {/* Scrollable Container */}
//   <div className="flex gap-2 overflow-x-auto no-scrollbar max-w-full">
//     {activeFiltersList.length > 0 ? (
//       activeFiltersList.map((filter) => (
//         <div 
//           key={filter.id} 
//           className="flex items-center gap-1 bg-slate-100 px-3 py-1 rounded-lg border border-slate-200 text-xs text-slate-700 shadow-sm whitespace-nowrap"
//         >
//           {filter.label}
//           <button 
//             onClick={() => {
//               // Remove filter based on category
//               if (filter.category === 'ball') {
//                 setFilters(prev => ({ ...prev, [filter.id]: false }));
//                 setDraftFilters(prev => ({ ...prev, [filter.id]: false })); // Sync if needed
//               } else {
//                 setAppealFilters(prev => ({ ...prev, [filter.id]: false }));
//               }
//             }}
//             className="hover:text-red-500 font-bold ml-1"
//           >
//             ×
//           </button>
//         </div>
//       ))
//     ) : (
//       <span className="text-xs text-slate-400 italic">None</span>
//     )}
//   </div>
// </div>
//   </div>
//   </div>
//   </div>
//         <div className="grid grid-cols-1 lg:grid-cols-3 gap-2 ">
//          <div className="lg:col-span-2 space-y-3 max-h-[500px] overflow-y-auto pr-2 custom-scrollbar">
//   {filteredTimelineKeys.length > 0 ? filteredTimelineKeys.map((key) => (
//     <div key={key} className="flex items-center gap-6 p-3 border border-slate-50 rounded-xl hover:bg-slate-50/50 transition-colors">
//       <span className="font-bold text-slate-900 min-w-[70px]">{key}</span>
//       <div className="h-6 w-[1px] bg-slate-200" />
//       <div className="flex p-2 gap-4 overflow-x-auto no-scrollbar">
//         {ballTimeline[key].sort((a, b) => a.id - b.id).map((ball) => {
//           const { label, bgColor } = getBallDisplay(ball);
//           const isSelected = selectedBallData?.id === ball.id;
          
//           return (
//             <button 
//               key={ball.id} 
//               onClick={() => setSelectedBallData(ball)}
//               className={`w-10 h-10 rounded-xl flex-shrink-0 flex items-center justify-center text-[12px] font-bold border-2 transition-all 
//               ${isSelected ? 'ring-2 ring-offset-2 ring-green-400' : ''} ${bgColor}`}
//             >
//               {label}
//             </button>
//           );
//         })}
//       </div>
//     </div>
//   )) : (
//     <div className="py-20 text-center text-slate-400 font-medium italic">
//       {searchTerm || playerSearchTerm ? `No results found` : "No data available."}
//     </div>
//   )}
// </div>
           
//           <div className="lg:col-span-1">
//             <div className="bg-white rounded-xl border border-slate-100 p-5 sticky top-4 shadow-xs">
//               <h3 className="font-bold text-slate-900 mb-6">Ball Details</h3>
//               <div className="flex justify-between items-center mb-8 border-b border-gray-100 pb-4">
//                <div>
//   <p className="text-md text-slate-600 mb-1">
//     {selectedBallData?.isSuperOver ? "Super Over Ball" : "Ball No."} 
//     <span className="text-lg font-semibold text-slate-900">
//       {selectedBallData?.isSuperOver 
//         ? ` : SO${selectedBallData?.superover_number || '1'} (${selectedBallData?.over_number})` 
//         : ` : ${selectedBallData?.over_number || '0.1'}`
//       }
//     </span>
//   </p>
// </div>
//                 <div className="h-10 w-[1px] bg-slate-100" />
//                 <div className="text-right">
//                     <p className="text-md text-slate-600 mb-1">Outcome <span className="text-lg font-semibold text-slate-900">: {selectedBallData?.total_runs || 0} Runs</span></p>
//                 </div>
//               </div>
//               <div className="flex items-center justify-between bg-slate-50/50 p-4 rounded-xl mb-6 border-b border-gray-100">
//                 <div className="text-center">
//                     <p className="text-[10px] text-slate-600 uppercase font-bold mb-1">Batsman</p>
//                     <p className="font-bold text-slate-900">{selectedBallData?.batsman_name || 'N/A'}</p>
//                 </div>
//                 <span className="text-slate-600 font-bold italic">VS</span>
//                 <div className="text-center">
//                     <p className="text-[10px] text-slate-600 uppercase font-bold mb-1">Bowler</p>
//                     <p className="font-bold text-slate-900">{selectedBallData?.bowler_name || 'N/A'}</p>
//                 </div>
//               </div>
//               <div className="space-y-4">
//                 {[
//                   { l: 'Wicket', v: selectedBallData?.is_wicket ? `Yes (${selectedBallData.wicket_type})` : 'No' },
//                   { l: 'Extra Runs', v: selectedBallData?.extra_runs || 0 },
//                   { l: 'Wide Ball', v: selectedBallData?.is_wide ? 'Yes' : 'No' },
//                   { l: 'No Ball', v: selectedBallData?.is_no_ball ? 'Yes' : 'No' },
//                   { l: 'Bye', v: selectedBallData?.is_bye ? 'Yes' : 'No' },
//                   { l: 'Leg Bye', v: selectedBallData?.is_leg_bye ? 'Yes' : 'No' },
//                   { l: 'Shot Type', v: selectedBallData?.shot_type || 'N/A' },
//                   { l: 'Bowling Length ', v: selectedBallData?.balling_length  || 'N/A' }
//                 ].map((item, i) => (
//                   <div key={i} className="flex justify-between items-center">
//                     <span className="text-sm text-slate-600 font-medium">{item.l}</span>
//                     <span className={`text-sm font-bold ${item.l === 'Wicket' && selectedBallData?.is_wicket ? 'text-red-600' : 'text-slate-900'}`}>{item.v}</span>
//                   </div>
//                 ))}
//               </div>
              
// {/* <Link 
//   href={`/admin/analytics/${matchId}?ball=${selectedBallData?.over_number}${getBallSuffix(selectedBallData)}&inning=${activeInnings}&batsman=${encodeURIComponent(selectedBallData?.batsman_name)}&bowler=${encodeURIComponent(selectedBallData?.bowler_name)}&outcome=${selectedBallData?.total_runs}`}
// >
//   <button className="w-full mt-8 py-3 bg-[#0F1117] text-white rounded-xl font-bold text-xs hover:bg-slate-800 transition-all active:scale-95 shadow-lg shadow-slate-100">
//     Analyse Ball 
//   </button>
// </Link> */}


// <Link 
//   href={`/admin/analytics/${matchId}?ball=${selectedBallData?.over_number}&inning=${activeInnings}&isSuperOver=${!!selectedBallData?.isSuperOver}&soNumber=${selectedBallData?.superover_number || '1'}&isWide=${!!selectedBallData?.is_wide}&isNoBall=${!!selectedBallData?.is_noball}&batsman=${encodeURIComponent(selectedBallData?.batsman_name || 'N/A')}&bowler=${encodeURIComponent(selectedBallData?.bowler_name || 'N/A')}&outcome=${encodeURIComponent(getDisplayOutcome(selectedBallData))}`}
// >
//   <button className="w-full mt-8 py-3 bg-[#0F1117] text-white rounded-xl font-bold text-xs hover:bg-slate-800 transition-all active:scale-95 shadow-lg shadow-slate-100">
//     Analyse Ball 
//   </button>
// </Link>


//             </div>
//           </div>
//         </div>
//       </div>
//     </div>
//   );
// };

// export default MatchAnalysis;





// "use client";

// import React, { useState } from 'react';
// import { Search, ChevronDown, ChevronUp } from 'lucide-react';
// import Link from 'next/link';

// interface MatchAnalysisProps {
//   matchId: string;
// }

// const MatchAnalysis: React.FC<MatchAnalysisProps> = ({ matchId }) => {
//   const [isViewMore, setIsViewMore] = useState(false);
//   const [activeInnings, setActiveInnings] = useState<'1st' | '2nd'>('1st');

//   return (
//     <div className="flex flex-col gap-6 max-w-[1400px] mx-auto">
      
//       {/* --- SCOREBOARD SECTION --- */}
//       <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
//         <div className="p-4 flex items-center justify-between flex-wrap gap-4">
//           <div className="flex items-center gap-4">
//             <span className="bg-[#D11B1B] text-white text-[10px] font-bold px-2 py-0.5 rounded uppercase tracking-wider">Live</span>
//             <div className="h-8 w-[1px] bg-slate-200 hidden md:block" />
//             <div className="flex items-center gap-3">
//               <div className="w-8 h-8 bg-green-700 rounded-full flex items-center justify-center text-white text-xs font-bold">SA</div>
//               <span className="font-bold text-slate-900 text-lg">SA - <span className="text-slate-500 font-medium text-base">225/9 (20 ov)</span></span>
//             </div>
//           </div>

//           <div className="h-8 w-[1px] bg-slate-200 hidden lg:block" />
          
//           <div className="text-slate-500 font-medium text-center">
//             South Africa Defeated England By 4 Wickets
//           </div>

//           <div className="h-8 w-[1px] bg-slate-200 hidden lg:block" />

//           <div className="flex items-center gap-4">
//             <div className="flex items-center gap-3">
//               <span className="font-bold text-slate-900 text-lg">ENG - <span className="text-slate-500 font-medium text-base">225/9 (20 ov)</span></span>
//               <div className="w-8 h-8 bg-red-700 rounded-full flex items-center justify-center text-white text-xs font-bold">ENG</div>
//             </div>
//             <button 
//               onClick={() => setIsViewMore(!isViewMore)}
//               className="flex items-center gap-1 px-3 py-1.5 border border-slate-200 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-50"
//             >
//               {isViewMore ? 'View Less' : 'View More'} {isViewMore ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
//             </button>
//           </div>
//         </div>

//         {/* View More Content */}
//         {isViewMore && (
//           <div className="p-6 border-t border-slate-100 bg-white grid grid-cols-1 lg:grid-cols-3 gap-8 animate-in slide-in-from-top duration-300">
//             {/* Man of Match */}
//             <div>
//               <h3 className="text-slate-900 font-bold mb-4">Man Of Match</h3>
//               <div className="flex items-center justify-between p-4 border border-slate-100 rounded-2xl">
//                 <div className="flex items-center gap-3">
//                   <div className="w-12 h-12 bg-blue-50 rounded-full flex items-center justify-center text-2xl">👤</div>
//                   <div>
//                     <p className="font-bold text-slate-900">J. Bumrah</p>
//                     <p className="text-slate-400 text-xs">Bowler</p>
//                   </div>
//                 </div>
//                 <span className="text-xl font-bold text-black">32/5</span>
//               </div>
//             </div>

//             {/* Quick Stats */}
//             <div>
//               <h3 className="text-slate-900 font-bold mb-4">Quick Stats</h3>
//               <div className="flex gap-2 text-slate-900">
//                 {[ {l: 'Total Six(6)', v1: 17, v2: 17}, {l: 'Total Four(4)', v1: 17, v2: 17}, {l: 'Extras', v1: 10, v2: 15} ].map((stat, i) => (
//                   <div key={i} className="flex-1 p-3 border border-slate-100 rounded-xl text-center">
//                     <p className="text-[10px] text-slate-400 mb-2 truncate">{stat.l}</p>
//                     <div className="flex justify-around text-xs font-bold">
//                       <div><p className="text-[10px] text-slate-400 uppercase">MI</p>{stat.v1}</div>
//                       <div><p className="text-[10px] text-slate-400 uppercase">CSK</p>{stat.v2}</div>
//                     </div>
//                   </div>
//                 ))}
//               </div>
//             </div>

//             {/* Key Performers */}
//             <div>
//               <h3 className="text-slate-900 font-bold mb-4">Key Performers</h3>
//               <div className="flex gap-2 overflow-x-auto pb-2 ">
//                 {['68(45)', '23/2', '68(45)', '32/5'].map((score, i) => (
//                   <div key={i} className="min-w-[100px] p-3 border border-slate-100 rounded-xl">
//                     <p className="text-[10px] text-slate-400">Player Name</p>
//                     <p className="font-bold text-slate-900 mt-1">{score}</p>
//                   </div>
//                 ))}
//               </div>
//             </div>
//           </div>
//         )}
//       </div>

//       {/* --- TIMELINE SECTION --- */}
// {/* --- MATCH TIMELINE SECTION --- */}
// <div className="bg-white rounded-2xl border border-slate-100 p-6 shadow-sm">
  
//   {/* 1. Full Width Header Section */}
//   <div className="flex flex-wrap items-center justify-between mb-6 gap-4 border-b border-slate-50 pb-4">
//     <h2 className="text-lg font-bold text-slate-900">Match Timeline</h2>
//     <div className="flex items-center gap-4">
//       {/* Search Bar */}
//       <div className="relative">
//         <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
//         <input 
//           type="text" 
//           placeholder="Search here" 
//           className="pl-9 pr-4 py-2 text-gray-400 bg-slate-50 border border-slate-100 rounded-lg text-sm outline-none focus:ring-1 ring-blue-500 w-48 md:w-64" 
//         />
//       </div>
      
//       {/* Innings Tabs */}
//       <div className="flex bg-slate-50 p-1 rounded-lg border border-slate-100">
//         <button 
//           onClick={() => setActiveInnings('1st')}
//           className={`px-4 py-1.5 text-xs font-bold rounded-md transition-all ${activeInnings === '1st' ? 'bg-[#0F1117] text-white shadow-md' : 'text-slate-500'}`}
//         >
//           1st Innings
//         </button>
//         <button 
//           onClick={() => setActiveInnings('2nd')}
//           className={`px-4 py-1.5 text-xs font-bold rounded-md transition-all ${activeInnings === '2nd' ? 'bg-[#0F1117] text-white shadow-md' : 'text-slate-500'}`}
//         >
//           2nd Innings
//         </button>
//       </div>
//     </div>
//   </div>

//   {/* 2. Content Section: Divided into 2 Columns */}
//   <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
    
//     {/* Left Column: Over List (lg:col-span-2) */}
//     <div className="lg:col-span-2 space-y-3">
//       {[12, 11, 10, 9, 8, 7, 6, 5].map((over) => (
//         <div key={over} className="flex items-center gap-6 p-3 border border-slate-50 rounded-xl hover:bg-slate-50/50 transition-colors">
//           <span className="font-bold text-slate-900 min-w-[60px]">Over {over}</span>
//           <div className="h-6 w-[1px] bg-slate-200" />
//           <div className="flex gap-4 overflow-x-auto no-scrollbar">
//             {['0', '0', '6', 'W', '4', '6', '1'].map((ball, i) => (
//               <div 
//                 key={i} 
//                 className={`w-8 h-8 rounded-full flex-shrink-0 flex items-center justify-center text-xs font-bold border-2 transition-all cursor-pointer hover:scale-110
//                 ${ball === '6' ? 'bg-blue-200 border-blue-50 text-blue-600' : 
//                   ball === 'W' ? 'bg-slate-50 border-slate-200 text-slate-500' : 
//                   'bg-white border-slate-100 text-slate-500'}`}
//               >
//                 {ball}
//               </div>
//             ))}
//           </div>
//         </div>
//       ))}
//     </div>

//     {/* Right Column: Ball Details (lg:col-span-1) */}
//     <div className="lg:col-span-1">
//       <div className="bg-white rounded-xl border border-slate-100 p-5">
//         <h3 className="font-bold text-slate-900 mb-6">Ball Details</h3>
        
//         <div className="flex justify-between items-center mb-8 border-b border-gray-100">
//           <div>
//             <p className="text-md text-slate-400 mb-1">Ball No. <span className="text-lg font-semibold text-slate-900">- 12.3</span></p>
            
//           </div>
//           <div className="h-10 w-[1px] bg-slate-100" />
//           <div className="text-right">
//             <p className="text-md text-slate-400 mb-1">Outcome <span className="text-lg font-semibold text-slate-900">- 6 Runs</span></p>
            
//           </div>
//         </div>

//         <div className="flex items-center justify-between bg-slate-50/50 p-4 rounded-xl mb-6 border-b border-gray-100">
//           <div className="text-center">
//             <p className="text-[10px] text-slate-400 uppercase font-bold mb-1">Batsman</p>
//             <p className="font-bold text-slate-900">R. Sharma</p>
//           </div>
//           <span className="text-slate-300 font-bold italic">VS</span>
//           <div className="text-center">
//             <p className="text-[10px] text-slate-400 uppercase font-bold mb-1">Bowler</p>
//             <p className="font-bold text-slate-900">M. Starc</p>
//           </div>
//         </div>

//         <div className="space-y-4  ">
//           {[
//             { l: 'Delivery Speed', v: '145.2 Km/h' },
//             { l: 'Length', v: 'Good Length' },
//             { l: 'Line', v: 'Outside Off' },
//             { l: 'Short Type', v: 'Square Cut' }
//           ].map((item, i) => (
//             <div key={i} className="flex justify-between items-center">
//               <span className="text-sm text-slate-400 font-medium">{item.l}</span>
//               <span className="text-sm text-slate-900 font-bold">{item.v}</span>
//             </div>
//           ))}
//         </div>
// <Link href={"/admin/analytics/{matchId}"}>
//         <button className="w-full mt-8 py-3 bg-[#0F1117] text-white rounded-xl font-bold text-xs hover:bg-slate-800 transition-all active:scale-95">
//           Analyse Ball
//         </button>
//         </Link>
//       </div>
//     </div>

//   </div>
// </div>
//     </div>
//   );
// };

// export default MatchAnalysis;

