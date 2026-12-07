"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import TournamentList from "../../components/ground/Tournament";
import useGoBack from "../../hooks/useGoBack";
import { ArrowLeft, MapPin } from 'lucide-react';

interface GroundInfo {
  id: string;
  name: string;
  location: string;
  pitchType?: string;
  straightBoundary?: number | string;
  sideBoundary?: number | string;
  numberOfPitches?: number | null;
  groundCapacity?: number | null;
}

const hasValue = (v: unknown) => v !== null && v !== undefined && v !== '';

export default function GroundTournamentsPage() {
  const params = useParams();
  const router = useRouter();
  const goBack = useGoBack('/admin/ground');

  const groundId = params.groundId as string;

  const [ground, setGround] = useState<GroundInfo | null>(null);
  const [groundError, setGroundError] = useState(false);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/ground/${groundId}`, { credentials: 'include' });
        if (!res.ok) {
          // 400/403/404 = this id is not a ground the admin can open; anything else is a temporary fault.
          if ([400, 403, 404].includes(res.status)) setNotFound(true);
          else setGroundError(true);
          return;
        }
        setGround(await res.json());
      } catch (err) {
        console.error('Error loading ground:', err);
        setGroundError(true);
      }
    };
    load();
  }, [groundId]);

  return (
    <div className="max-w-[1600px] mx-auto space-y-6">
      <div className="flex flex-row gap-5 mb-2">
        <button onClick={goBack} className="text-3xl text-gray-700 font-medium flex items-center gap-1 cursor-pointer" aria-label="Back">
          <ArrowLeft className="w-5 h-5 mr-1" />
        </button>
        <div className="flex items-center min-w-0 text-[14px] font-medium text-slate-700">
          <button onClick={() => router.push('/admin/ground')} className="cursor-pointer hover:underline hover:text-slate-900 shrink-0">Grounds</button>
          <span className="mx-2 text-slate-400 font-light">{">"}</span>
          <span className="text-slate-900 truncate max-w-[60vw]" title={ground?.name}>{ground?.name || (groundError || notFound ? 'Ground' : 'Loading...')}</span>
        </div>
      </div>

      {notFound ? (
        <div className="bg-white border border-gray-200 shadow-xs rounded-[24px] p-12 text-center">
          <h1 className="text-xl font-bold text-slate-900 mb-2">Ground not found</h1>
          <p className="text-sm text-slate-600 mb-5">This ground does not exist or you do not have access to it. It may have been removed, or the link may be wrong.</p>
          <button onClick={() => router.push('/admin/ground')} className="px-5 py-2.5 rounded-xl bg-[#0F1117] text-white text-sm font-semibold hover:bg-slate-800 cursor-pointer">Back to Grounds</button>
        </div>
      ) : (<>
      {/* Ground info — a single slim strip: name + location */}
      <div className="bg-white border border-gray-200 shadow-xs rounded-2xl px-5 py-3">
        {groundError ? (
          <p className="text-sm text-red-600">We couldn&apos;t load this ground&apos;s details. Please check your internet connection and refresh the page.</p>
        ) : !ground ? (
          <div className="animate-pulse h-5 bg-slate-200 rounded w-1/3" />
        ) : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
            <h1 title={ground.name} className="text-base font-bold text-slate-900 truncate max-w-full">{ground.name}</h1>
            <span className="text-slate-300">|</span>
            <p className="text-slate-700 text-sm flex items-center gap-1 min-w-0">
              <MapPin className="w-3.5 h-3.5 shrink-0" />
              <span title={ground.location} className="truncate">{ground.location}</span>
            </p>
            {/* Pitch type + boundaries, right corner */}
            <div className="ml-auto flex items-center gap-4 text-xs text-slate-700 shrink-0">
              <span>Pitch: <b className="text-slate-900">{ground.pitchType || '-'}</b></span>
              <span>Straight: <b className="text-slate-900">{hasValue(ground.straightBoundary) ? `${ground.straightBoundary} m` : '-'}</b></span>
              <span>Side: <b className="text-slate-900">{hasValue(ground.sideBoundary) ? `${ground.sideBoundary} m` : '-'}</b></span>
            </div>
          </div>
        )}
      </div>

      <TournamentList groundId={groundId} />
      </>)}
    </div>
  );
}
