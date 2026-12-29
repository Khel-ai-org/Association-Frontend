"use client";

import React, { useEffect, useRef, useState } from 'react';
import { Manrope, Inter } from 'next/font/google';
import { Loader2, Maximize2, Minimize2 } from 'lucide-react';
import { BALL_COLORS, createPitchMapScene, PitchMapBall, PitchMapBallKind, PitchMapSceneHandle, PitchMapView } from './pitchMapScene';
import styles from './PitchMapModal.module.css';

// Same fonts as WagonWheelModal (variable fonts, one file each).
const manrope = Manrope({ subsets: ['latin'] });
const inter = Inter({ subsets: ['latin'] });
const SWITZER_FONT = `Switzer, ${inter.style.fontFamily}, sans-serif`;

const SCORING_API_BASE = process.env.NEXT_PUBLIC_Backend_URL || "http://localhost:5500/api/v1";

// One ball from GET /api/v1/matches/:matchId/pitch-map (scoring-backend PitchMapService).
interface ApiPitchBall {
  ball_id: number;
  over: string;
  batter: { id: string; name: string; batting_hand: 'right' | 'left' | null } | null;
  total_runs: number;
  /** Runs off the bat; 4 or 6 is a boundary (the scorecard's 4s / 6s use the same rule). */
  batsman_runs: number;
  is_wide: boolean;
  is_no_ball: boolean;
  is_wicket: boolean;
  wicket_type: string | null;
  pitch: { x_m: number; y_m: number };
  line: 'stumps' | 'outside_off' | 'wide_outside_off' | 'outside_leg' | null;
}
interface ApiPitchMap {
  bowler: { id: string; name: string };
  total_balls: number;
  tracked_balls: number;
  balls: ApiPitchBall[];
}

const LINE_LABEL: Record<string, string> = {
  stumps: 'On the stumps',
  outside_off: 'Outside off',
  wide_outside_off: 'Wide of off',
  outside_leg: 'Outside leg',
};
const ORDINALS = ['1st', '2nd', '3rd', '4th'];

const isBoundary = (b: ApiPitchBall) => b.batsman_runs === 4 || b.batsman_runs === 6;
const kindOf = (b: ApiPitchBall): PitchMapBallKind => (b.is_wicket ? 'wicket' : isBoundary(b) ? 'boundary' : 'other');
const resultOf = (b: ApiPitchBall) => {
  if (b.is_wicket) return b.wicket_type ? `Wicket (${b.wicket_type})` : 'Wicket';
  const extra = b.is_wide ? ' (wide)' : b.is_no_ball ? ' (no ball)' : '';
  if (isBoundary(b)) return `${b.batsman_runs === 6 ? 'Six' : 'Four'}${extra}`;
  if (b.total_runs === 0) return `Dot ball${extra}`;
  return `${b.total_runs} run${b.total_runs === 1 ? '' : 's'}${extra}`;
};
const toSceneBall = (b: ApiPitchBall): PitchMapBall => ({
  id: b.ball_id,
  over: b.over,
  batter: b.batter?.name ?? 'Unknown batter',
  result: resultOf(b),
  kind: kindOf(b),
  x: b.pitch.x_m,
  y: b.pitch.y_m,
  line: b.line ? LINE_LABEL[b.line] ?? null : null,
});

/** Figures for the tracked balls only (the pitch map can't show untracked ones). */
function summarise(balls: ApiPitchBall[]) {
  const legal = balls.filter((b) => !b.is_wide && !b.is_no_ball);
  const runs = balls.reduce((a, b) => a + b.total_runs, 0);
  const wkts = balls.filter((b) => b.is_wicket).length;
  const dots = legal.filter((b) => b.total_runs === 0).length;
  return {
    runs,
    wkts,
    fours: balls.filter((b) => b.batsman_runs === 4).length,
    sixes: balls.filter((b) => b.batsman_runs === 6).length,
    boundaries: balls.filter((b) => !b.is_wicket && isBoundary(b)).length,
    dotPct: legal.length ? Math.round((100 * dots) / legal.length) : 0,
    econ: legal.length ? ((runs * 6) / legal.length).toFixed(2) : '–',
  };
}

type LoadState = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: ApiPitchMap };

interface PitchMapModalProps {
  isOpen: boolean;
  onClose: () => void;
  matchId: string;
  bowlerId: string;
  /** Shown while loading; the response's name is used once it arrives. */
  bowlerName: string;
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

export const PitchMapModal: React.FC<PitchMapModalProps> = ({ isOpen, onClose, matchId, bowlerId, bowlerName, innings }) => {
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  // Top view hidden for now: restore `const [view, setView]` with the view switches.
  const [view] = useState<PitchMapView>('broadcast');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const noGlRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<PitchMapSceneHandle | null>(null);

  // Load the bowler's balls. The scorecard mounts a fresh modal (keyed by bowler and
  // innings) for every open, so the initial 'loading' / 'broadcast' state needs no reset here.
  useEffect(() => {
    if (!isOpen) return;
    const ctrl = new AbortController();
    const url = `${SCORING_API_BASE}/api/v1/matches/${encodeURIComponent(matchId)}/pitch-map?bowler_id=${encodeURIComponent(bowlerId)}&innings=${innings}`;
    fetch(url, { credentials: 'include', signal: ctrl.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (!res.ok || !body?.data) throw new Error(body?.message || body?.error || `Could not load the pitch map (${res.status}).`);
        setState({ status: 'ready', data: body.data as ApiPitchMap });
      })
      .catch((err) => {
        if (ctrl.signal.aborted) return;
        console.error('Pitch map fetch error:', err);
        setState({ status: 'error', message: err instanceof Error ? err.message : 'Could not load the pitch map.' });
      });
    return () => ctrl.abort();
  }, [isOpen, matchId, bowlerId, innings]);

  // Build the 3D scene once the data is in; tear it down on close or reload. If the
  // browser can't give us a WebGL context, show the message panel instead of crashing.
  useEffect(() => {
    if (!isOpen || state.status !== 'ready' || !stageRef.current || !cardRef.current) return;
    let handle: PitchMapSceneHandle;
    try {
      handle = createPitchMapScene({
        stage: stageRef.current,
        card: cardRef.current,
        balls: state.data.balls.map(toSceneBall),
        font: manrope.style.fontFamily,
      });
    } catch (err) {
      console.error('Pitch map 3D view unavailable:', err);
      if (noGlRef.current) noGlRef.current.hidden = false;
      return;
    }
    sceneRef.current = handle;
    return () => { handle.dispose(); sceneRef.current = null; };
  }, [isOpen, state]);

  useEffect(() => {
    if (!isOpen) return;
    // In full screen the browser uses Esc to leave full screen; only close the modal otherwise.
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.fullscreenElement) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  // Track full screen (entered with our button, left with the button or Esc), and leave
  // it if the modal closes while the pitch is still full screen.
  useEffect(() => {
    const frame = frameRef.current;
    const onChange = () => {
      const on = !!frame && document.fullscreenElement === frame;
      setIsFullscreen(on);
      if (on) sceneRef.current?.replayDrop();               // balls drop in again, as when the pop-up opens
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      if (frame && document.fullscreenElement === frame) document.exitFullscreen().catch(() => {});
    };
  }, [isOpen]);

  if (!isOpen) return null;

  // Top view hidden for now: uncomment with the view switches.
  // const chooseView = (v: PitchMapView) => { setView(v); sceneRef.current?.setView(v); };
  const canFullscreen = typeof document !== 'undefined' && document.fullscreenEnabled;
  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else frameRef.current?.requestFullscreen().catch((err) => console.warn('Full screen refused:', err));
  };
  const data = state.status === 'ready' ? state.data : null;
  const name = data?.bowler.name || bowlerName;
  const inningsLabel = `${ORDINALS[innings - 1] ?? `${innings}th`} innings`;
  const sum = summarise(data?.balls ?? []);
  const legend = [
    { label: 'Wickets', short: 'Wickets', count: sum.wkts, color: BALL_COLORS.wicket },
    { label: 'Boundaries', short: '4s & 6s', count: sum.boundaries, color: BALL_COLORS.boundary },
    { label: 'Other balls', short: 'Other', count: (data?.balls.length ?? 0) - sum.wkts - sum.boundaries, color: BALL_COLORS.other },
  ];
  const hasBalls = !!data && data.tracked_balls > 0;
  const subtitle = !data || data.total_balls === 0
    ? inningsLabel
    : data.tracked_balls < data.total_balls
      ? `${inningsLabel} · ${data.tracked_balls} of ${data.total_balls} balls tracked`
      : `${inningsLabel} · all ${data.total_balls} balls tracked`;

  return (
    <div
      className={`${inter.className} fixed inset-0 z-[100] flex items-center justify-center bg-black/85 backdrop-blur-md p-4 animate-in fade-in duration-200`}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Pitch map: ${name}`}
    >
      <div
        className="relative flex max-h-[96vh] max-w-full flex-col overflow-hidden rounded-[28px] bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex h-[77px] shrink-0 items-center justify-between gap-4 border-b border-[#E1E3E4] bg-white px-6 py-4">
          <h2 className={`${manrope.className} text-[24px] font-semibold leading-[30px] tracking-[-0.32px] text-[#191C1D]`}>
            Pitch Map
          </h2>
          <div className="flex items-center gap-4 sm:gap-[33px]">
            {/* Top view hidden for now (to be shown later). To bring it back, uncomment this
                switch, the one in the full-screen overlay below, chooseView and setView.
            <div className="flex h-[44px] w-[200px] sm:w-[235px] items-center rounded-[10px] border border-[#E5E7EB] bg-white p-[3px]" role="group" aria-label="Camera view">
              {([
                { key: 'broadcast', label: 'Broadcast' },
                { key: 'top', label: 'Top View' },
              ] as const).map((opt) => {
                const active = view === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    aria-pressed={active}
                    disabled={!hasBalls}
                    onClick={() => chooseView(opt.key)}
                    style={{ fontFamily: active ? SWITZER_FONT : inter.style.fontFamily }}
                    className={`h-[36px] flex-1 cursor-pointer rounded-[10px] text-center text-[15px] sm:text-[16px] transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                      active
                        ? 'bg-[#0D0D12] font-semibold leading-[140%] text-white'
                        : 'font-medium leading-[18px] text-[#121212] hover:bg-[#F4F4F5]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            */}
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
        </div>

        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-6 pb-6 pt-4">
          {/* Bowler info, figures and colour key */}
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-[12px] border border-[#E1E3E4] bg-[#F3F4F5] px-4 py-2.5">
            <div className="flex min-w-0 flex-col">
              <span className={`${manrope.className} truncate text-[16px] font-semibold leading-6 tracking-[0.4px] text-[#191C1D]`}>{name}</span>
              <span style={{ fontFamily: SWITZER_FONT }} className="truncate text-[12px] leading-4 text-[#5D5E61]">{subtitle}</span>
            </div>

            {hasBalls && (
              <dl className="flex items-center gap-5" style={{ fontFamily: SWITZER_FONT }}>
                {[
                  { k: 'Balls', v: data.tracked_balls },
                  { k: 'Runs', v: sum.runs },
                  { k: 'Wkts', v: sum.wkts },
                  { k: '4s', v: sum.fours },
                  { k: '6s', v: sum.sixes },
                  { k: 'Dot %', v: sum.dotPct },
                  { k: 'Econ', v: sum.econ },
                ].map((s) => (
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

          {/* 3D pitch */}
          <div className={styles.frame} ref={frameRef}>
            <div className={styles.stage} ref={stageRef} />
            {hasBalls && <div className={styles.vignette} />}

            {/* Full screen: the broadcast-style overlays of the first version */}
            {isFullscreen && data && (
              <div className={`${styles.broadcast} ${view === 'top' ? styles.isTop : ''}`}>
                <div className={styles.tag} aria-hidden="true"><b>Pitch map</b><span>{inningsLabel}</span></div>
                {/* Top view hidden for now (see the header switch above).
                {hasBalls && (
                  <div className={styles.views} role="group" aria-label="Camera view">
                    {(['broadcast', 'top'] as const).map((v) => (
                      <button key={v} type="button" aria-pressed={view === v} onClick={() => chooseView(v)}>
                        {v === 'broadcast' ? 'Broadcast' : 'Top'}
                      </button>
                    ))}
                  </div>
                )}
                */}
                <div className={styles.l3}>
                  <div className={styles.l3Title}>
                    <span>{name}</span><span className={styles.dash}>–</span><span>All balls this match</span>
                  </div>
                  <div className={styles.l3Sub}>
                    {legend.map((k) => (
                      <span key={k.label} className={styles.key}><i className={styles.keyDot} style={{ background: k.color }} />{k.short}</span>
                    ))}
                    <span className={styles.stats}>
                      {data.tracked_balls < data.total_balls
                        ? <><b>{data.tracked_balls}</b> of <b>{data.total_balls}</b> balls tracked</>
                        : <><b>{data.tracked_balls}</b> balls</>}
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
                <p className="text-xs font-bold uppercase tracking-widest text-slate-500">Loading pitch map…</p>
              </div>
            )}
            {state.status === 'error' && <Notice title="Couldn't load the pitch map">{state.message}</Notice>}
            {data && data.tracked_balls === 0 && (
              <Notice title="No pitch map data available">
                No tracked balls for {name} in this innings yet.
                {data.total_balls > 0 && <> {data.total_balls} bowled, none marked with a pitching point.</>}
              </Notice>
            )}
            <div ref={noGlRef} hidden>
              <Notice title="3D view unavailable">
                Your browser couldn&apos;t start 3D graphics. Turn on &quot;Use graphics acceleration when available&quot; in
                Chrome settings (System), restart the browser and open the pitch map again.
              </Notice>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PitchMapModal;
