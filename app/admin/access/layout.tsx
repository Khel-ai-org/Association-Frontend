"use client";
import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { useAccessTabs } from "../hooks/useAccessTabs";

// Shell for the Access Management pages: header + tabs for the pages this user may open.
export default function AccessLayout({ children }: { children: React.ReactNode }) {
  const { tabs } = useAccessTabs();
  const pathname = usePathname();
  const current = tabs.find((t) => pathname.startsWith(t.href));

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-sm">
        <Link href="/admin/setting" className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900">
          <ChevronLeft size={16} /> Settings
        </Link>
      </div>

      <div className="bg-white rounded-[24px] border border-slate-100 p-5">
        <h1 className="text-xl font-bold text-slate-900">Roles &amp; Access</h1>
        <p className="text-sm text-slate-500 mt-0.5">Control who can do what in your association.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          {tabs.map((t) => (
            <Link
              key={t.id}
              href={t.href}
              className={`px-4 py-2 rounded-xl text-sm font-semibold transition-colors ${
                pathname.startsWith(t.href) ? "bg-[#0F1117] text-white" : "bg-slate-50 text-slate-600 hover:bg-slate-100"
              }`}
            >
              {t.title}
            </Link>
          ))}
        </div>
      </div>

      {/* A page is only shown if its tab is allowed for this user (direct URLs are blocked too). */}
      {current ? (
        children
      ) : (
        <div className="bg-white rounded-[24px] border border-slate-100 p-10 text-center">
          <h2 className="text-lg font-bold text-slate-900">You don&apos;t have access to this page</h2>
          <p className="text-sm text-slate-500 mt-1">Ask your association admin if you need it.</p>
        </div>
      )}
    </div>
  );
}
