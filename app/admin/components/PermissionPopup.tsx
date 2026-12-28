"use client";

import { useEffect, useState } from "react";
import { PERMISSION_EVENT } from "@/lib/backendFetch";

// Shown when the server refuses a request with 403 FORBIDDEN. Triggered by lib/backendFetch.ts,
// so individual screens don't need their own handling.
export default function PermissionPopup() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(PERMISSION_EVENT, show);
    return () => window.removeEventListener(PERMISSION_EVENT, show);
  }, []);

  if (!open) return null;
  const close = () => setOpen(false);

  return (
    <div className="fixed inset-0 z-[10001] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" onClick={close}>
      <div
        role="alertdialog"
        aria-labelledby="permission-popup-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[400px] rounded-[28px] bg-white p-6 text-center shadow-2xl"
      >
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-amber-50">
          <span className="text-3xl font-black text-amber-500">!</span>
        </div>
        <h3 id="permission-popup-title" className="mb-2 text-xl font-bold text-[#0B1530]">Permission needed</h3>
        <p className="mb-6 text-sm font-medium leading-relaxed text-[#7384A6]">
          You don&apos;t have permission to do this. Please ask your association admin to give you access.
        </p>
        <button
          autoFocus
          onClick={close}
          className="w-full rounded-2xl bg-[#FF5521] py-3 text-base font-bold text-white transition-colors hover:bg-[#E04416] active:scale-[0.98]"
        >
          OK
        </button>
      </div>
    </div>
  );
}
