"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { BuilderSavePayload, EmailBuilderModal } from "@/components/EmailBuilder";
import {
  EditorConfig,
  EmailTemplateType,
  compileEmailHtmlClient,
  resolveHtmlAssetsForPreview,
} from "@/lib/emailCompiler";

type TemplateRow = {
  id: number;
  name: string;
  description: string | null;
  additional_context: string | null;
  formatting_notes: string | null;
  template_mode?: "text" | "html_builder";
  template_type?: EmailTemplateType | null;
  subject_template?: string | null;
  html_content?: string | null;
  editor_config?: EditorConfig | null;
};

function Modal({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed", inset: 0, background: "rgba(0,0,0,0.35)",
        display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: "#fff", borderRadius: 16, padding: 28, width: 580, maxWidth: "95vw",
          maxHeight: "90vh", overflow: "auto",
          boxShadow: "0 8px 40px rgba(0,0,0,0.18)", border: "1px solid #dceae2",
        }}
      >
        {children}
      </div>
    </div>
  );
}

const inputStyle: React.CSSProperties = {
  border: "1.5px solid #cce0d4", borderRadius: 8, padding: "8px 12px",
  fontSize: 13, color: "#0f1a14", background: "#f8faf9", outline: "none", width: "100%",
  boxSizing: "border-box",
};

const textareaStyle: React.CSSProperties = {
  ...inputStyle, resize: "vertical", minHeight: 90, fontFamily: "inherit",
};

function TemplateFormModal({
  title,
  initial,
  onClose,
  onSave,
}: {
  title: string;
  initial: {
    name: string;
    description: string;
    additional_context: string;
    formatting_notes: string;
  };
  onClose: () => void;
  onSave: (data: typeof initial) => Promise<void>;
}) {
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    if (!form.name.trim()) {
      setErr("Template name is required.");
      return;
    }
    if (!form.additional_context.trim() && !form.formatting_notes.trim()) {
      setErr("Provide additional context and/or formatting notes.");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      await onSave({
        name: form.name.trim(),
        description: form.description.trim(),
        additional_context: form.additional_context.trim(),
        formatting_notes: form.formatting_notes.trim(),
      });
      onClose();
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal onClose={onClose}>
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: "#0f3622" }}>{title}</h2>
        <label style={{ fontSize: 11, fontWeight: 700, color: "#3d6b4f" }}>Name *</label>
        <input style={inputStyle} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. AI Workshop Intro" />
        <label style={{ fontSize: 11, fontWeight: 700, color: "#3d6b4f" }}>Description (optional)</label>
        <input style={inputStyle} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} placeholder="When to use this template" />
        <label style={{ fontSize: 11, fontWeight: 700, color: "#3d6b4f" }}>Additional context</label>
        <textarea style={textareaStyle} value={form.additional_context} onChange={(e) => setForm((f) => ({ ...f, additional_context: e.target.value }))} placeholder="Extra talking points, offers, or constraints for the AI…" />
        <label style={{ fontSize: 11, fontWeight: 700, color: "#3d6b4f" }}>Formatting notes</label>
        <textarea style={textareaStyle} value={form.formatting_notes} onChange={(e) => setForm((f) => ({ ...f, formatting_notes: e.target.value }))} placeholder="Tone, structure, bullet points, sign-off style…" />
        {err && <p style={{ color: "#dc2626", fontSize: 12, margin: 0 }}>⚠ {err}</p>}
        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
          <button onClick={onClose} style={{ background: "#f0f7f3", color: "#3d6b4f", border: "1.5px solid #cce0d4", borderRadius: 8, padding: "9px 20px", fontSize: 13, cursor: "pointer" }}>Cancel</button>
          <button onClick={save} disabled={busy} style={{ background: busy ? "#6b9e7e" : "linear-gradient(135deg,#0f3622,#1a5c38)", color: "#fff", border: "none", borderRadius: 8, padding: "9px 24px", fontSize: 13, fontWeight: 700, cursor: busy ? "not-allowed" : "pointer" }}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function PreviewModal({ template, onClose }: { template: TemplateRow; onClose: () => void }) {
  const [preview, setPreview] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");

  const isHtml = template.template_mode === "html_builder" && (template.editor_config || template.html_content);

  useEffect(() => {
    if (isHtml) {
      setLoading(false);
      return;
    }
    api<{ preview: string }>(`/api/templates/${template.id}/preview`, {
      method: "POST",
      body: JSON.stringify({}),
    })
      .then((d) => { setPreview(d.preview); setErr(null); })
      .catch((e) => setErr(String(e)))
      .finally(() => setLoading(false));
  }, [template.id, isHtml]);

  const renderedHtml = isHtml
    ? template.editor_config
      ? compileEmailHtmlClient(template.editor_config, {
          name: "Dr. Rajesh Kumar",
          college: "IIT Bombay",
          company: "IIT Bombay",
          email: "tpo@iitb.ac.in",
          unsubscribe_url: "#unsubscribe",
        })
      : resolveHtmlAssetsForPreview(template.html_content ?? "")
    : null;

  return (
    <Modal onClose={onClose}>
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: "#0f3622" }}>Preview: {template.name}</h2>
          <button onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", fontSize: 20, color: "#6b9e7e" }}>✕</button>
        </div>
        {isHtml && renderedHtml ? (
          <>
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={() => setDevice("desktop")} style={{ background: device === "desktop" ? "#0f3622" : "#f0f7f3", color: device === "desktop" ? "#fff" : "#3d6b4f", border: "1px solid #cce0d4", borderRadius: 6, padding: "4px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}>Desktop</button>
              <button onClick={() => setDevice("mobile")} style={{ background: device === "mobile" ? "#0f3622" : "#f0f7f3", color: device === "mobile" ? "#fff" : "#3d6b4f", border: "1px solid #cce0d4", borderRadius: 6, padding: "4px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}>Mobile</button>
            </div>
            <div style={{ display: "flex", justifyContent: "center", background: "#eef2ef", padding: 10, borderRadius: 10 }}>
              <iframe
                title="HTML Template Preview"
                srcDoc={renderedHtml}
                sandbox=""
                style={{ width: device === "mobile" ? 375 : "100%", height: 460, border: "1px solid #dceae2", borderRadius: 8, background: "#fff" }}
              />
            </div>
          </>
        ) : (
          <>
            <p style={{ margin: 0, fontSize: 12, color: "#6b9e7e" }}>
              Shows how this text-prompt template augments the draft-generation prompt (sample fact sheet).
            </p>
            {loading && <p style={{ fontSize: 13, color: "#94b5a0" }}>Loading preview…</p>}
            {err && <p style={{ color: "#dc2626", fontSize: 12 }}>⚠ {err}</p>}
            {preview && (
              <pre style={{
                whiteSpace: "pre-wrap", background: "#f8faf9", border: "1px solid #e8f0ec",
                borderRadius: 10, padding: "14px 16px", fontSize: 12, color: "#2d4a38",
                lineHeight: 1.6, margin: 0, fontFamily: "inherit", maxHeight: 360, overflow: "auto",
              }}>
                {preview}
              </pre>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

export default function TemplatesPage() {
  const [rows, setRows] = useState<TemplateRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [creatingText, setCreatingText] = useState(false);
  const [creatingHtml, setCreatingHtml] = useState(false);
  const [editingText, setEditingText] = useState<TemplateRow | null>(null);
  const [editingHtml, setEditingHtml] = useState<TemplateRow | null>(null);
  const [previewing, setPreviewing] = useState<TemplateRow | null>(null);

  const load = useCallback(() => {
    api<{ total: number; items: TemplateRow[] }>("/api/templates")
      .then((d) => { setRows(d.items); setError(null); })
      .catch((e) => setError(String(e)));
  }, []);

  useEffect(load, [load]);

  async function saveHtmlTemplate(existing: TemplateRow | null, payload: BuilderSavePayload) {
    const body = {
      name: payload.name,
      description: payload.description || null,
      additional_context: payload.additional_context || null,
      formatting_notes: payload.formatting_notes || null,
      template_mode: "html_builder",
      template_type: payload.template_type,
      subject_template: payload.subject_template,
      editor_config: payload.editor_config,
    };
    if (existing) {
      await api(`/api/templates/${existing.id}`, { method: "PATCH", body: JSON.stringify(body) });
    } else {
      await api("/api/templates", { method: "POST", body: JSON.stringify(body) });
    }
    load();
  }

  if (error) {
    return (
      <div style={{ background: "#fff5f5", border: "1px solid #fecaca", borderRadius: 12, padding: 20, color: "#dc2626" }}>
        ⚠ {error}
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {creatingText && (
        <TemplateFormModal
          title="Create Text-Prompt Template"
          initial={{ name: "", description: "", additional_context: "", formatting_notes: "" }}
          onClose={() => setCreatingText(false)}
          onSave={async (data) => {
            await api("/api/templates", {
              method: "POST",
              body: JSON.stringify({
                name: data.name,
                description: data.description || undefined,
                additional_context: data.additional_context || undefined,
                formatting_notes: data.formatting_notes || undefined,
                template_mode: "text",
              }),
            });
            load();
          }}
        />
      )}
      {editingText && (
        <TemplateFormModal
          title="Edit Text-Prompt Template"
          initial={{
            name: editingText.name,
            description: editingText.description ?? "",
            additional_context: editingText.additional_context ?? "",
            formatting_notes: editingText.formatting_notes ?? "",
          }}
          onClose={() => setEditingText(null)}
          onSave={async (data) => {
            await api(`/api/templates/${editingText.id}`, {
              method: "PATCH",
              body: JSON.stringify({
                name: data.name,
                description: data.description || null,
                additional_context: data.additional_context || null,
                formatting_notes: data.formatting_notes || null,
              }),
            });
            load();
          }}
        />
      )}
      {creatingHtml && (
        <EmailBuilderModal
          title="Create Visual HTML Email Template"
          mode="outreach"
          initialSubject="Workshop on Artificial Intelligence for {{college}}"
          onClose={() => setCreatingHtml(false)}
          onSave={(payload) => saveHtmlTemplate(null, payload)}
        />
      )}
      {editingHtml && (
        <EmailBuilderModal
          title={`Edit HTML Template — ${editingHtml.name}`}
          mode="outreach"
          initialName={editingHtml.name}
          initialDescription={editingHtml.description ?? ""}
          initialSubject={editingHtml.subject_template ?? "Workshop on AI for {{college}}"}
          initialConfig={editingHtml.editor_config ?? null}
          initialAdditionalContext={editingHtml.additional_context ?? ""}
          initialFormattingNotes={editingHtml.formatting_notes ?? ""}
          onClose={() => setEditingHtml(null)}
          onSave={(payload) => saveHtmlTemplate(editingHtml, payload)}
        />
      )}
      {previewing && <PreviewModal template={previewing} onClose={() => setPreviewing(null)} />}

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 800, color: "#0f3622", margin: 0 }}>Email Templates</h1>
          <p style={{ color: "#6b9e7e", fontSize: 13, marginTop: 2 }}>
            Create reusable Visual HTML Templates (Simple Text, Professional Document, Branded Marketing) or classic Text Prompt Templates
          </p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            onClick={() => setCreatingText(true)}
            style={{
              background: "#f0f7f3", color: "#1a5c38", border: "1.5px solid #cce0d4",
              borderRadius: 8, padding: "9px 16px", fontSize: 13, fontWeight: 700, cursor: "pointer",
            }}
          >
            + Text Template
          </button>
          <button
            onClick={() => setCreatingHtml(true)}
            style={{
              background: "linear-gradient(135deg,#0f3622,#1a5c38)", color: "#fff", border: "none",
              borderRadius: 8, padding: "9px 20px", fontSize: 13, fontWeight: 700, cursor: "pointer",
            }}
          >
            + New HTML Template
          </button>
        </div>
      </div>

      <div style={{ background: "#fff", borderRadius: 14, border: "1px solid #dceae2", overflow: "hidden" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr style={{ background: "#f0f7f3" }}>
              {["Name", "Format / Type", "Description", "Context", "Actions"].map((h) => (
                <th key={h} style={{ padding: "10px 14px", textAlign: "left", fontSize: 11, fontWeight: 700, color: "#3d6b4f", textTransform: "uppercase", letterSpacing: "0.06em", borderBottom: "1px solid #dceae2" }}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((t, i) => {
              const isHtml = t.template_mode === "html_builder";
              return (
                <tr key={t.id} style={{ borderTop: "1px solid #f0f7f3", background: i % 2 === 0 ? "#fff" : "#fafcfb" }}>
                  <td style={{ padding: "10px 14px", fontWeight: 600, color: "#0f3622" }}>{t.name}</td>
                  <td style={{ padding: "10px 14px" }}>
                    <span style={{
                      background: isHtml ? "#d1fae5" : "#f3f4f6",
                      color: isHtml ? "#065f46" : "#4b5563",
                      borderRadius: 20, padding: "3px 10px", fontSize: 11, fontWeight: 700, whiteSpace: "nowrap",
                    }}>
                      {isHtml ? `HTML · ${(t.template_type ?? "document").replace(/_/g, " ")}` : "Text Prompt"}
                    </span>
                  </td>
                  <td style={{ padding: "10px 14px", color: "#4a7a5c", maxWidth: 180 }}>
                    {t.description ?? <span style={{ color: "#c0d8c8" }}>—</span>}
                  </td>
                  <td style={{ padding: "10px 14px", color: "#4a7a5c", maxWidth: 220 }}>
                    {t.additional_context
                      ? <span style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.additional_context}</span>
                      : <span style={{ color: "#c0d8c8" }}>—</span>}
                  </td>
                  <td style={{ padding: "10px 14px", whiteSpace: "nowrap" }}>
                    <button onClick={() => setPreviewing(t)} style={{ background: "#fffbeb", color: "#92400e", border: "1px solid #fde68a", borderRadius: 6, padding: "5px 10px", fontSize: 12, fontWeight: 600, cursor: "pointer", marginRight: 6 }}>Preview</button>
                    <button
                      onClick={() => (isHtml ? setEditingHtml(t) : setEditingText(t))}
                      style={{ background: "#e8f5ee", color: "#1a5c38", border: "none", borderRadius: 6, padding: "5px 10px", fontSize: 12, fontWeight: 600, cursor: "pointer", marginRight: 6 }}
                    >
                      ✏ Edit
                    </button>
                    <button
                      onClick={async () => {
                        await api(`/api/templates/${t.id}/duplicate`, { method: "POST" });
                        load();
                      }}
                      style={{ background: "#eff6ff", color: "#1e40af", border: "none", borderRadius: 6, padding: "5px 10px", fontSize: 12, fontWeight: 600, cursor: "pointer", marginRight: 6 }}
                    >
                      Duplicate
                    </button>
                    <button
                      onClick={async () => {
                        if (!confirm(`Delete template "${t.name}"?`)) return;
                        await api(`/api/templates/${t.id}`, { method: "DELETE" });
                        load();
                      }}
                      style={{ background: "#fee2e2", color: "#dc2626", border: "none", borderRadius: 6, padding: "5px 10px", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
                    >
                      🗑 Delete
                    </button>
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} style={{ padding: "32px 16px", textAlign: "center", color: "#94b5a0" }}>
                  No templates yet — create an HTML or Text template to use when generating drafts.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
