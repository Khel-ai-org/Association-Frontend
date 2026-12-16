"use client";

import { useEffect, useRef } from "react";
import { X, CheckCircle2, AlertCircle } from "lucide-react";
import { createLogger } from "@/app/utils/logger";

const log = createLogger("StatusModal");

// The popup closes itself after this long if the user doesn't dismiss it first.
const AUTO_CLOSE_MS = 2500;

interface StatusModalProps {
  isOpen: boolean;
  onClose: () => void;
  type: "success" | "error";
  title: string;
  message: string;
  // Stacking order; raise it when the popup must appear above another modal (default z-50).
  zIndexClass?: string;
}

export default function StatusModal({ isOpen, onClose, type, title, message, zIndexClass = "z-50" }: StatusModalProps) {
  // Keep the latest onClose without restarting the timer when the parent re-renders.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // Escape closes the popup, same as the X button.
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    log.info("popup shown", { type, title, message });
    const timer = setTimeout(() => {
      log.debug("popup auto-closed", { title, afterMs: AUTO_CLOSE_MS });
      onCloseRef.current();
    }, AUTO_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [isOpen, type, title, message]);

  if (!isOpen) return null;

  return (
    <div className={`fixed inset-0 ${zIndexClass} flex items-center justify-center bg-black/30 backdrop-blur-sm p-4`}>
      <div className="bg-white rounded-2xl shadow-xl p-6 w-full max-w-sm relative animate-in fade-in zoom-in duration-200">
        <button 
          onClick={onClose}
          className="absolute top-4 right-4 text-gray-400 hover:text-gray-600"
        >
          <X size={20} />
        </button>
        
        <div className="flex flex-col items-center text-center mt-2">
          {type === "success" ? (
            <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mb-4">
              <CheckCircle2 className="w-10 h-10 text-green-500" />
            </div>
          ) : (
            <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mb-4">
              <AlertCircle className="w-10 h-10 text-red-500" />
            </div>
          )}
          
          <h3 className="text-xl font-bold text-[#0D0D12] mb-1">{title}</h3>
          <p className="text-gray-500">{message}</p>
        </div>
      </div>
    </div>
  );
}