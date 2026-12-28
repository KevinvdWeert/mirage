"use client";

import { useState } from "react";
import { FileDown } from "lucide-react";
import { useDesktop } from "@/lib/desktop";

/** The desktop app saves the report as a PDF; a browser opens it to print. */
export function ReportButton({ engagementId, className }: { engagementId: string; className: string }) {
  const desktop = useDesktop();
  const [state, setState] = useState<{ busy: boolean; note: string }>({ busy: false, note: "" });
  const label = <><FileDown size={14} aria-hidden /> {state.busy ? "Making the PDF" : "Report as PDF"}</>;
  const save = desktop?.saveReport;
  if (!save) return <a className={className} href={`/report/${encodeURIComponent(engagementId)}`} target="_blank" rel="noreferrer">{label}</a>;
  return (
    <>
      <button type="button" className={className} disabled={state.busy} onClick={async () => {
        setState({ busy: true, note: "" });
        const result = await save(engagementId).catch(() => ({ error: "The report could not be saved." }));
        setState({ busy: false, note: "error" in result ? result.error : "saved" in result ? `Saved as ${result.saved}` : "" });
      }}>{label}</button>
      {state.note && <span role="status" className="text-sm opacity-70">{state.note}</span>}
    </>
  );
}
