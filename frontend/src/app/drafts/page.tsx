"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, apiUpload } from "@/lib/api";
import { resolveHtmlAssetsForPreview } from "@/lib/emailCompiler";

type AttachmentInfo = {
  id: number;
  filename: string;
  original_filename: string;
  mime_type: string;
  size: number;
  uploaded_at: string;
};

type Draft = {
  id: number; contact: string; college: string; email: string | null;
  touch: number; chosen_subject: string | null; subject_options: string[] | null;
  body_text: string | null; body_html?: string | null; lint: { ok: boolean; errors: string[]; warnings: string[] } | null;
  attachments?: AttachmentInfo[];
};

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function DraftsPage() {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>("draft");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<{ items: Draft[] }>(`/api/drafts?status=${statusFilter}&limit=100`)
      .then((d) => { setDrafts(d.items); setError(null); })
      .catch((e) => setError(String(e)));
  }, [statusFilter]);

  useEffect(() => {
    load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [load]);

  async function act(id: number, action: "approve" | "reject") {
    setError(null);
    try {
      await api(`/api/drafts/${id}/${action}`, { method: "POST" });
      setNotice(`Draft #${id} ${action}d successfully`);
      setTimeout(() => setNotice(null), 3000);
      load();
    } catch (e) { setError(String(e)); }
  }

  async function approveAll() {
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ approved: number }>("/api/drafts/approve-all", { method: "POST" });
      setNotice(`Approved ${res.approved} pending draft(s)`);
      setTimeout(() => setNotice(null), 3000);
      load();
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  }

  async function saveEdit(draft: Draft, body: string, subject: string) {
    setError(null);
    try {
      await api(`/api/drafts/${draft.id}`, {
        method: "PATCH",
        body: JSON.stringify({ body_text: body, chosen_subject: subject }),
      });
      setNotice(`Draft #${draft.id} saved`);
      setTimeout(() => setNotice(null), 3000);
      load();
    } catch (e) { setError(String(e)); }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* Header */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 800, color: "#0f3622", margin: 0 }}>
            Approval Queue
            <span style={{ fontSize: 14, fontWeight: 400, color: "#6b9e7e", marginLeft: 8 }}>
              {drafts.length} {statusFilter}
            </span>
          </h1>
          <p style={{ color: "#6b9e7e", fontSize: 13, marginTop: 2 }}>Review, edit, and approve email drafts before sending</p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {statusFilter === "draft" && drafts.length > 0 && (
            <button
              onClick={approveAll}
              disabled={busy}
              style={{
                background: "#10b981", color: "#fff", border: "none",
                borderRadius: 8, padding: "7px 16px", fontSize: 12, fontWeight: 800,
                cursor: busy ? "not-allowed" : "pointer", boxShadow: "0 2px 8px rgba(16,185,129,0.25)"
              }}
            >
              {busy ? "⟳ Approving…" : "✓ Approve All Passing"}
            </button>
          )}
          <button
            onClick={load}
            title="Refresh queue"
            style={{
              background: "#f0f7f3", color: "#1a5c38", border: "1px solid #cce0d4",
              borderRadius: 8, padding: "6px 12px", fontSize: 12, fontWeight: 700,
              cursor: "pointer",
            }}
          >
            ↻ Refresh
          </button>
        </div>
      </div>

      {/* Filter Tabs */}
      <div style={{ display: "flex", gap: 8, borderBottom: "1px solid #dceae2", paddingBottom: 10 }}>
        {[
          { key: "draft", label: "Pending Review" },
          { key: "approved", label: "Approved" },
          { key: "rejected", label: "Rejected" },
          { key: "sent", label: "Sent" },
        ].map((tab) => (
          <button
            key={tab.key}
            onClick={() => setStatusFilter(tab.key)}
            style={{
              background: statusFilter === tab.key ? "#0f3622" : "#f0f7f3",
              color: statusFilter === tab.key ? "#fff" : "#3d6b4f",
              border: "none", borderRadius: 6, padding: "6px 14px",
              fontSize: 12, fontWeight: 700, cursor: "pointer"
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {error && (
        <div style={{ background: "#fff5f5", border: "1px solid #fecaca", borderRadius: 10, padding: "12px 16px", fontSize: 13, color: "#dc2626" }}>
          ⚠ {error}
        </div>
      )}
      {notice && (
        <div style={{ background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 10, padding: "12px 16px", fontSize: 13, color: "#15803d" }}>
          ✓ {notice}
        </div>
      )}

      {drafts.length === 0 && (
        <div style={{ background: "#fff", borderRadius: 14, border: "1px solid #dceae2", padding: "48px 24px", textAlign: "center", boxShadow: "0 2px 8px rgba(15,54,34,0.05)" }}>
          <div style={{ fontSize: 48, marginBottom: 12 }}>📭</div>
          <p style={{ color: "#4a7a5c", fontWeight: 600, fontSize: 16 }}>Queue is empty</p>
          <p style={{ color: "#94b5a0", fontSize: 13, marginTop: 4 }}>
            Run <code style={{ background: "#f0f7f3", padding: "2px 6px", borderRadius: 4 }}>draft-emails</code> to generate new drafts
          </p>
        </div>
      )}

      {drafts.map((d) => (
        <DraftCard key={d.id} draft={d} onAct={act} onSave={saveEdit} onAttachmentsChange={load} />
      ))}
    </div>
  );
}

function DraftCard({ draft, onAct, onSave, onAttachmentsChange }: {
  draft: Draft;
  onAct: (id: number, action: "approve" | "reject") => void;
  onSave: (draft: Draft, body: string, subject: string) => void;
  onAttachmentsChange: () => void;
}) {
  const [body, setBody] = useState(draft.body_text ?? "");
  const [subject, setSubject] = useState(draft.chosen_subject ?? "");
  const [editing, setEditing] = useState(false);
  const [previewMode, setPreviewMode] = useState<"html" | "text">(draft.body_html ? "html" : "text");
  const [attachments, setAttachments] = useState<AttachmentInfo[]>(draft.attachments ?? []);
  const [attBusy, setAttBusy] = useState(false);
  const [attError, setAttError] = useState<string | null>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLInputElement>(null);
  const replaceTargetRef = useRef<number | null>(null);
  const lintOk = draft.lint?.ok ?? false;

  useEffect(() => {
    setBody(draft.body_text ?? "");
    setSubject(draft.chosen_subject ?? "");
    setEditing(false);
    setAttachments(draft.attachments ?? []);
    setAttError(null);
  }, [draft]);

  async function uploadFiles(fileList: FileList | null) {
    if (!fileList?.length) return;
    setAttBusy(true);
    setAttError(null);
    try {
      const form = new FormData();
      Array.from(fileList).forEach((f) => form.append("files", f));
      const res = await apiUpload<{ items: AttachmentInfo[] }>(
        `/api/drafts/${draft.id}/attachments`,
        form,
      );
      setAttachments((prev) => [...prev, ...res.items]);
      onAttachmentsChange();
    } catch (e) {
      setAttError(e instanceof Error ? e.message : String(e));
    } finally {
      setAttBusy(false);
      if (uploadRef.current) uploadRef.current.value = "";
    }
  }

  async function removeAttachment(id: number) {
    setAttBusy(true);
    setAttError(null);
    try {
      await api(`/api/drafts/${draft.id}/attachments/${id}`, { method: "DELETE" });
      setAttachments((prev) => prev.filter((a) => a.id !== id));
      onAttachmentsChange();
    } catch (e) {
      setAttError(e instanceof Error ? e.message : String(e));
    } finally {
      setAttBusy(false);
    }
  }

  function startReplace(id: number) {
    replaceTargetRef.current = id;
    replaceRef.current?.click();
  }

  async function handleReplace(fileList: FileList | null) {
    const id = replaceTargetRef.current;
    const file = fileList?.[0];
    replaceTargetRef.current = null;
    if (!id || !file) return;
    setAttBusy(true);
    setAttError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const updated = await apiUpload<AttachmentInfo>(
        `/api/drafts/${draft.id}/attachments/${id}`,
        form,
        "PUT",
      );
      setAttachments((prev) => prev.map((a) => (a.id === id ? updated : a)));
      onAttachmentsChange();
    } catch (e) {
      setAttError(e instanceof Error ? e.message : String(e));
    } finally {
      setAttBusy(false);
      if (replaceRef.current) replaceRef.current.value = "";
    }
  }

  const attachmentSection = (
    <div style={{ borderTop: "1px solid #e8f0ec", paddingTop: 14, marginTop: 14 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
        <p style={{ fontSize: 11, fontWeight: 700, color: "#3d6b4f", textTransform: "uppercase", letterSpacing: "0.06em", margin: 0 }}>
          Attachments ({attachments.length})
        </p>
        <button
          type="button"
          disabled={attBusy}
          onClick={() => uploadRef.current?.click()}
          style={{
            background: "#e8f5ee", color: "#1a5c38", border: "1px solid #cce0d4",
            borderRadius: 6, padding: "5px 12px", fontSize: 11, fontWeight: 700,
            cursor: attBusy ? "not-allowed" : "pointer",
          }}
        >
          + Add files
        </button>
      </div>
      <input
        ref={uploadRef}
        type="file"
        multiple
        accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.txt,.zip,.rar,.png,.jpeg,.jpg,.webp"
        style={{ display: "none" }}
        onChange={(e) => uploadFiles(e.target.files)}
      />
      <input
        ref={replaceRef}
        type="file"
        accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.txt,.zip,.rar,.png,.jpeg,.jpg,.webp"
        style={{ display: "none" }}
        onChange={(e) => handleReplace(e.target.files)}
      />
      {attError && (
        <p style={{ fontSize: 12, color: "#dc2626", margin: "0 0 10px" }}>⚠ {attError}</p>
      )}
      {attachments.length === 0 ? (
        <p style={{ fontSize: 12, color: "#94b5a0", margin: 0 }}>
          No attachments — PDF, DOC, images, and more supported.
        </p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {attachments.map((att) => (
            <div
              key={att.id}
              style={{
                display: "flex", alignItems: "center", justifyContent: "space-between",
                background: "#f8faf9", border: "1px solid #e8f0ec", borderRadius: 8,
                padding: "8px 12px", gap: 10,
              }}
            >
              <div style={{ minWidth: 0 }}>
                <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: "#0f3622", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  📎 {att.original_filename}
                </p>
                <p style={{ margin: "2px 0 0", fontSize: 11, color: "#6b9e7e" }}>
                  {formatFileSize(att.size)} · {att.mime_type}
                </p>
              </div>
              <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                <button
                  type="button"
                  disabled={attBusy}
                  onClick={() => startReplace(att.id)}
                  style={{
                    background: "#fff", color: "#1a5c38", border: "1px solid #cce0d4",
                    borderRadius: 6, padding: "4px 10px", fontSize: 11, fontWeight: 600,
                    cursor: attBusy ? "not-allowed" : "pointer",
                  }}
                >
                  Replace
                </button>
                <button
                  type="button"
                  disabled={attBusy}
                  onClick={() => removeAttachment(att.id)}
                  style={{
                    background: "#fff5f5", color: "#dc2626", border: "1px solid #fecaca",
                    borderRadius: 6, padding: "4px 10px", fontSize: 11, fontWeight: 600,
                    cursor: attBusy ? "not-allowed" : "pointer",
                  }}
                >
                  Remove
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div style={{
      background: "#fff", borderRadius: 14,
      border: `1px solid ${lintOk ? "#dceae2" : "#fecaca"}`,
      boxShadow: "0 2px 8px rgba(15,54,34,0.05)",
      overflow: "hidden"
    }}>
      {/* Card header */}
      <div style={{ background: "#f0f7f3", padding: "14px 20px", display: "flex", alignItems: "center", justifyContent: "space-between", borderBottom: "1px solid #dceae2" }}>
        <div>
          <span style={{ fontWeight: 700, color: "#0f3622", fontSize: 14 }}>
            {draft.contact}
          </span>
          <span style={{ color: "#94b5a0", margin: "0 8px" }}>·</span>
          <span style={{ color: "#4a7a5c", fontSize: 13 }}>{draft.college}</span>
          {draft.touch > 1 && (
            <span style={{ background: "#dbeafe", color: "#1d4ed8", borderRadius: 20, padding: "2px 10px", fontSize: 11, fontWeight: 600, marginLeft: 8 }}>
              Follow-up #{draft.touch - 1}
            </span>
          )}
          <p style={{ color: "#94b5a0", fontSize: 12, margin: "2px 0 0", fontFamily: "monospace" }}>
            {draft.email}
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{
            background: lintOk ? "#d1fae5" : "#fee2e2",
            color: lintOk ? "#065f46" : "#991b1b",
            borderRadius: 20, padding: "4px 12px", fontSize: 11, fontWeight: 700
          }}>
            {lintOk ? "✓ Lint Pass" : "✗ Lint Fail"}
          </span>
        </div>
      </div>

      {/* Body */}
      <div style={{ padding: "18px 20px" }}>
        {!lintOk && draft.lint?.errors?.length ? (
          <div style={{ background: "#fff5f5", border: "1px solid #fecaca", borderRadius: 8, padding: "10px 14px", marginBottom: 14 }}>
            {draft.lint.errors.map((e, i) => (
              <p key={i} style={{ fontSize: 12, color: "#dc2626", margin: "2px 0" }}>• {e}</p>
            ))}
          </div>
        ) : null}

        {editing ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div>
              <label style={{ fontSize: 11, fontWeight: 600, color: "#3d6b4f", textTransform: "uppercase", letterSpacing: "0.06em", display: "block", marginBottom: 6 }}>Subject</label>
              <select value={subject} onChange={(e) => setSubject(e.target.value)}
                style={{ width: "100%", border: "1.5px solid #cce0d4", borderRadius: 8, padding: "8px 12px", fontSize: 13, outline: "none" }}>
                {(draft.subject_options ?? [subject]).map((s) => <option key={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <label style={{ fontSize: 11, fontWeight: 600, color: "#3d6b4f", textTransform: "uppercase", letterSpacing: "0.06em", display: "block", marginBottom: 6 }}>Body</label>
              <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={14}
                style={{ width: "100%", boxSizing: "border-box", border: "1.5px solid #cce0d4", borderRadius: 8, padding: "10px 12px", fontFamily: "monospace", fontSize: 12, outline: "none", resize: "vertical" }} />
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={() => onSave(draft, body, subject)}
                style={{ background: "#0f3622", color: "#fff", border: "none", borderRadius: 8, padding: "8px 18px", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
                💾 Save
              </button>
              <button onClick={() => setEditing(false)}
                style={{ background: "#f0f7f3", color: "#4a7a5c", border: "1px solid #cce0d4", borderRadius: 8, padding: "8px 18px", fontSize: 13, cursor: "pointer" }}>
                Cancel
              </button>
            </div>
            {attachmentSection}
          </div>
        ) : (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 10 }}>
              <p style={{ fontWeight: 700, color: "#0f3622", fontSize: 14, margin: 0 }}>
                📧 {draft.chosen_subject}
              </p>
              {draft.body_html && (
                <div style={{ display: "flex", gap: 4 }}>
                  <button
                    type="button"
                    onClick={() => setPreviewMode("html")}
                    style={{ background: previewMode === "html" ? "#0f3622" : "#f0f7f3", color: previewMode === "html" ? "#fff" : "#3d6b4f", border: "1px solid #cce0d4", borderRadius: 6, padding: "3px 9px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}
                  >
                    HTML Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode("text")}
                    style={{ background: previewMode === "text" ? "#0f3622" : "#f0f7f3", color: previewMode === "text" ? "#fff" : "#3d6b4f", border: "1px solid #cce0d4", borderRadius: 6, padding: "3px 9px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}
                  >
                    Plain Text
                  </button>
                </div>
              )}
            </div>
            {draft.body_html && previewMode === "html" ? (
              <iframe
                title={`Draft Preview ${draft.id}`}
                srcDoc={resolveHtmlAssetsForPreview(draft.body_html)}
                sandbox=""
                style={{ width: "100%", height: 380, border: "1px solid #dceae2", borderRadius: 10, background: "#f3f6f4", marginBottom: 14 }}
              />
            ) : (
              <pre style={{
                whiteSpace: "pre-wrap", background: "#f8faf9",
                border: "1px solid #e8f0ec", borderRadius: 10,
                padding: "14px 16px", fontSize: 12, color: "#2d4a38",
                lineHeight: 1.6, marginBottom: 14, fontFamily: "inherit"
              }}>
                {draft.body_text}
              </pre>
            )}
            {attachmentSection}
            <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
              <button
                onClick={() => onAct(draft.id, "approve")}
                disabled={!lintOk}
                style={{
                  background: lintOk ? "linear-gradient(135deg,#0f3622,#1a5c38)" : "#e5e7eb",
                  color: lintOk ? "#fff" : "#9ca3af",
                  border: "none", borderRadius: 8, padding: "8px 18px",
                  fontSize: 13, fontWeight: 700, cursor: lintOk ? "pointer" : "not-allowed"
                }}>
                ✓ Approve
              </button>
              <button onClick={() => setEditing(true)}
                style={{ background: "#f0f7f3", color: "#1a5c38", border: "1px solid #cce0d4", borderRadius: 8, padding: "8px 18px", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
                ✏ Edit
              </button>
              <button onClick={() => onAct(draft.id, "reject")}
                style={{ background: "#fff5f5", color: "#dc2626", border: "1px solid #fecaca", borderRadius: 8, padding: "8px 18px", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
                ✗ Reject
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
