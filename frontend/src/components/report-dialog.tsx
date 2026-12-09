"use client";

import { useEffect, useState, type FormEvent } from "react";
import { api, getCurrentUser } from "@/features/community/api";
import { loginHref } from "@/lib/auth";

const reasons = [
  ["spam", "Spam or misleading"],
  ["harassment", "Harassment"],
  ["inappropriate_content", "Inappropriate content"],
  ["fraud", "Fraud or unsafe advice"],
  ["other", "Something else"],
] as const;

export function ReportDialog({ targetType, targetId, label = "Report" }: { targetType: "post" | "comment"; targetId: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<(typeof reasons)[number][0]>("spam");
  const [description, setDescription] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("communityAction") !== "report" ||
      url.searchParams.get("communityTargetType") !== targetType ||
      url.searchParams.get("communityTargetId") !== targetId) return;
    void getCurrentUser().then(() => {
      url.searchParams.delete("communityAction");
      url.searchParams.delete("communityTargetType");
      url.searchParams.delete("communityTargetId");
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
      setMessage("You’re signed in. Finish describing the report below.");
      setOpen(true);
    }).catch(() => undefined);
  }, [targetId, targetType]);

  function loginToReport() {
    const url = new URL(window.location.href);
    url.searchParams.set("communityAction", "report");
    url.searchParams.set("communityTargetType", targetType);
    url.searchParams.set("communityTargetId", targetId);
    window.location.assign(loginHref(url.pathname + url.search + url.hash));
  }

  async function openDialog() {
    setMessage("");
    try { await getCurrentUser(); setOpen(true); }
    catch (error) {
      if ((error as { status?: number }).status === 401 || /authentication required|session may have expired/i.test(error instanceof Error ? error.message : "")) {
        loginToReport();
      } else { setMessage(error instanceof Error ? error.message : "Could not open the report form."); setOpen(true); }
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setMessage("");
    try {
      await api("/reports", { method: "POST", body: JSON.stringify({ reason, description: description.trim(), targetType, targetId }) });
      setMessage("Thanks. Your report was sent to the moderation team."); setDescription("");
    } catch (error) {
      if ((error as { status?: number }).status === 401) {
        loginToReport();
      } else setMessage(error instanceof Error ? error.message : "Could not submit the report.");
    }
    finally { setBusy(false); }
  }
  return <>
    <button className="text-button report-trigger" type="button" onClick={() => { void openDialog(); }}>{label}</button>
    {open && <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
      <section className="dialog-card" role="dialog" aria-modal="true" aria-labelledby={`report-title-${targetId}`}>
        <button type="button" className="dialog-close" aria-label="Close report dialog" onClick={() => setOpen(false)}>×</button>
        <p className="eyebrow">Community care</p><h2 id={`report-title-${targetId}`}>Report this {targetType}</h2>
        <p className="dialog-intro">Tell the moderation team what needs a closer look. Reports are private.</p>
        <form onSubmit={submit} className="stack-form">
          <label>Reason<select value={reason} onChange={(event) => setReason(event.target.value as typeof reason)}>{reasons.map(([value, title]) => <option key={value} value={value}>{title}</option>)}</select></label>
          <label>What happened?<textarea required minLength={3} maxLength={2000} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Add a little context (3–2000 characters)" rows={4} /><small>{description.length}/2000</small></label>
          {message && <p className={message.startsWith("Thanks") ? "notice notice-success" : "notice notice-error"} role="status">{message}</p>}
          <div className="form-actions"><button type="button" className="button button-light" onClick={() => setOpen(false)}>Close</button><button className="button button-dark" disabled={busy || description.trim().length < 3}>{busy ? "Sending…" : "Send report"}</button></div>
        </form>
      </section>
    </div>}
  </>;
}
