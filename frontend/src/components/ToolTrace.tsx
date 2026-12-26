import { useState } from "react";
import { ChevronDown, ChevronRight, Wrench, CheckCircle2, XCircle, Loader2 } from "lucide-react";
import type { ToolTraceItem } from "../api";

export default function ToolTrace({ tools }: { tools: ToolTraceItem[] }) {
  const [openIdx, setOpenIdx] = useState<number | null>(null);

  if (!tools.length) return null;

  return (
    <div className="mb-2 space-y-1.5">
      {tools.map((t, idx) => {
        const isOpen = openIdx === idx;
        return (
          <div
            key={`${t.name}-${idx}`}
            className={`rounded-lg border text-xs ${
              t.status === "error"
                ? "bg-red-50 border-red-200"
                : "bg-slate-50 border-slate-200"
            }`}
          >
            <button
              type="button"
              onClick={() => setOpenIdx(isOpen ? null : idx)}
              className="w-full flex items-center justify-between px-2.5 py-1.5 text-left cursor-pointer"
            >
              <div className="flex items-center gap-1.5 font-mono text-slate-700">
                {t.status === "running" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-orange-500" />
                ) : t.status === "error" ? (
                  <XCircle className="w-3.5 h-3.5 text-red-500" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                )}
                <Wrench className="w-3 h-3 text-slate-400" />
                <span className="font-semibold">{t.name}</span>
                {t.durationMs !== undefined && (
                  <span className="text-[10px] text-slate-400">({t.durationMs}ms)</span>
                )}
              </div>
              {isOpen ? (
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
              )}
            </button>

            {isOpen && (
              <div className="px-2.5 pb-2 pt-1 border-t border-slate-200/70 space-y-1.5 font-mono text-[11px] overflow-x-auto">
                <div>
                  <span className="text-slate-500">Args:</span>
                  <pre className="mt-0.5 bg-white p-1.5 rounded border border-slate-100 max-h-28 overflow-auto">
                    {JSON.stringify(t.args, null, 2)}
                  </pre>
                </div>
                {t.result !== undefined && (
                  <div>
                    <span className="text-slate-500">Result:</span>
                    <pre className="mt-0.5 bg-white p-1.5 rounded border border-slate-100 max-h-40 overflow-auto">
                      {JSON.stringify(t.result, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}