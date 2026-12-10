"use client";

import React from 'react';
import { AlertTriangle } from 'lucide-react';

// "Looks unusual — save anyway?" confirmation shared by Create and Edit Ground.
export default function GroundWarningModal({
  warnings,
  onConfirm,
  onCancel,
  busy = false,
}: {
  warnings: string[];
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
}) {
  if (warnings.length === 0) return null;
  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <div className="bg-white w-full max-w-[420px] rounded-[24px] shadow-2xl p-6 sm:p-8">
        <div className="w-14 h-14 bg-amber-50 rounded-full flex items-center justify-center mx-auto mb-4">
          <AlertTriangle className="w-7 h-7 text-amber-500" />
        </div>
        <h2 className="text-xl font-bold text-slate-900 text-center mb-3">This looks unusual</h2>
        <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700 mb-4">
          {warnings.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ul>
        <p className="text-sm font-semibold text-slate-900 text-center mb-5">Save anyway?</p>
        <div className="flex flex-col-reverse sm:flex-row gap-3">
          <button onClick={onCancel} disabled={busy} className="flex-1 py-3 rounded-2xl border border-slate-200 text-slate-700 font-bold text-sm hover:bg-slate-50 disabled:opacity-50">
            Go back
          </button>
          <button onClick={onConfirm} disabled={busy} className="flex-1 py-3 rounded-2xl bg-[#0F1117] text-white font-bold text-sm hover:bg-slate-800 disabled:opacity-50">
            Save anyway
          </button>
        </div>
      </div>
    </div>
  );
}
