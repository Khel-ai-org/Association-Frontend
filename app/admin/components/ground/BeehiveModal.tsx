"use client";

import React, { useEffect, useRef, useState } from 'react';
import { Manrope, Inter } from 'next/font/google';
import { Loader2, Maximize2, Minimize2 } from 'lucide-react';
import { BALL_COLORS } from './pitchMapScene';
import { BallSpot, BallSpotKind, BallSpotMode, BallSpotSceneHandle, createBallSpotScene } from './beehiveReleaseScene';
import styles from './PitchMapModal.module.css';

// A batter's beehive or a bowler's release map, in the same pop-up as the pitch map.
// Same fonts as PitchMapModal / WagonWheelModal.
const manrope = Manrope({ subsets: ['latin'] });
const inter = Inter({ subsets: ['latin'] });
const SWITZER_FONT = `Switzer, ${inter.style.fontFamily}, sans-serif`;

const SCORING_API_BASE = process.env.NEXT_PUBLIC_Backend_URL || "http://localhost:5500/api/v1";

type Hand = 'right' | 'left' | null;
type Point = { x_m: number | null; height_m: number | null };
// One ball from GET /api/v1/matches/:matchId/beehive (scoring-backend BeehiveService).
interface ApiBeehiveBall {
  ball_id: number;
  over: string;
  batter: { id: string; name: string; batting_hand: Hand } | null;
  total_runs: number;
  /** Runs off the bat; 4 or 6 is a boundary (the scorecard's 4s / 6s use the same rule). */
  batsman_runs: number;
  is_wide: boolean;
  is_no_ball: boolean;
  is_wicket: boolean;
  wicket_type: string | null;
  impact: Point & { line: string | null };
  release: Point;
  /** Bowler-end pitch corners were guessed, so the line is approximate. */
  estimated: boolean;
}
interface ApiBeehive {
  bowler: { id: string; name: string } | null;
  batter: { id: string; name: string } | null;
  total_balls: number;
  balls: ApiBeehiveBall[];
}

const LINE_LABEL: Record<string, string> = {
  stumps: 'On the stumps',
  outside_off: 'Outside off',
  wide_outside_off: 'Wide of off',
  outside_leg: 'Outside leg',
};
const ORDINALS = ['1st', '2nd', '3rd', '4th'];
const TEXT: Record<BallSpotMode, { title: string; noun: string; point: 'impact' | 'release'; empty: string }> = {
  beehive: { title: 'Beehive', noun: 'beehive', point: 'impact', empty: 'marked where the ball reached the batter' },
  release: { title: 'Release Map', noun: 'release map', point: 'release', empty: 'marked where the bowler let go' },
};

const isBoundary = (b: ApiBeehiveBall) => b.batsman_runs === 4 || b.batsman_runs === 6;
const kindOf = (b: ApiBeehiveBall): BallSpotKind => (b.is_wicket ? 'wicket' : isBoundary(b) ? 'boundary' : 'other');
const resultOf = (b: ApiBeehiveBall) => {
  if (b.is_wicket) return b.wicket_type ? `Wicket (${b.wicket_type})` : 'Wicket';
  const extra = b.is_wide ? ' (wide)' : b.is_no_ball ? ' (no ball)' : '';
  if (isBoundary(b)) return `${b.batsman_runs === 6 ? 'Six' : 'Four'}${extra}`;
  if (b.total_runs === 0) return `Dot ball${extra}`;
  return `${b.total_runs} run${b.total_runs === 1 ? '' : 's'}${extra}`;
};
const metres = (v: number) => `${v.toFixed(2)} m`;
const plotted = (b: ApiBeehiveBall, mode: BallSpotMode) => {
  const p = b[TEXT[mode].point];
  return p.x_m !== null && p.height_m !== null;
};
const toSpot = (b: ApiBeehiveBall, mode: BallSpotMode): BallSpot => {
  const p = b[TEXT[mode].point] as { x_m: number; height_m: number };
  const approx = b.estimated ? ' (approx.)' : '';
  const rows: [string, string][] = mode === 'beehive'
    ? [
        ['Line', `${(b.impact.line && LINE_LABEL[b.impact.line]) || 'Across'}${approx}`],
        ['From middle stump', `${metres(Math.abs(p.x_m))} ${p.x_m < 0 ? 'left' : 'right'}`],
        ['Height', metres(p.height_m)],
      ]
    : [
        ['Release height', metres(p.height_m)],
        ['From middle stump', `${metres(Math.abs(p.x_m))} ${p.x_m < 0 ? 'left' : 'right'}${approx}`],
      ];
  return {
    id: b.ball_id,
    over: b.over,
    who: b.batter?.name ?? 'Unknown batter',
    result: resultOf(b),
    kind: kindOf(b),
    x: p.x_m,
    h: p.height_m,
    rows,
  };
};


/** Figures for the plotted balls only. */
function summarise(balls: ApiBeehiveBall[], mode: BallSpotMode) {
  const legal = balls.filter((b) => !b.is_wide && !b.is_no_ball);
  const runs = balls.reduce((a, b) => a + (mode === 'beehive' ? b.batsman_runs : b.total_runs), 0);
  const dots = legal.filter((b) => b.total_runs === 0).length;
  const heights = balls.map((b) => b[TEXT[mode].point].height_m as number);
  return {
    runs,
    wkts: balls.filter((b) => b.is_wicket).length,
    fours: balls.filter((b) => b.batsman_runs === 4).length,
    sixes: balls.filter((b) => b.batsman_runs === 6).length,
    boundaries: balls.filter((b) => !b.is_wicket && isBoundary(b)).length,
    dotPct: legal.length ? Math.round((100 * dots) / legal.length) : 0,
    sr: legal.length ? ((100 * runs) / legal.length).toFixed(1) : '–',
    econ: legal.length ? ((runs * 6) / legal.length).toFixed(2) : '–',
    avgHeight: heights.length ? metres(heights.reduce((a, h) => a + h, 0) / heights.length) : '–',
  };
}

type LoadState = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: ApiBeehive };

interface BeehiveModalProps {
  isOpen: boolean;
  onClose: () => void;
  matchId: string;
  /** beehive: playerId is the batter; release: the bowler. */
  mode: BallSpotMode;
  playerId: string;
  /** Shown while loading; the response's name is used once it arrives. */
  playerName: string;
  innings: number;
}

const Notice: React.FC<{ title: string; children?: React.ReactNode }> = ({ title, children }) => (
  <div className="absolute inset-0 z-10 flex items-center justify-center bg-[#F3F4F5] p-6">
    <div className="max-w-[420px] rounded-[12px] border border-[#E1E3E4] bg-white px-6 py-5 text-center shadow-sm">
      <p className={`${manrope.className} text-[16px] font-semibold leading-6 text-[#191C1D]`}>{title}</p>
      {children && <p className="mt-1 text-[13px] leading-5 text-[#5D5E61]">{children}</p>}
    </div>
  </div>
);

export const BeehiveModal: React.FC<BeehiveModalProps> = ({ isOpen, onClose, matchId, mode, playerId, playerName, innings }) => {
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const noGlRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<BallSpotSceneHandle | null>(null);
  const text = TEXT[mode];

  // The scorecard mounts a fresh modal (keyed by mode, player and innings) for every open.
  useEffect(() => {
    if (!isOpen) return;
    const ctrl = new AbortController();
    const who = mode === 'beehive' ? 'batter_id' : 'bowler_id';
    const url = `${SCORING_API_BASE}/api/v1/matches/${encodeURIComponent(matchId)}/beehive?${who}=${encodeURIComponent(playerId)}&innings=${innings}`;
    fetch(url, { credentials: 'include', signal: ctrl.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (!res.ok || !body?.data) throw new Error(body?.message || body?.error || `Could not load the ${text.noun} (${res.status}).`);
        setState({ status: 'ready', data: body.data as ApiBeehive });
      })
      .catch((err) => {
        if (ctrl.signal.aborted) return;
        console.error(`${text.title} fetch error:`, err);
        setState({ status: 'error', message: err instanceof Error ? err.message : `Could not load the ${text.noun}.` });
      });
    return () => ctrl.abort();
  }, [isOpen, matchId, mode, playerId, innings, text]);

  const data = state.status === 'ready' ? state.data : null;
  const shown = data ? data.balls.filter((b) => plotted(b, mode)) : [];
  const name = (mode === 'beehive' ? data?.batter?.name : data?.bowler?.name) || playerName;

  // Build the 3D scene once the data is in; tear it down on close or reload.
  useEffect(() => {
    if (!isOpen || state.status !== 'ready' || !stageRef.current || !cardRef.current) return;
    const balls = state.data.balls.filter((b) => plotted(b, mode));
    if (!balls.length) return;
    let handle: BallSpotSceneHandle;
    try {
      handle = createBallSpotScene({
        stage: stageRef.current,
        card: cardRef.current,
        mode,
        balls: balls.map((b) => toSpot(b, mode)),
        hand: mode === 'beehive' ? balls.find((b) => b.batter?.batting_hand)?.batter?.batting_hand ?? null : null,
        font: manrope.style.fontFamily,
      });
    } catch (err) {
      console.error(`${text.title} 3D view unavailable:`, err);
      if (noGlRef.current) noGlRef.current.hidden = false;
      return;
    }
    sceneRef.current = handle;
    return () => { handle.dispose(); sceneRef.current = null; };
  }, [isOpen, state, mode, text]);

  useEffect(() => {
    if (!isOpen) return;
    // In full screen the browser uses Esc to leave full screen; only close the modal otherwise.
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.fullscreenElement) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    const frame = frameRef.current;
    const onChange = () => {
      const on = !!frame && document.fullscreenElement === frame;
      setIsFullscreen(on);
      if (on) sceneRef.current?.replay();
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      if (frame && document.fullscreenElement === frame) document.exitFullscreen().catch(() => {});
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const canFullscreen = typeof document !== 'undefined' && document.fullscreenEnabled;
  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else frameRef.current?.requestFullscreen().catch((err) => console.warn('Full screen refused:', err));
  };
  const inningsLabel = `${ORDINALS[innings - 1] ?? `${innings}th`} innings`;
  const sum = summarise(shown, mode);
  const legend = [
    { label: 'Wickets', short: 'Wickets', count: sum.wkts, color: BALL_COLORS.wicket },
    { label: 'Boundaries', short: '4s & 6s', count: sum.boundaries, color: BALL_COLORS.boundary },
    { label: 'Other balls', short: 'Other', count: shown.length - sum.wkts - sum.boundaries, color: BALL_COLORS.other },
  ];
  const hasBalls = shown.length > 0;
  const subtitle = !data || data.total_balls === 0
    ? inningsLabel
    : shown.length < data.total_balls
      ? `${inningsLabel} · ${shown.length} of ${data.total_balls} balls tracked`
      : `${inningsLabel} · all ${data.total_balls} balls tracked`;
  const figures = mode === 'beehive'
    ? [
        { k: 'Balls', v: shown.length },
        { k: 'Runs', v: sum.runs },
        { k: '4s', v: sum.fours },
        { k: '6s', v: sum.sixes },
        { k: 'Dot %', v: sum.dotPct },
        { k: 'SR', v: sum.sr },
        { k: 'Avg height', v: sum.avgHeight },
      ]
    : [
        { k: 'Balls', v: shown.length },
        { k: 'Runs', v: sum.runs },
        { k: 'Wkts', v: sum.wkts },
        { k: 'Dot %', v: sum.dotPct },
        { k: 'Econ', v: sum.econ },
        { k: 'Avg release', v: sum.avgHeight },
      ];

  return (
    <div
      className={`${inter.className} fixed inset-0 z-[100] flex items-center justify-center bg-black/85 backdrop-blur-md p-4 animate-in fade-in duration-200`}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`${text.title}: ${name}`}
    >
      <div
        className="relative flex max-h-[96vh] max-w-full flex-col overflow-hidden rounded-[28px] bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex h-[77px] shrink-0 items-center justify-between gap-4 border-b border-[#E1E3E4] bg-white px-6 py-4">
          <h2 className={`${manrope.className} text-[24px] font-semibold leading-[30px] tracking-[-0.32px] text-[#191C1D]`}>
            {text.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-[44px] w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-full border border-[#DEE5ED] bg-white transition-colors hover:bg-slate-50"
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
              <path d="M1 1L11 11M11 1L1 11" stroke="#172B42" strokeWidth="1.2" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-6 pb-6 pt-4">
          {/* Player info, figures and colour key */}
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-[12px] border border-[#E1E3E4] bg-[#F3F4F5] px-4 py-2.5">
            <div className="flex min-w-0 flex-col">
              <span className={`${manrope.className} truncate text-[16px] font-semibold leading-6 tracking-[0.4px] text-[#191C1D]`}>{name}</span>
              <span style={{ fontFamily: SWITZER_FONT }} className="truncate text-[12px] leading-4 text-[#5D5E61]">{subtitle}</span>
            </div>

            {hasBalls && (
              <dl className="flex items-center gap-5" style={{ fontFamily: SWITZER_FONT }}>
                {figures.map((s) => (
                  <div key={s.k} className="flex flex-col-reverse items-center">
                    <dt className="text-[11px] leading-4 text-[#5D5E61]">{s.k}</dt>
                    <dd className={`${manrope.className} text-[16px] font-bold leading-6 text-[#191C1D]`}>{s.v}</dd>
                  </div>
                ))}
              </dl>
            )}

            {hasBalls && <div className="flex shrink-0 flex-wrap items-center gap-2">
              {legend.map((chip) => (
                <div
                  key={chip.label}
                  className="flex h-9 items-center gap-1.5 rounded-lg border px-2.5"
                  style={{ background: `${chip.color}14`, borderColor: `${chip.color}66`, color: chip.color }}
                >
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: chip.color }} />
                  <span className={`${manrope.className} text-[14px] font-semibold leading-5`}>{chip.label}</span>
                  <span
                    className={`${manrope.className} ml-0.5 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[12px] font-bold leading-none`}
                    style={{ background: `${chip.color}33` }}
                  >
                    {chip.count}
                  </span>
                </div>
              ))}
            </div>}
          </div>

          {/* 3D view */}
          <div className={styles.frame} ref={frameRef}>
            <div className={styles.stage} ref={stageRef} />
            {hasBalls && <div className={styles.vignette} />}

            {/* Full screen: the pitch map's broadcast overlays */}
            {isFullscreen && data && (
              <div className={styles.broadcast}>
                <div className={styles.tag} aria-hidden="true"><b>{text.title}</b><span>{inningsLabel}</span></div>
                <div className={styles.l3}>
                  <div className={styles.l3Title}>
                    <span>{name}</span><span className={styles.dash}>–</span>
                    <span>{mode === 'beehive' ? 'Where the ball reached the bat' : 'Where the ball was released'}</span>
                  </div>
                  <div className={styles.l3Sub}>
                    {legend.map((k) => (
                      <span key={k.label} className={styles.key}><i className={styles.keyDot} style={{ background: k.color }} />{k.short}</span>
                    ))}
                    <span className={styles.stats}>
                      {shown.length < data.total_balls
                        ? <><b>{shown.length}</b> of <b>{data.total_balls}</b> balls tracked</>
                        : <><b>{shown.length}</b> balls</>}
                      {' · '}<b>{sum.runs}</b> runs · <b>{sum.wkts}</b> wkts · <b>{sum.fours}</b>×4 · <b>{sum.sixes}</b>×6
                    </span>
                  </div>
                </div>
              </div>
            )}

            {canFullscreen && hasBalls && (
              <button
                type="button"
                className={styles.fsBtn}
                onClick={toggleFullscreen}
                aria-label={isFullscreen ? 'Exit full screen' : 'Full screen'}
                title={isFullscreen ? 'Exit full screen (Esc)' : 'Full screen'}
              >
                {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>
            )}

            <div className={styles.card} ref={cardRef} role="status" aria-live="polite" />

            {state.status === 'loading' && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[#F3F4F5]">
                <Loader2 className="h-8 w-8 animate-spin text-indigo-500" />
                <p className="text-xs font-bold uppercase tracking-widest text-slate-500">Loading {text.noun}…</p>
              </div>
            )}
            {state.status === 'error' && <Notice title={`Couldn't load the ${text.noun}`}>{state.message}</Notice>}
            {data && !hasBalls && (
              <Notice title={`No ${text.noun} data available`}>
                No tracked balls for {name} in this innings yet.
                {data.total_balls > 0 && <> {data.total_balls} {data.total_balls === 1 ? 'ball' : 'balls'}, none {text.empty}.</>}
              </Notice>
            )}
            <div ref={noGlRef} hidden>
              <Notice title="3D view unavailable">
                Your browser couldn&apos;t start 3D graphics. Turn on &quot;Use graphics acceleration when available&quot; in
                Chrome settings (System), restart the browser and open the {text.noun} again.
              </Notice>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default BeehiveModal;
