"use client";

import React, { useEffect, useState } from 'react';

// The scoring service records `winner_team` on a tournament once its final is decided.
// `externalTournamentId` is the scoring service's own tournament id (not the core id).
function useTournamentWinner(
  externalTournamentId?: string | null,
  coreTournamentId?: string | null
): { winner: string; resultMessage: string } {
  const [winner, setWinner] = useState('');
  // Overall result of a completed tournament (e.g. "Series was drawn"), used when there is no winner
  const [resultMessage, setResultMessage] = useState('');

  useEffect(() => {
    setWinner('');
    setResultMessage('');
    if (!externalTournamentId && !coreTournamentId) return;
    let cancelled = false;
    (async () => {
      try {
        let externalId = externalTournamentId;
        // The tournament list doesn't always carry the scoring service's id: look it up on the core tournament.
        if (!externalId && coreTournamentId) {
          const coreRes = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/tournaments/${coreTournamentId}`, {
            credentials: 'include',
          });
          if (!coreRes.ok) return;
          const core = await coreRes.json();
          externalId = core?.externalTournamentId;
        }
        if (!externalId) return;
        const res = await fetch(
          `${process.env.NEXT_PUBLIC_SCORING_API_URL}/api/v1/tournaments/${externalId}`,
          { headers: { 'ngrok-skip-browser-warning': 'true', 'Content-Type': 'application/json' } }
        );
        if (!res.ok) return;
        const data = await res.json();
        const t = data?.tournament ?? data;
        if (cancelled) return;
        if (t?.winner_team?.name) setWinner(String(t.winner_team.name));
        else if (t?.result_message && (t.is_completed || t.status === 'completed')) setResultMessage(String(t.result_message));
      } catch {
        /* no winner to show */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [externalTournamentId, coreTournamentId]);

  return { winner, resultMessage };
}

// variant "header": full-width champion line for the tournament page; "card": compact line for a tournament card.
export default function TournamentWinner({
  externalTournamentId,
  coreTournamentId,
  variant = 'card',
  onResolved,
  isSeries = false,
}: {
  externalTournamentId?: string | null;
  coreTournamentId?: string | null;
  variant?: 'header' | 'card';
  // Lets the parent know whether a winner has been declared (e.g. to hide the edit button).
  onResolved?: (hasWinner: boolean) => void;
  // Bilateral series: say "series" instead of "tournament".
  isSeries?: boolean;
}) {
  const noun = isSeries ? 'series' : 'tournament';
  const { winner, resultMessage } = useTournamentWinner(externalTournamentId, coreTournamentId);
  useEffect(() => {
    onResolved?.(!!winner);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [winner]);
  if (!winner && !resultMessage) return null;
  const text = winner ? null : resultMessage;

  if (variant === 'header') {
    return (
      <div className="w-full mt-3 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
        <span className="text-lg" aria-hidden="true">🏆</span>
        <p className="text-sm text-amber-900">
          {text ? <span className="font-bold">{text}</span> : <><span className="font-bold">{winner}</span> is the winning team of this {noun}</>}
        </p>
      </div>
    );
  }

  return (
    <div className="mt-2 flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-900">
      <span aria-hidden="true">🏆</span>
      <span className="truncate">{text ?? `${winner} won this ${noun}`}</span>
    </div>
  );
}
