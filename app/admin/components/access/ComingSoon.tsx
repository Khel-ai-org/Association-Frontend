import React from "react";

export default function ComingSoon({ title, description }: { title: string; description: string }) {
  return (
    <div className="bg-white rounded-[24px] border border-slate-100 p-10 text-center">
      <h2 className="text-lg font-bold text-slate-900">{title}</h2>
      <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">{description}</p>
      <span className="inline-block mt-4 text-[11px] font-bold px-2.5 py-1 rounded-md bg-amber-50 text-amber-700">Coming soon</span>
    </div>
  );
}
