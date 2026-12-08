"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { api, apiDownload, apiUpload, getToken } from "@/lib/api";
import { resolveHtmlAssetsForPreview } from "@/lib/emailCompiler";
import { TemplateModal } from "./TemplateModal";
import {
  DefaultSenderOption,
  MailBatchDetail,
  MailBatchSummary,
  MailTemplate,
  RecipientDraft,
  SenderProfileOption,
  cardStyle,
  formatBytes,
  inputStyle,
} from "./types";

const BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

const STATUS_BADGE: Record<string, { bg: string; color: string }> = {
  PENDING: { bg: "#f3f4f6", color: "#4b5563" },
  DRAFT: { bg: "#fef3c7", color: "#92400e" },
  APPROVED: { bg: "#d1fae5", color: "#065f46" },
  REJECTED: { bg: "#fee2e2", color: "#991b1b" },
  SENT: { bg: "#dbeafe", color: "#1e40af" },
  FAILED: { bg: "#fee2e2", color: "#991b1b" },
  SUPPRESSED: { bg: "#fce7f3", color: "#9d174d" },
};

function StatusBadge({ status }: { status: string }) {
  const c = STATUS_BADGE[status] ?? STATUS_BADGE.PENDING;
  return (
    <span style={{ background: c.bg, color: c.color, borderRadius: 20, padding: "2px 10px", fontSize: 11, fontWeight: 700, whiteSpace: "nowrap" }}>
      {status}
    </span>
  );
}

async function fetchBannerDataUrl(templateId: number): Promise<string | null> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const resp = await fetch(`${BASE}/api/send-mail/templates/${templateId}/banner`, { headers });
  if (!resp.ok) return null;
  const blob = await resp.blob();
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.readAsDataURL(blob);
  });
}

export default function SendMailPage() {
  const [step, setStep] = useState<number>(1);
  const [templates, setTemplates] = useState<MailTemplate[]>([]);
  const [batches, setBatches] = useState<MailBatchSummary[]>([]);
  const [activeBatch, setActiveBatch] = useState<MailBatchDetail | null>(null);
  const [senders, setSenders] = useState<SenderProfileOption[]>([]);
  const [defaultSender, setDefaultSender] = useState<DefaultSenderOption | null>(null);

  const [templateModal, setTemplateModal] = useState<{ open: boolean; editing: MailTemplate | null }>({
    open: false,
    editing: null,
  });
  const [bannerDataUrl, setBannerDataUrl] = useState<string | null>(null);
  const [templatePreviewHtml, setTemplatePreviewHtml] = useState<string | null>(null);
  const [step1PreviewDevice, setStep1PreviewDevice] = useState<"desktop" | "mobile">("desktop");

  // Manual recipient form
  const [manualName, setManualName] = useState("");
  const [manualEmail, setManualEmail] = useState("");
  const [manualVars, setManualVars] = useState<Record<string, string>>({});
  const [extraCustomPairs, setExtraCustomPairs] = useState<{ key: string; value: string }[]>([]);
  const [csvText, setCsvText] = useState("");
  const [showPasteCsv, setShowPasteCsv] = useState(false);

  // Step 3 & 4 & 5 state
  const [extraInstructions, setExtraInstructions] = useState("");
  const [reviewFilter, setReviewFilter] = useState<string>("ALL");
  const [respectQuota, setRespectQuota] = useState<boolean>(true);
  const [showBatchesModal, setShowBatchesModal] = useState(false);

  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const importFileRef = useRef<HTMLInputElement>(null);
  const batchAttRef = useRef<HTMLInputElement>(null);

  const flash = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 4500);
  };

  const loadBatchDetail = useCallback(async (batchId: number) => {
    const detail = await api<MailBatchDetail>(`/api/send-mail/batches/${batchId}`);
    setActiveBatch(detail);
    setExtraInstructions(detail.extra_instructions ?? "");
    return detail;
  }, []);

  const loadInitial = useCallback(async () => {
    try {
      const [tplRes, batchRes, senderRes] = await Promise.all([
        api<{ items: MailTemplate[] }>("/api/send-mail/templates"),
        api<{ items: MailBatchSummary[] }>("/api/send-mail/batches"),
        api<{ default: DefaultSenderOption; items: SenderProfileOption[] }>("/api/sender-profiles"),
      ]);
      setTemplates(tplRes.items);
      setBatches(batchRes.items);
      setSenders(senderRes.items.filter((s) => s.enabled));
      setDefaultSender(senderRes.default);

      if (batchRes.items.length > 0) {
        await loadBatchDetail(batchRes.items[0].id);
      } else {
        const created = await api<MailBatchSummary>("/api/send-mail/batches", {
          method: "POST",
          body: JSON.stringify({
            template_id: tplRes.items[0]?.id ?? null,
          }),
        });
        setBatches([created]);
        await loadBatchDetail(created.id);
      }
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [loadBatchDetail]);

  useEffect(() => {
    loadInitial();
  }, [loadInitial]);

  // Load banner data URL + live template preview whenever active template changes
  const selectedTemplate = useMemo(
    () => templates.find((t) => t.id === activeBatch?.template_id) ?? activeBatch?.template ?? null,
    [templates, activeBatch],
  );

  useEffect(() => {
    let cancelled = false;
    if (!selectedTemplate) {
      setBannerDataUrl(null);
      setTemplatePreviewHtml(null);
      return;
    }
    (async () => {
      const dataUrl = selectedTemplate.has_banner
        ? await fetchBannerDataUrl(selectedTemplate.id)
        : null;
      if (cancelled) return;
      setBannerDataUrl(dataUrl);
      const preview = await api<{ body_html: string }>(`/api/send-mail/templates/${selectedTemplate.id}/preview`, {
        method: "POST",
        body: JSON.stringify({ banner_data_url: dataUrl }),
      });
      if (!cancelled) setTemplatePreviewHtml(resolveHtmlAssetsForPreview(preview.body_html));
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedTemplate]);

  async function refreshBatchesAndCurrent(batchId: number) {
    const [batchRes] = await Promise.all([
      api<{ items: MailBatchSummary[] }>("/api/send-mail/batches"),
      loadBatchDetail(batchId),
    ]);
    setBatches(batchRes.items);
  }

  async function createNewBatch() {
    setBusy("Creating new batch…");
    setError(null);
    try {
      const created = await api<MailBatchSummary>("/api/send-mail/batches", {
        method: "POST",
        body: JSON.stringify({
          template_id: selectedTemplate?.id ?? templates[0]?.id ?? null,
          sender_profile_id: activeBatch?.sender_profile_id ?? null,
        }),
      });
      await refreshBatchesAndCurrent(created.id);
      setStep(1);
      flash(`Created new batch "${created.name}"`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function selectTemplateForBatch(templateId: number) {
    if (!activeBatch) return;
    setError(null);
    try {
      await api(`/api/send-mail/batches/${activeBatch.id}`, {
        method: "PATCH",
        body: JSON.stringify({ template_id: templateId }),
      });
      await refreshBatchesAndCurrent(activeBatch.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function selectSenderForBatch(val: string) {
    if (!activeBatch) return;
    setError(null);
    try {
      if (val === "default") {
        await api(`/api/send-mail/batches/${activeBatch.id}`, {
          method: "PATCH",
          body: JSON.stringify({ clear_sender_profile: true }),
        });
      } else {
        await api(`/api/send-mail/batches/${activeBatch.id}`, {
          method: "PATCH",
          body: JSON.stringify({ sender_profile_id: Number(val) }),
        });
      }
      await refreshBatchesAndCurrent(activeBatch.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const templateCustomVars = useMemo(() => {
    const raw = selectedTemplate?.variables ?? [];
    return raw.filter((v) => !["name", "full_name", "first_name", "email"].includes(v));
  }, [selectedTemplate]);

  async function addManualRecipient(e: React.FormEvent) {
    e.preventDefault();
    if (!activeBatch) return;
    if (!manualEmail.trim()) {
      setError("Recipient email is required.");
      return;
    }
    const mergedVars: Record<string, string> = {};
    for (const [k, v] of Object.entries(manualVars)) {
      if (v.trim()) mergedVars[k] = v.trim();
    }
    for (const pair of extraCustomPairs) {
      if (pair.key.trim() && pair.value.trim()) {
        mergedVars[pair.key.trim()] = pair.value.trim();
      }
    }
    setBusy("Adding recipient…");
    setError(null);
    try {
      const res = await api<{ added: number; skipped_duplicates: number }>(
        `/api/send-mail/batches/${activeBatch.id}/recipients`,
        {
          method: "POST",
          body: JSON.stringify({
            recipients: [{ name: manualName.trim() || null, email: manualEmail.trim(), variables: mergedVars }],
          }),
        },
      );
      setManualName("");
      setManualEmail("");
      setManualVars({});
      setExtraCustomPairs([]);
      await refreshBatchesAndCurrent(activeBatch.id);
      flash(res.added ? "Recipient added" : "Duplicate email skipped");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function importFile(file: File | null) {
    if (!file || !activeBatch) return;
    setBusy(`Importing ${file.name}…`);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await apiUpload<{ added: number; skipped_duplicates: number; invalid_emails: number }>(
        `/api/send-mail/batches/${activeBatch.id}/import-file`,
        fd,
      );
      await refreshBatchesAndCurrent(activeBatch.id);
      flash(`Imported ${res.added} recipient(s) (${res.skipped_duplicates} duplicate skipped)`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
      if (importFileRef.current) importFileRef.current.value = "";
    }
  }

  async function importCsvText() {
    if (!activeBatch || !csvText.trim()) return;
    setBusy("Importing CSV…");
    setError(null);
    try {
      const res = await api<{ added: number; skipped_duplicates: number }>(
        `/api/send-mail/batches/${activeBatch.id}/import-csv-text`,
        { method: "POST", body: JSON.stringify({ csv_text: csvText }) },
      );
      setCsvText("");
      setShowPasteCsv(false);
      await refreshBatchesAndCurrent(activeBatch.id);
      flash(`Imported ${res.added} recipient(s)`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function uploadBatchAttachments(files: FileList | null) {
    if (!files?.length || !activeBatch) return;
    setBusy("Uploading attachment(s)…");
    setError(null);
    try {
      const fd = new FormData();
      Array.from(files).forEach((f) => fd.append("files", f));
      await apiUpload(`/api/send-mail/batches/${activeBatch.id}/attachments`, fd);
      await loadBatchDetail(activeBatch.id);
      flash("Attachment(s) added to batch");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
      if (batchAttRef.current) batchAttRef.current.value = "";
    }
  }

  async function generateDrafts(regenerate = false) {
    if (!activeBatch) return;
    setBusy("Generating personalized drafts with AI…");
    setError(null);
    try {
      const res = await api<{ drafted: number; passed: number; failed_validation: number; errors: string[] }>(
        `/api/send-mail/batches/${activeBatch.id}/generate-drafts`,
        {
          method: "POST",
          body: JSON.stringify({
            regenerate,
            extra_instructions: extraInstructions.trim() || null,
          }),
        },
      );
      await refreshBatchesAndCurrent(activeBatch.id);
      if (res.errors?.length) {
        setError(`Some drafts had errors: ${res.errors.slice(0, 3).join("; ")}`);
      }
      flash(`Drafted ${res.drafted} email(s) (${res.passed} valid, ${res.failed_validation} need review)`);
      setStep(4);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function approveAll() {
    if (!activeBatch) return;
    setBusy("Approving all passing drafts…");
    setError(null);
    try {
      const res = await api<{ approved: number }>(`/api/send-mail/batches/${activeBatch.id}/approve-all`, {
        method: "POST",
      });
      await refreshBatchesAndCurrent(activeBatch.id);
      flash(`Approved ${res.approved} draft(s)`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function sendApproved() {
    if (!activeBatch) return;
    const count = activeBatch.approved_count;
    if (count === 0) {
      setError("No approved drafts to send. Approve drafts in Step 4 first.");
      return;
    }
    if (!confirm(`Send ${count} approved email(s) from ${activeBatch.from_name} <${activeBatch.from_email}>?`)) {
      return;
    }
    setBusy(`Sending ${count} email(s)…`);
    setError(null);
    try {
      const res = await api<{ sent: number; failed: number; suppressed: number; skipped_quota: number }>(
        `/api/send-mail/batches/${activeBatch.id}/send`,
        {
          method: "POST",
          body: JSON.stringify({
            sender_profile_id: activeBatch.sender_profile_id,
            respect_quota: respectQuota,
          }),
        },
      );
      await refreshBatchesAndCurrent(activeBatch.id);
      flash(`Sent ${res.sent}, Failed ${res.failed}, Suppressed ${res.suppressed}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  const filteredDrafts = useMemo(() => {
    const list = activeBatch?.recipients ?? [];
    if (reviewFilter === "ALL") return list;
    return list.filter((r) => r.status === reviewFilter);
  }, [activeBatch, reviewFilter]);

  const steps = [
    { num: 1, title: "Template & Banner" },
    { num: 2, title: `Recipients (${activeBatch?.total_recipients ?? 0})` },
    { num: 3, title: "Sender & AI Draft" },
    { num: 4, title: `Approve (${activeBatch?.approved_count ?? 0}/${activeBatch?.total_recipients ?? 0})` },
    { num: 5, title: `Send (${activeBatch?.sent_count ?? 0} sent)` },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {templateModal.open && (
        <TemplateModal
          initial={templateModal.editing}
          onClose={() => setTemplateModal({ open: false, editing: null })}
          onSaved={async (saved) => {
            const tplRes = await api<{ items: MailTemplate[] }>("/api/send-mail/templates");
            setTemplates(tplRes.items);
            if (activeBatch) {
              await selectTemplateForBatch(saved.id);
            }
            flash(`Saved template "${saved.name}"`);
          }}
        />
      )}

      {showBatchesModal && (
        <div
          onClick={() => setShowBatchesModal(false)}
          style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000 }}
        >
          <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 16, padding: 24, width: 640, maxWidth: "95vw", maxHeight: "80vh", overflowY: "auto" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: "#0f3622" }}>Send Mail Batches History</h2>
              <button onClick={() => setShowBatchesModal(false)} style={{ background: "none", border: "none", fontSize: 18, cursor: "pointer", color: "#6b9e7e" }}>✕</button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {batches.map((b) => (
                <div
                  key={b.id}
                  style={{
                    display: "flex", justifyContent: "space-between", alignItems: "center",
                    padding: "10px 14px", borderRadius: 10,
                    border: b.id === activeBatch?.id ? "2px solid #1a5c38" : "1px solid #dceae2",
                    background: b.id === activeBatch?.id ? "#f0fdf4" : "#fff",
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13, color: "#0f3622" }}>{b.name}</div>
                    <div style={{ fontSize: 11, color: "#6b9e7e" }}>
                      {b.template_name ?? "No template"} · {b.total_recipients} recipients · {b.approved_count} approved · {b.sent_count} sent
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      onClick={async () => {
                        await loadBatchDetail(b.id);
                        setShowBatchesModal(false);
                      }}
                      style={{ background: "#1a5c38", color: "#fff", border: "none", borderRadius: 6, padding: "5px 12px", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
                    >
                      Open
                    </button>
                    {batches.length > 1 && (
                      <button
                        onClick={async () => {
                          if (!confirm(`Delete batch "${b.name}"?`)) return;
                          await api(`/api/send-mail/batches/${b.id}`, { method: "DELETE" });
                          const nextList = batches.filter((x) => x.id !== b.id);
                          setBatches(nextList);
                          if (activeBatch?.id === b.id && nextList[0]) await loadBatchDetail(nextList[0].id);
                        }}
                        style={{ background: "#fee2e2", color: "#dc2626", border: "none", borderRadius: 6, padding: "5px 10px", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 800, color: "#0f3622", margin: 0 }}>
            Send Mail
            {activeBatch && (
              <span style={{ fontSize: 13, fontWeight: 500, color: "#6b9e7e", marginLeft: 10 }}>
                {activeBatch.name}
              </span>
            )}
          </h1>
          <p style={{ color: "#6b9e7e", fontSize: 13, marginTop: 2 }}>
            Personalized onboarding, credentials &amp; direct mail — Template · Manual/CSV/Excel · AI Draft · Approval · Send
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            onClick={() => setShowBatchesModal(true)}
            style={{ background: "#f0f7f3", color: "#1a5c38", border: "1px solid #cce0d4", borderRadius: 8, padding: "8px 14px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
          >
            📁 Batches ({batches.length})
          </button>
          <button
            onClick={createNewBatch}
            disabled={!!busy}
            style={{ background: "linear-gradient(135deg,#0f3622,#1a5c38)", color: "#fff", border: "none", borderRadius: 8, padding: "8px 16px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
          >
            + New Mail Batch
          </button>
        </div>
      </div>

      {/* Stepper */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 8 }}>
        {steps.map((s) => {
          const active = step === s.num;
          return (
            <button
              key={s.num}
              onClick={() => setStep(s.num)}
              style={{
                textAlign: "left",
                padding: "10px 12px",
                borderRadius: 10,
                border: active ? "2px solid #1a5c38" : "1px solid #dceae2",
                background: active ? "#e8f5ee" : "#fff",
                cursor: "pointer",
              }}
            >
              <div style={{ fontSize: 10, fontWeight: 800, color: active ? "#1a5c38" : "#6b9e7e", textTransform: "uppercase" }}>
                Step {s.num}
              </div>
              <div style={{ fontSize: 12, fontWeight: 700, color: "#0f3622", marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {s.title}
              </div>
            </button>
          );
        })}
      </div>

      {busy && (
        <div style={{ background: "#eff6ff", border: "1px solid #bfdbfe", borderRadius: 10, padding: "10px 16px", fontSize: 13, color: "#1e40af", fontWeight: 600 }}>
          ⟳ {busy}
        </div>
      )}
      {error && (
        <div style={{ background: "#fff5f5", border: "1px solid #fecaca", borderRadius: 10, padding: "10px 16px", fontSize: 13, color: "#dc2626" }}>
          ⚠ {error}
        </div>
      )}
      {notice && (
        <div style={{ background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 10, padding: "10px 16px", fontSize: 13, color: "#15803d", fontWeight: 600 }}>
          ✓ {notice}
        </div>
      )}

      {/* STEP 1: TEMPLATE & BANNER */}
      {step === 1 && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1.1fr", gap: 18, alignItems: "start" }}>
          <div style={cardStyle}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: "#0f3622" }}>Choose or Create Template</h2>
              <button
                onClick={() => setTemplateModal({ open: true, editing: null })}
                style={{ background: "#1a5c38", color: "#fff", border: "none", borderRadius: 8, padding: "6px 12px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
              >
                + New Template
              </button>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {templates.map((t) => {
                const selected = t.id === selectedTemplate?.id;
                return (
                  <div
                    key={t.id}
                    onClick={() => selectTemplateForBatch(t.id)}
                    style={{
                      padding: 14,
                      borderRadius: 10,
                      border: selected ? "2px solid #1a5c38" : "1px solid #dceae2",
                      background: selected ? "#f0fdf4" : "#fafcfb",
                      cursor: "pointer",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                      <div>
                        <div style={{ fontWeight: 800, fontSize: 14, color: "#0f3622" }}>
                          {t.name}
                          {t.category && (
                            <span style={{ marginLeft: 8, background: "#e8f5ee", color: "#1a5c38", borderRadius: 6, padding: "2px 8px", fontSize: 10, fontWeight: 700 }}>
                              {t.category}
                            </span>
                          )}
                        </div>
                        {t.description && <div style={{ fontSize: 12, color: "#4a7a5c", marginTop: 3 }}>{t.description}</div>}
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                          <span style={{ fontSize: 11, background: "#fef3c7", color: "#92400e", borderRadius: 6, padding: "2px 7px", fontWeight: 600 }}>
                            {t.template_type === "branded_marketing"
                              ? "Branded Marketing HTML"
                              : t.template_type === "simple_text"
                                ? "Simple Text HTML"
                                : "Professional Doc HTML"}
                          </span>
                          <span style={{ fontSize: 11, background: t.use_llm ? "#dbeafe" : "#f3f4f6", color: t.use_llm ? "#1e40af" : "#4b5563", borderRadius: 6, padding: "2px 7px", fontWeight: 600 }}>
                            {t.use_llm ? "AI Personalized" : "Direct Substitution"}
                          </span>
                          {t.variables.map((v) => (
                            <span key={v} style={{ fontSize: 11, fontFamily: "monospace", background: "#fff", border: "1px solid #cce0d4", borderRadius: 5, padding: "1px 6px", color: "#1a5c38" }}>
                              {`{{${v}}}`}
                            </span>
                          ))}
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 6 }} onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={() => setTemplateModal({ open: true, editing: t })}
                          style={{ background: "#e8f5ee", color: "#1a5c38", border: "none", borderRadius: 6, padding: "5px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}
                        >
                          ✏ Edit HTML
                        </button>
                        <button
                          onClick={async () => {
                            const dup = await api<MailTemplate>(`/api/send-mail/templates/${t.id}/duplicate`, { method: "POST" });
                            const tplRes = await api<{ items: MailTemplate[] }>("/api/send-mail/templates");
                            setTemplates(tplRes.items);
                            if (activeBatch) await selectTemplateForBatch(dup.id);
                            flash(`Duplicated "${t.name}"`);
                          }}
                          style={{ background: "#eff6ff", color: "#1e40af", border: "none", borderRadius: 6, padding: "5px 8px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}
                        >
                          Duplicate
                        </button>
                        <button
                          onClick={async () => {
                            if (!confirm(`Delete template "${t.name}"?`)) return;
                            await api(`/api/send-mail/templates/${t.id}`, { method: "DELETE" });
                            const tplRes = await api<{ items: MailTemplate[] }>("/api/send-mail/templates");
                            setTemplates(tplRes.items);
                            if (activeBatch && activeBatch.template_id === t.id && tplRes.items[0]) {
                              await selectTemplateForBatch(tplRes.items[0].id);
                            }
                          }}
                          style={{ background: "#fee2e2", color: "#dc2626", border: "none", borderRadius: 6, padding: "5px 8px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}
                        >
                          🗑
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div style={{ marginTop: 16, padding: 12, background: "#f8faf9", borderRadius: 10, border: "1px solid #e2ede8", fontSize: 12, color: "#4a7a5c" }}>
              <strong style={{ color: "#0f3622" }}>Banner Image Specs:</strong> Use <strong>1200 × 400 px</strong> (3:1 wide) or <strong>1200 × 500 px</strong> (2.4:1 hero), or <strong>300 × 80 px</strong> for a compact logo. Best formats: <strong>PNG</strong> or <strong>JPG</strong> (under 500 KB, max 5 MB). Avoid SVG (blocked by Gmail/Outlook).
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 16 }}>
              <button
                onClick={() => setStep(2)}
                style={{ background: "linear-gradient(135deg,#0f3622,#1a5c38)", color: "#fff", border: "none", borderRadius: 8, padding: "10px 22px", fontSize: 13, fontWeight: 700, cursor: "pointer" }}
              >
                Next: Add Recipients →
              </button>
            </div>
          </div>

          {/* Live Email Preview */}
          <div style={cardStyle}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, gap: 8, flexWrap: "wrap" }}>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: "#0f3622" }}>Visual Email Preview (Sample)</h2>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <button
                  type="button"
                  onClick={() => setStep1PreviewDevice("desktop")}
                  style={{ background: step1PreviewDevice === "desktop" ? "#0f3622" : "#f0f7f3", color: step1PreviewDevice === "desktop" ? "#fff" : "#3d6b4f", border: "1px solid #cce0d4", borderRadius: 6, padding: "4px 8px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}
                >
                  Desktop
                </button>
                <button
                  type="button"
                  onClick={() => setStep1PreviewDevice("mobile")}
                  style={{ background: step1PreviewDevice === "mobile" ? "#0f3622" : "#f0f7f3", color: step1PreviewDevice === "mobile" ? "#fff" : "#3d6b4f", border: "1px solid #cce0d4", borderRadius: 6, padding: "4px 8px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}
                >
                  Mobile
                </button>
                {selectedTemplate && (
                  <button
                    onClick={() => setTemplateModal({ open: true, editing: selectedTemplate })}
                    style={{ background: "#e8f5ee", color: "#1a5c38", border: "1px solid #cce0d4", borderRadius: 6, padding: "4px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}
                  >
                    ✏ Customize Design
                  </button>
                )}
              </div>
            </div>
            {selectedTemplate && (
              <div style={{ fontSize: 12, color: "#4a7a5c", marginBottom: 10 }}>
                <strong>Subject:</strong> {selectedTemplate.subject_template}
              </div>
            )}
            {templatePreviewHtml ? (
              <div style={{ display: "flex", justifyContent: "center", background: "#eef2ef", padding: 10, borderRadius: 10 }}>
                <iframe
                  title="Template HTML Preview"
                  srcDoc={templatePreviewHtml}
                  sandbox=""
                  style={{
                    width: step1PreviewDevice === "mobile" ? 375 : "100%",
                    height: 540,
                    border: step1PreviewDevice === "mobile" ? "6px solid #1e293b" : "1px solid #dceae2",
                    borderRadius: step1PreviewDevice === "mobile" ? 20 : 10,
                    background: "#fff",
                  }}
                />
              </div>
            ) : (
              <div style={{ padding: 40, textAlign: "center", color: "#94b5a0" }}>Select a template to preview</div>
            )}
          </div>
        </div>
      )}

      {/* STEP 2: RECIPIENTS */}
      {step === 2 && activeBatch && (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, alignItems: "start" }}>
            {/* Manual Add */}
            <form onSubmit={addManualRecipient} style={cardStyle}>
              <h2 style={{ margin: "0 0 12px", fontSize: 16, fontWeight: 800, color: "#0f3622" }}>Add Recipient Manually</h2>
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                  <div>
                    <label style={{ fontSize: 11, fontWeight: 700, color: "#3d6b4f", display: "block", marginBottom: 4 }}>Name</label>
                    <input style={inputStyle} value={manualName} onChange={(e) => setManualName(e.target.value)} placeholder="Aarav Sharma" />
                  </div>
                  <div>
                    <label style={{ fontSize: 11, fontWeight: 700, color: "#3d6b4f", display: "block", marginBottom: 4 }}>Email *</label>
                    <input style={inputStyle} type="email" required value={manualEmail} onChange={(e) => setManualEmail(e.target.value)} placeholder="aarav@example.com" />
                  </div>
                </div>

                {templateCustomVars.length > 0 && (
                  <div style={{ background: "#f8faf9", border: "1px solid #e2ede8", borderRadius: 10, padding: 12 }}>
                    <div style={{ fontSize: 11, fontWeight: 800, color: "#0f3622", marginBottom: 8 }}>
                      Template Variables ({selectedTemplate?.name})
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                      {templateCustomVars.map((varKey) => (
                        <div key={varKey}>
                          <label style={{ fontSize: 11, fontWeight: 700, color: "#3d6b4f", display: "block", marginBottom: 3 }}>
                            {varKey}
                          </label>
                          <input
                            style={inputStyle}
                            value={manualVars[varKey] ?? ""}
                            onChange={(e) => setManualVars((prev) => ({ ...prev, [varKey]: e.target.value }))}
                            placeholder={`Enter ${varKey}`}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {extraCustomPairs.map((pair, idx) => (
                  <div key={idx} style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: 8 }}>
                    <input
                      style={inputStyle}
                      value={pair.key}
                      onChange={(e) => {
                        const copy = [...extraCustomPairs];
                        copy[idx].key = e.target.value;
                        setExtraCustomPairs(copy);
                      }}
                      placeholder="Field name (e.g. cohort)"
                    />
                    <input
                      style={inputStyle}
                      value={pair.value}
                      onChange={(e) => {
                        const copy = [...extraCustomPairs];
                        copy[idx].value = e.target.value;
                        setExtraCustomPairs(copy);
                      }}
                      placeholder="Value"
                    />
                    <button
                      type="button"
                      onClick={() => setExtraCustomPairs(extraCustomPairs.filter((_, i) => i !== idx))}
                      style={{ background: "#fee2e2", color: "#dc2626", border: "none", borderRadius: 8, padding: "0 10px", cursor: "pointer" }}
                    >
                      ✕
                    </button>
                  </div>
                ))}

                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 4 }}>
                  <button
                    type="button"
                    onClick={() => setExtraCustomPairs([...extraCustomPairs, { key: "", value: "" }])}
                    style={{ background: "#f0f7f3", color: "#1a5c38", border: "1px solid #cce0d4", borderRadius: 8, padding: "7px 12px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
                  >
                    + Custom Field
                  </button>
                  <button
                    type="submit"
                    disabled={!!busy}
                    style={{ background: "linear-gradient(135deg,#0f3622,#1a5c38)", color: "#fff", border: "none", borderRadius: 8, padding: "8px 20px", fontSize: 13, fontWeight: 700, cursor: "pointer" }}
                  >
                    + Add Recipient
                  </button>
                </div>
              </div>
            </form>

            {/* Bulk Import CSV / Excel + Attachments */}
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <div style={cardStyle}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                  <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: "#0f3622" }}>Bulk Upload (CSV / Excel)</h2>
                  <button
                    type="button"
                    onClick={() => apiDownload(`/api/send-mail/batches/${activeBatch.id}/sample-csv`, "send_mail_sample.csv")}
                    style={{ background: "#f0f7f3", color: "#1a5c38", border: "1px solid #cce0d4", borderRadius: 8, padding: "5px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}
                  >
                    ⬇ Download Sample CSV
                  </button>
                </div>
                <p style={{ margin: "0 0 12px", fontSize: 12, color: "#4a7a5c" }}>
                  Upload a <strong>.csv</strong> or <strong>.xlsx</strong> file. Include <code>email</code>, <code>name</code>, and any extra columns matching your template placeholders (e.g. <code>username</code>, <code>password</code>, <code>cohort</code>).
                </p>

                <input
                  ref={importFileRef}
                  type="file"
                  accept=".csv,.xlsx,.xlsm"
                  style={{ display: "none" }}
                  onChange={(e) => importFile(e.target.files?.[0] ?? null)}
                />

                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    onClick={() => importFileRef.current?.click()}
                    disabled={!!busy}
                    style={{ background: "#1a5c38", color: "#fff", border: "none", borderRadius: 8, padding: "9px 18px", fontSize: 13, fontWeight: 700, cursor: "pointer" }}
                  >
                    📄 Upload CSV / Excel (.xlsx)
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowPasteCsv((v) => !v)}
                    style={{ background: "#f0f7f3", color: "#1a5c38", border: "1px solid #cce0d4", borderRadius: 8, padding: "9px 14px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
                  >
                    {showPasteCsv ? "Hide Paste CSV" : "Paste CSV Text"}
                  </button>
                </div>

                {showPasteCsv && (
                  <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 8 }}>
                    <textarea
                      style={{ ...inputStyle, minHeight: 110, fontFamily: "monospace", fontSize: 12 }}
                      value={csvText}
                      onChange={(e) => setCsvText(e.target.value)}
                      placeholder={"name,email,username,password\nAarav Sharma,aarav@example.com,aarav01,Pass#123"}
                    />
                    <button
                      type="button"
                      onClick={importCsvText}
                      style={{ alignSelf: "flex-end", background: "#1a5c38", color: "#fff", border: "none", borderRadius: 8, padding: "7px 16px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
                    >
                      Import Pasted CSV
                    </button>
                  </div>
                )}
              </div>

              {/* Optional Batch Attachments */}
              <div style={cardStyle}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <h3 style={{ margin: 0, fontSize: 14, fontWeight: 800, color: "#0f3622" }}>Optional Attachments</h3>
                  <input
                    ref={batchAttRef}
                    type="file"
                    multiple
                    style={{ display: "none" }}
                    onChange={(e) => uploadBatchAttachments(e.target.files)}
                  />
                  <button
                    type="button"
                    onClick={() => batchAttRef.current?.click()}
                    style={{ background: "#f0f7f3", color: "#1a5c38", border: "1px solid #cce0d4", borderRadius: 8, padding: "5px 12px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
                  >
                    + Attach File
                  </button>
                </div>
                {activeBatch.attachments.length === 0 ? (
                  <p style={{ margin: 0, fontSize: 12, color: "#94b5a0" }}>No file attachments (banner image is attached automatically inside the email).</p>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {activeBatch.attachments.map((att) => (
                      <div key={att.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, padding: "6px 10px", background: "#f8faf9", borderRadius: 8 }}>
                        <span>📎 {att.original_filename} ({formatBytes(att.size)})</span>
                        <button
                          onClick={async () => {
                            await api(`/api/send-mail/batches/${activeBatch.id}/attachments/${att.id}`, { method: "DELETE" });
                            await loadBatchDetail(activeBatch.id);
                          }}
                          style={{ background: "none", border: "none", color: "#dc2626", cursor: "pointer", fontWeight: 700 }}
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Recipients Table */}
          <div style={{ ...cardStyle, padding: 0, overflow: "hidden" }}>
            <div style={{ padding: "14px 18px", display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid #dceae2" }}>
              <strong style={{ color: "#0f3622", fontSize: 14 }}>
                Recipients in Batch ({activeBatch.recipients.length})
              </strong>
              <button
                onClick={() => setStep(3)}
                disabled={activeBatch.recipients.length === 0}
                style={{
                  background: activeBatch.recipients.length === 0 ? "#cbd5e1" : "linear-gradient(135deg,#0f3622,#1a5c38)",
                  color: "#fff", border: "none", borderRadius: 8, padding: "8px 18px", fontSize: 12, fontWeight: 700,
                  cursor: activeBatch.recipients.length === 0 ? "not-allowed" : "pointer",
                }}
              >
                Next: Sender &amp; Generate AI Drafts →
              </button>
            </div>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ background: "#f0f7f3" }}>
                  {["#", "Name", "Email", "Personalization Fields", "Status", "Action"].map((h) => (
                    <th key={h} style={{ padding: "9px 14px", textAlign: "left", fontSize: 11, fontWeight: 700, color: "#3d6b4f", textTransform: "uppercase" }}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {activeBatch.recipients.map((r, idx) => (
                  <tr key={r.id} style={{ borderTop: "1px solid #f0f7f3" }}>
                    <td style={{ padding: "9px 14px", color: "#6b9e7e" }}>{idx + 1}</td>
                    <td style={{ padding: "9px 14px", fontWeight: 600, color: "#0f3622" }}>{r.recipient_name ?? "—"}</td>
                    <td style={{ padding: "9px 14px", fontFamily: "monospace", fontSize: 12 }}>{r.recipient_email}</td>
                    <td style={{ padding: "9px 14px" }}>
                      <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                        {Object.entries(r.variables ?? {})
                          .filter(([k]) => k !== "name" && k !== "email")
                          .map(([k, v]) => (
                            <span key={k} style={{ fontSize: 11, background: "#f0f7f3", border: "1px solid #cce0d4", borderRadius: 6, padding: "1px 6px", color: "#1a5c38" }}>
                              <strong>{k}:</strong> {v}
                            </span>
                          ))}
                      </div>
                    </td>
                    <td style={{ padding: "9px 14px" }}><StatusBadge status={r.status} /></td>
                    <td style={{ padding: "9px 14px" }}>
                      {r.status !== "SENT" && (
                        <button
                          onClick={async () => {
                            await api(`/api/send-mail/batches/${activeBatch.id}/recipients/${r.id}`, { method: "DELETE" });
                            await refreshBatchesAndCurrent(activeBatch.id);
                          }}
                          style={{ background: "#fee2e2", color: "#dc2626", border: "none", borderRadius: 6, padding: "4px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}
                        >
                          Remove
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {activeBatch.recipients.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ padding: 32, textAlign: "center", color: "#94b5a0" }}>
                      No recipients added yet — add manually or upload a CSV / Excel file above.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* STEP 3: SENDER & GENERATE AI DRAFTS */}
      {step === 3 && activeBatch && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 18 }}>
          <div style={cardStyle}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: "#0f3622" }}>1. Choose Sender Address</h2>
              <Link href="/senders" style={{ fontSize: 12, color: "#1a5c38", fontWeight: 700 }}>Manage Senders →</Link>
            </div>
            <select
              style={inputStyle}
              value={activeBatch.sender_profile_id ?? "default"}
              onChange={(e) => selectSenderForBatch(e.target.value)}
            >
              <option value="default">
                Default (.env): {defaultSender?.display_name ?? "AIValytics"} &lt;{defaultSender?.email_address ?? "not set"}&gt;
              </option>
              {senders.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}: {s.display_name} &lt;{s.email_address}&gt;
                </option>
              ))}
            </select>
            <div style={{ marginTop: 12, padding: 12, background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 10, fontSize: 12, color: "#92400e" }}>
              <strong>Zoho / ZeptoMail Note:</strong> Using <code>hi@aivalytics.com</code> works for sending as long as <code>aivalytics.com</code> is verified in ZeptoMail. To <strong>receive replies</strong> sent back to <code>hi@aivalytics.com</code>, make sure <code>hi@aivalytics.com</code> is also added as an email alias or mailbox in Zoho Mail.
            </div>
          </div>

          <div style={cardStyle}>
            <h2 style={{ margin: "0 0 12px", fontSize: 16, fontWeight: 800, color: "#0f3622" }}>2. Generate Personalized Drafts</h2>
            <p style={{ margin: "0 0 10px", fontSize: 12, color: "#4a7a5c" }}>
              Template: <strong>{selectedTemplate?.name ?? "None"}</strong> · Mode:{" "}
              <strong>{selectedTemplate?.use_llm ? "AI (LLM) Personalization" : "Exact Variable Substitution"}</strong> · Recipients:{" "}
              <strong>{activeBatch.total_recipients}</strong>
            </p>
            <label style={{ fontSize: 11, fontWeight: 700, color: "#3d6b4f", display: "block", marginBottom: 4 }}>
              Extra Batch Instructions for AI (optional)
            </label>
            <textarea
              style={{ ...inputStyle, minHeight: 84, resize: "vertical" }}
              value={extraInstructions}
              onChange={(e) => setExtraInstructions(e.target.value)}
              placeholder="e.g. Mention that Cohort 4 kicks off on Monday at 7 PM IST. Keep login credentials unchanged."
            />
            <div style={{ display: "flex", gap: 10, marginTop: 14, flexWrap: "wrap" }}>
              <button
                onClick={() => generateDrafts(false)}
                disabled={!!busy || activeBatch.total_recipients === 0}
                style={{
                  background: "linear-gradient(135deg,#0f3622,#1a5c38)", color: "#fff", border: "none",
                  borderRadius: 8, padding: "10px 20px", fontSize: 13, fontWeight: 700, cursor: "pointer",
                }}
              >
                ✨ Generate Pending Drafts
              </button>
              {activeBatch.drafted_count > 0 && (
                <button
                  onClick={() => generateDrafts(true)}
                  disabled={!!busy}
                  style={{
                    background: "#f0f7f3", color: "#1a5c38", border: "1px solid #cce0d4",
                    borderRadius: 8, padding: "10px 16px", fontSize: 12, fontWeight: 700, cursor: "pointer",
                  }}
                >
                  ↻ Regenerate All Non-Sent
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* STEP 4: REVIEW & APPROVE */}
      {step === 4 && activeBatch && (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ ...cardStyle, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {["ALL", "DRAFT", "APPROVED", "REJECTED", "PENDING", "SENT", "FAILED"].map((st) => (
                <button
                  key={st}
                  onClick={() => setReviewFilter(st)}
                  style={{
                    background: reviewFilter === st ? "#0f3622" : "#f0f7f3",
                    color: reviewFilter === st ? "#fff" : "#3d6b4f",
                    border: "none", borderRadius: 6, padding: "6px 12px", fontSize: 11, fontWeight: 700, cursor: "pointer",
                  }}
                >
                  {st}
                </button>
              ))}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                onClick={approveAll}
                disabled={!!busy}
                style={{ background: "#10b981", color: "#fff", border: "none", borderRadius: 8, padding: "8px 16px", fontSize: 12, fontWeight: 800, cursor: "pointer" }}
              >
                ✓ Approve All Valid
              </button>
              <button
                onClick={() => setStep(5)}
                style={{ background: "linear-gradient(135deg,#0f3622,#1a5c38)", color: "#fff", border: "none", borderRadius: 8, padding: "8px 18px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
              >
                Next: Send Approved ({activeBatch.approved_count}) →
              </button>
            </div>
          </div>

          {filteredDrafts.length === 0 && (
            <div style={{ ...cardStyle, textAlign: "center", color: "#94b5a0", padding: 36 }}>
              No drafts match this filter.
            </div>
          )}

          {filteredDrafts.map((item) => (
            <RecipientDraftCard
              key={item.id}
              batchId={activeBatch.id}
              item={item}
              bannerDataUrl={bannerDataUrl}
              onChanged={() => refreshBatchesAndCurrent(activeBatch.id)}
              onError={(msg) => setError(msg)}
              onNotice={(msg) => flash(msg)}
            />
          ))}
        </div>
      )}

      {/* STEP 5: SEND & RESULTS */}
      {step === 5 && activeBatch && (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div style={cardStyle}>
            <h2 style={{ margin: "0 0 12px", fontSize: 17, fontWeight: 800, color: "#0f3622" }}>Ready to Send Approved Emails</h2>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 12, marginBottom: 16 }}>
              <div style={{ background: "#f8faf9", borderRadius: 10, padding: 12, border: "1px solid #e2ede8" }}>
                <div style={{ fontSize: 11, color: "#6b9e7e", fontWeight: 700 }}>SENDER</div>
                <div style={{ fontSize: 13, fontWeight: 700, color: "#0f3622", marginTop: 4 }}>{activeBatch.from_name}</div>
                <div style={{ fontSize: 12, color: "#4a7a5c", fontFamily: "monospace" }}>{activeBatch.from_email}</div>
              </div>
              <div style={{ background: "#f0fdf4", borderRadius: 10, padding: 12, border: "1px solid #bbf7d0" }}>
                <div style={{ fontSize: 11, color: "#15803d", fontWeight: 700 }}>APPROVED TO SEND</div>
                <div style={{ fontSize: 24, fontWeight: 800, color: "#0f3622", marginTop: 2 }}>{activeBatch.approved_count}</div>
              </div>
              <div style={{ background: "#eff6ff", borderRadius: 10, padding: 12, border: "1px solid #bfdbfe" }}>
                <div style={{ fontSize: 11, color: "#1e40af", fontWeight: 700 }}>SENT</div>
                <div style={{ fontSize: 24, fontWeight: 800, color: "#1e3a8a", marginTop: 2 }}>{activeBatch.sent_count}</div>
              </div>
              <div style={{ background: "#fff5f5", borderRadius: 10, padding: 12, border: "1px solid #fecaca" }}>
                <div style={{ fontSize: 11, color: "#dc2626", fontWeight: 700 }}>FAILED</div>
                <div style={{ fontSize: 24, fontWeight: 800, color: "#991b1b", marginTop: 2 }}>{activeBatch.failed_count}</div>
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "#4a7a5c" }}>
                <input type="checkbox" checked={respectQuota} onChange={(e) => setRespectQuota(e.target.checked)} />
                Respect outreach warm-up quota (remaining: {activeBatch.quota.remaining} / daily cap {activeBatch.quota.daily_cap})
              </label>
              <button
                onClick={sendApproved}
                disabled={!!busy || activeBatch.approved_count === 0}
                style={{
                  background: activeBatch.approved_count === 0 ? "#cbd5e1" : "linear-gradient(135deg,#0f3622,#1a5c38)",
                  color: "#fff", border: "none", borderRadius: 10, padding: "11px 26px", fontSize: 14, fontWeight: 800,
                  cursor: activeBatch.approved_count === 0 ? "not-allowed" : "pointer",
                }}
              >
                🚀 Send {activeBatch.approved_count} Approved Email(s)
              </button>
            </div>
          </div>

          {/* Delivery Log Table */}
          <div style={{ ...cardStyle, padding: 0, overflow: "hidden" }}>
            <div style={{ padding: "12px 18px", borderBottom: "1px solid #dceae2", fontWeight: 800, fontSize: 14, color: "#0f3622" }}>
              Delivery Status
            </div>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ background: "#f0f7f3" }}>
                  {["Recipient", "Email", "Subject", "Status", "Details"].map((h) => (
                    <th key={h} style={{ padding: "9px 14px", textAlign: "left", fontSize: 11, fontWeight: 700, color: "#3d6b4f", textTransform: "uppercase" }}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {activeBatch.recipients.map((r) => (
                  <tr key={r.id} style={{ borderTop: "1px solid #f0f7f3" }}>
                    <td style={{ padding: "9px 14px", fontWeight: 600 }}>{r.recipient_name ?? "—"}</td>
                    <td style={{ padding: "9px 14px", fontFamily: "monospace", fontSize: 12 }}>{r.recipient_email}</td>
                    <td style={{ padding: "9px 14px" }}>{r.subject ?? "—"}</td>
                    <td style={{ padding: "9px 14px" }}><StatusBadge status={r.status} /></td>
                    <td style={{ padding: "9px 14px", fontSize: 12, color: r.error ? "#dc2626" : "#6b9e7e" }}>
                      {r.error ?? (r.sent_at ? `Sent ${new Date(r.sent_at).toLocaleString()}` : "—")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function RecipientDraftCard({
  batchId,
  item,
  bannerDataUrl,
  onChanged,
  onError,
  onNotice,
}: {
  batchId: number;
  item: RecipientDraft;
  bannerDataUrl: string | null;
  onChanged: () => Promise<void>;
  onError: (msg: string) => void;
  onNotice: (msg: string) => void;
}) {
  const [viewMode, setViewMode] = useState<"html" | "edit">("html");
  const [subject, setSubject] = useState(item.subject ?? "");
  const [bodyText, setBodyText] = useState(item.body_text ?? "");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setSubject(item.subject ?? "");
    setBodyText(item.body_text ?? "");
  }, [item]);

  const previewHtml = useMemo(() => {
    if (!item.body_html) return null;
    let htmlOut = resolveHtmlAssetsForPreview(item.body_html);
    if (bannerDataUrl) htmlOut = htmlOut.replaceAll("__TEMPLATE_BANNER__", bannerDataUrl);
    return htmlOut;
  }, [item.body_html, bannerDataUrl]);

  const valid = item.validation_report?.ok ?? false;

  async function save() {
    setBusy(true);
    try {
      await api(`/api/send-mail/batches/${batchId}/recipients/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ subject, body_text: bodyText }),
      });
      await onChanged();
      setViewMode("html");
      onNotice(`Saved draft for ${item.recipient_email}`);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function act(action: "approve" | "reject") {
    setBusy(true);
    try {
      await api(`/api/send-mail/batches/${batchId}/drafts/${item.id}/${action}`, { method: "POST" });
      await onChanged();
      onNotice(`${item.recipient_email} ${action}d`);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function regenerate() {
    setBusy(true);
    try {
      await api(`/api/send-mail/batches/${batchId}/generate-drafts`, {
        method: "POST",
        body: JSON.stringify({ draft_id: item.id, regenerate: true }),
      });
      await onChanged();
      onNotice(`Regenerated draft for ${item.recipient_email}`);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={cardStyle}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <strong style={{ fontSize: 15, color: "#0f3622" }}>{item.recipient_name || item.recipient_email}</strong>
            <span style={{ fontSize: 12, fontFamily: "monospace", color: "#4a7a5c" }}>&lt;{item.recipient_email}&gt;</span>
            <StatusBadge status={item.status} />
            {item.validation_report && (
              <span style={{ fontSize: 11, fontWeight: 700, color: valid ? "#15803d" : "#dc2626" }}>
                {valid ? "✓ Checks passed" : `⚠ ${item.validation_report.errors.join("; ")}`}
              </span>
            )}
          </div>
          <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 6 }}>
            {Object.entries(item.variables ?? {})
              .filter(([k]) => k !== "name" && k !== "email")
              .map(([k, v]) => (
                <span key={k} style={{ fontSize: 11, background: "#f0f7f3", border: "1px solid #cce0d4", borderRadius: 5, padding: "1px 6px", color: "#1a5c38" }}>
                  <strong>{k}:</strong> {v}
                </span>
              ))}
          </div>
        </div>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {item.status !== "SENT" && (
            <>
              <button
                onClick={() => setViewMode(viewMode === "html" ? "edit" : "html")}
                style={{ background: "#f0f7f3", color: "#1a5c38", border: "1px solid #cce0d4", borderRadius: 6, padding: "5px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}
              >
                {viewMode === "html" ? "✏ Edit" : "👁 Preview"}
              </button>
              <button
                onClick={regenerate}
                disabled={busy}
                style={{ background: "#eff6ff", color: "#1e40af", border: "1px solid #bfdbfe", borderRadius: 6, padding: "5px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}
              >
                ↻ Regenerate
              </button>
              {(item.status === "DRAFT" || item.status === "REJECTED") && (
                <button
                  onClick={() => act("approve")}
                  disabled={busy || !valid}
                  style={{
                    background: valid ? "#10b981" : "#cbd5e1", color: "#fff", border: "none",
                    borderRadius: 6, padding: "5px 12px", fontSize: 11, fontWeight: 700,
                    cursor: valid ? "pointer" : "not-allowed",
                  }}
                >
                  ✓ Approve
                </button>
              )}
              {(item.status === "DRAFT" || item.status === "APPROVED") && (
                <button
                  onClick={() => act("reject")}
                  disabled={busy}
                  style={{ background: "#fee2e2", color: "#dc2626", border: "none", borderRadius: 6, padding: "5px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}
                >
                  ✕ Reject
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {item.subject && viewMode === "html" && (
        <div style={{ fontSize: 13, color: "#0f3622", marginBottom: 8 }}>
          <strong>Subject:</strong> {item.subject}
        </div>
      )}

      {viewMode === "edit" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <input style={inputStyle} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" />
          <textarea
            style={{ ...inputStyle, minHeight: 220, fontFamily: "inherit", lineHeight: 1.5 }}
            value={bodyText}
            onChange={(e) => setBodyText(e.target.value)}
          />
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <button onClick={() => setViewMode("html")} style={{ background: "#f0f7f3", color: "#3d6b4f", border: "1px solid #cce0d4", borderRadius: 8, padding: "6px 14px", fontSize: 12, cursor: "pointer" }}>
              Cancel
            </button>
            <button onClick={save} disabled={busy} style={{ background: "#1a5c38", color: "#fff", border: "none", borderRadius: 8, padding: "6px 16px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
              Save Changes
            </button>
          </div>
        </div>
      ) : previewHtml ? (
        <iframe
          title={`Preview ${item.id}`}
          srcDoc={previewHtml}
          sandbox=""
          style={{ width: "100%", height: 380, border: "1px solid #dceae2", borderRadius: 10, background: "#f3f6f4" }}
        />
      ) : (
        <div style={{ padding: 20, background: "#f8faf9", borderRadius: 8, fontSize: 12, color: "#94b5a0" }}>
          Not drafted yet — run Step 3 to generate personalized draft.
        </div>
      )}
    </div>
  );
}
