"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { api, apiUpload } from "@/lib/api";
import {
  EditorConfig,
  EmailTemplateType,
  compileEmailHtmlClient,
  resolveAssetUrl,
  substitutePreviewVariables,
} from "@/lib/emailCompiler";
import { RichTextEditor } from "./RichTextEditor";

export type BuilderSavePayload = {
  name: string;
  category: string;
  description: string;
  subject_template: string;
  template_type: EmailTemplateType;
  editor_config: EditorConfig;
  use_llm: boolean;
  personalization_instructions: string;
  additional_context: string;
  formatting_notes: string;
};

type PresetInfo = {
  id: EmailTemplateType;
  name: string;
  description: string;
  config: EditorConfig;
};

const HERO_SWATCHES = ["#091707", "#0f3622", "#1a5c38", "#d71920", "#b91c1c", "#1e293b", "#312e81", "#7c2d12"];

const inputStyle: React.CSSProperties = {
  border: "1.5px solid #cce0d4",
  borderRadius: 8,
  padding: "7px 10px",
  fontSize: 12,
  color: "#0f1a14",
  background: "#f8faf9",
  outline: "none",
  width: "100%",
  boxSizing: "border-box",
};

const labelStyle: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  color: "#3d6b4f",
  display: "block",
  marginBottom: 4,
};

export function EmailBuilderModal({
  title,
  mode,
  initialName = "",
  initialCategory = "Onboarding",
  initialDescription = "",
  initialSubject = "Welcome aboard, {{name}}!",
  initialConfig,
  initialUseLlm = true,
  initialInstructions = "Personalize the greeting and opening warmth for this recipient while keeping the structure and credentials intact.",
  initialAdditionalContext = "",
  initialFormattingNotes = "",
  onClose,
  onSave,
}: {
  title: string;
  mode: "send_mail" | "outreach";
  initialName?: string;
  initialCategory?: string;
  initialDescription?: string;
  initialSubject?: string;
  initialConfig?: EditorConfig | null;
  initialUseLlm?: boolean;
  initialInstructions?: string;
  initialAdditionalContext?: string;
  initialFormattingNotes?: string;
  onClose: () => void;
  onSave: (payload: BuilderSavePayload) => Promise<void>;
}) {
  const [presets, setPresets] = useState<PresetInfo[]>([]);
  const [name, setName] = useState(initialName);
  const [category, setCategory] = useState(initialCategory);
  const [description, setDescription] = useState(initialDescription);
  const [subject, setSubject] = useState(initialSubject);
  const [config, setConfig] = useState<EditorConfig | null>(initialConfig ?? null);
  const [useLlm, setUseLlm] = useState(initialUseLlm);
  const [instructions, setInstructions] = useState(initialInstructions);
  const [additionalContext, setAdditionalContext] = useState(initialAdditionalContext);
  const [formattingNotes, setFormattingNotes] = useState(initialFormattingNotes);

  const [sectionTab, setSectionTab] = useState<"header" | "body" | "footer">("header");
  const [previewDevice, setPreviewDevice] = useState<"desktop" | "mobile">("desktop");
  const [showSampleEditor, setShowSampleEditor] = useState(false);
  const [sampleVars, setSampleVars] = useState<Record<string, string>>({
    name: "Maaz Patel",
    company: "AIValytics",
    email: "maaz@aivalytics.com",
    college: "IIT Bombay",
    username: "maaz.patel",
    password: "TempPass#2026",
    login_url: "https://platform.aivalytics.com",
    unsubscribe_url: "#unsubscribe",
  });

  const [uploading, setUploading] = useState<"logo" | "banner" | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const logoFileRef = useRef<HTMLInputElement>(null);
  const bannerFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api<{ types: PresetInfo[]; defaults: Record<EmailTemplateType, EditorConfig> }>("/api/email-builder/presets")
      .then((res) => {
        setPresets(res.types);
        if (!initialConfig) {
          setConfig(res.types[1]?.config ?? res.defaults.professional_document);
        }
      })
      .catch((e) => setErr(String(e)));
  }, [initialConfig]);

  const livePreviewHtml = useMemo(() => {
    if (!config) return "";
    return compileEmailHtmlClient(config, sampleVars);
  }, [config, sampleVars]);

  const livePreviewSubject = useMemo(
    () => substitutePreviewVariables(subject, sampleVars),
    [subject, sampleVars],
  );

  function updateConfig(updater: (prev: EditorConfig) => EditorConfig) {
    setConfig((prev) => (prev ? updater(prev) : prev));
  }

  function switchTemplateType(typeId: EmailTemplateType, loadStarter: boolean) {
    const preset = presets.find((p) => p.id === typeId);
    if (!preset) return;
    if (loadStarter) {
      setConfig(JSON.parse(JSON.stringify(preset.config)));
      return;
    }
    updateConfig((prev) => ({
      ...prev,
      template_type: typeId,
      header: {
        ...prev.header,
        enabled: typeId !== "simple_text",
        show_top_bar: typeId === "branded_marketing",
        hero_enabled: typeId !== "simple_text",
        show_hero_badge: typeId === "branded_marketing",
        hero_cta_enabled: typeId === "branded_marketing",
      },
      footer: {
        ...prev.footer,
        bg_color: typeId === "simple_text" ? "#ffffff" : "#f8faf9",
      },
    }));
  }

  async function handleImageUpload(kind: "logo" | "banner", file: File | null) {
    if (!file) return;
    setUploading(kind);
    setErr(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await apiUpload<{ url: string }>("/api/email-builder/upload-image", fd);
      updateConfig((prev) => ({
        ...prev,
        header: {
          ...prev.header,
          enabled: true,
          ...(kind === "logo" ? { logo_url: res.url } : { banner_url: res.url }),
        },
      }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setUploading(null);
      if (kind === "logo" && logoFileRef.current) logoFileRef.current.value = "";
      if (kind === "banner" && bannerFileRef.current) bannerFileRef.current.value = "";
    }
  }

  async function handleSave() {
    if (!config) return;
    if (!name.trim()) {
      setErr("Template name is required.");
      return;
    }
    if (!subject.trim()) {
      setErr("Subject template is required.");
      return;
    }
    setSaving(true);
    setErr(null);
    try {
      await onSave({
        name: name.trim(),
        category: category.trim(),
        description: description.trim(),
        subject_template: subject.trim(),
        template_type: config.template_type,
        editor_config: config,
        use_llm: useLlm,
        personalization_instructions: instructions.trim(),
        additional_context: additionalContext.trim(),
        formatting_notes: formattingNotes.trim(),
      });
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  if (!config) {
    return (
      <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000 }}>
        <div style={{ background: "#fff", padding: 32, borderRadius: 16 }}>Loading HTML Template Builder…</div>
      </div>
    );
  }

  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(15, 23, 42, 0.55)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 1000,
        padding: 16,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: "#fff",
          borderRadius: 16,
          width: "min(1320px, 98vw)",
          height: "min(92vh, 920px)",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          boxShadow: "0 20px 60px rgba(0,0,0,0.28)",
          border: "1px solid #dceae2",
        }}
      >
        {/* Top Modal Header */}
        <div style={{ padding: "14px 22px", background: "#0f3622", color: "#fff", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>{title}</h2>
            <p style={{ margin: "2px 0 0", fontSize: 11, color: "#a8dfbe" }}>
              Table-based inline HTML · Gmail &amp; Outlook compatible · Real-time Desktop &amp; Mobile preview
            </p>
          </div>
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <button
              type="button"
              onClick={onClose}
              style={{ background: "rgba(255,255,255,0.12)", color: "#fff", border: "none", borderRadius: 8, padding: "7px 14px", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              style={{ background: "#10b981", color: "#fff", border: "none", borderRadius: 8, padding: "8px 20px", fontSize: 13, fontWeight: 800, cursor: saving ? "not-allowed" : "pointer" }}
            >
              {saving ? "Saving…" : "💾 Save HTML Template"}
            </button>
          </div>
        </div>

        {/* Metadata + Template Type Selector Bar */}
        <div style={{ padding: "12px 22px", background: "#f8faf9", borderBottom: "1px solid #dceae2", display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1.4fr 0.9fr 1.7fr", gap: 10 }}>
            <div>
              <label style={labelStyle}>Template Name *</label>
              <input style={inputStyle} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Cohort Welcome Email" />
            </div>
            <div>
              <label style={labelStyle}>{mode === "send_mail" ? "Category" : "Description"}</label>
              {mode === "send_mail" ? (
                <input style={inputStyle} value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Onboarding / Credentials" />
              ) : (
                <input style={inputStyle} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="When to use this template" />
              )}
            </div>
            <div>
              <label style={labelStyle}>Subject Line Template *</label>
              <input style={inputStyle} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Welcome aboard, {{name}}!" />
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontSize: 11, fontWeight: 800, color: "#0f3622", textTransform: "uppercase" }}>Template Type:</span>
            {presets.map((p) => {
              const active = config.template_type === p.id;
              return (
                <div key={p.id} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <button
                    type="button"
                    onClick={() => switchTemplateType(p.id, false)}
                    style={{
                      background: active ? "#1a5c38" : "#fff",
                      color: active ? "#fff" : "#0f3622",
                      border: "1px solid #cce0d4",
                      borderRadius: 8,
                      padding: "5px 12px",
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                    title={p.description}
                  >
                    {p.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (confirm(`Load the "${p.name}" starter layout? This replaces current header/body/footer colors and starter text.`)) {
                        switchTemplateType(p.id, true);
                      }
                    }}
                    title={`Reset & load ${p.name} starter`}
                    style={{
                      background: "#e8f5ee",
                      color: "#1a5c38",
                      border: "1px solid #cce0d4",
                      borderRadius: 6,
                      padding: "4px 8px",
                      fontSize: 10,
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    Preset
                  </button>
                </div>
              );
            })}
          </div>
          {err && <div style={{ color: "#dc2626", fontSize: 12, fontWeight: 600 }}>⚠ {err}</div>}
        </div>

        {/* Split Editor (Left) + Live Preview (Right) */}
        <div style={{ flex: 1, minHeight: 0, display: "grid", gridTemplateColumns: "1.05fr 1fr", overflow: "hidden" }}>
          {/* LEFT: Visual Controls */}
          <div style={{ display: "flex", flexDirection: "column", minHeight: 0, borderRight: "1px solid #dceae2" }}>
            <div style={{ display: "flex", gap: 4, padding: "10px 18px", background: "#f0f7f3", borderBottom: "1px solid #dceae2" }}>
              {[
                { id: "header", label: "1. Header, Logo & Hero" },
                { id: "body", label: "2. Body & CTA Button" },
                { id: "footer", label: "3. Footer & AI Options" },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSectionTab(t.id as "header" | "body" | "footer")}
                  style={{
                    background: sectionTab === t.id ? "#0f3622" : "#fff",
                    color: sectionTab === t.id ? "#fff" : "#3d6b4f",
                    border: "1px solid #cce0d4",
                    borderRadius: 8,
                    padding: "6px 12px",
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div style={{ flex: 1, overflowY: "auto", padding: 18, display: "flex", flexDirection: "column", gap: 14 }}>
              {/* TAB 1: HEADER & HERO */}
              {sectionTab === "header" && (
                <>
                  <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 700, color: "#0f3622" }}>
                    <input
                      type="checkbox"
                      checked={config.header.enabled}
                      onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, enabled: e.target.checked } }))}
                    />
                    Show Email Header / Banner Section
                  </label>

                  {config.header.enabled && (
                    <>
                      {/* Company Logo */}
                      <div style={{ background: "#f8faf9", border: "1px solid #dceae2", borderRadius: 10, padding: 12 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                          <strong style={{ fontSize: 12, color: "#0f3622" }}>Company Logo (Optional)</strong>
                          <div style={{ display: "flex", gap: 6 }}>
                            <input ref={logoFileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" style={{ display: "none" }} onChange={(e) => handleImageUpload("logo", e.target.files?.[0] ?? null)} />
                            <button type="button" onClick={() => logoFileRef.current?.click()} style={{ background: "#e8f5ee", color: "#1a5c38", border: "1px solid #cce0d4", borderRadius: 6, padding: "4px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                              {uploading === "logo" ? "Uploading…" : "Upload Logo"}
                            </button>
                            {config.header.logo_url && (
                              <button type="button" onClick={() => updateConfig((c) => ({ ...c, header: { ...c.header, logo_url: "" } }))} style={{ background: "#fee2e2", color: "#dc2626", border: "none", borderRadius: 6, padding: "4px 8px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                                Clear
                              </button>
                            )}
                          </div>
                        </div>
                        <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr", gap: 8 }}>
                          <div>
                            <label style={labelStyle}>Logo HTTPS URL (or uploaded)</label>
                            <input style={inputStyle} value={config.header.logo_url} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, logo_url: e.target.value } }))} placeholder="https://.../logo.png" />
                          </div>
                          <div>
                            <label style={labelStyle}>Width (px)</label>
                            <input style={inputStyle} type="number" min={40} max={220} value={config.header.logo_width} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, logo_width: Number(e.target.value) || 130 } }))} />
                          </div>
                          <div>
                            <label style={labelStyle}>Align</label>
                            <select style={inputStyle} value={config.header.logo_align} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, logo_align: e.target.value as "left" | "center" | "right" } }))}>
                              <option value="left">Left</option>
                              <option value="center">Center</option>
                              <option value="right">Right</option>
                            </select>
                          </div>
                        </div>
                        {config.header.logo_url && (
                          <img src={resolveAssetUrl(config.header.logo_url)} alt="Logo preview" style={{ marginTop: 8, maxHeight: 44, objectFit: "contain", background: "#0f3622", padding: 4, borderRadius: 6 }} />
                        )}
                      </div>

                      {/* Header Banner Image */}
                      <div style={{ background: "#f8faf9", border: "1px solid #dceae2", borderRadius: 10, padding: 12 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                          <div>
                            <strong style={{ fontSize: 12, color: "#0f3622" }}>Header Banner Image (Optional)</strong>
                            <p style={{ margin: "2px 0 0", fontSize: 10, color: "#6b9e7e" }}>1200×400 px PNG/JPG recommended (under 500 KB)</p>
                          </div>
                          <div style={{ display: "flex", gap: 6 }}>
                            <input ref={bannerFileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" style={{ display: "none" }} onChange={(e) => handleImageUpload("banner", e.target.files?.[0] ?? null)} />
                            <button type="button" onClick={() => bannerFileRef.current?.click()} style={{ background: "#e8f5ee", color: "#1a5c38", border: "1px solid #cce0d4", borderRadius: 6, padding: "4px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                              {uploading === "banner" ? "Uploading…" : "Upload Banner"}
                            </button>
                            {config.header.banner_url && (
                              <button type="button" onClick={() => updateConfig((c) => ({ ...c, header: { ...c.header, banner_url: "" } }))} style={{ background: "#fee2e2", color: "#dc2626", border: "none", borderRadius: 6, padding: "4px 8px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                                Clear
                              </button>
                            )}
                          </div>
                        </div>
                        <div style={{ display: "grid", gridTemplateColumns: "1.5fr 1fr", gap: 8 }}>
                          <input style={inputStyle} value={config.header.banner_url} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, banner_url: e.target.value } }))} placeholder="Banner URL (https://...)" />
                          <input style={inputStyle} value={config.header.banner_link_url} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, banner_link_url: e.target.value } }))} placeholder="Click URL (optional)" />
                        </div>
                      </div>

                      {/* Top Brand Bar (Virgin America style) */}
                      <div style={{ background: "#f8faf9", border: "1px solid #dceae2", borderRadius: 10, padding: 12 }}>
                        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, fontWeight: 800, color: "#0f3622", marginBottom: 8 }}>
                          <input
                            type="checkbox"
                            checked={config.header.show_top_bar}
                            onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, show_top_bar: e.target.checked } }))}
                          />
                          Top Brand Strip (Logo / Brand Name · Center Tag · Right Action)
                        </label>
                        {config.header.show_top_bar && (
                          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                            <div>
                              <label style={labelStyle}>Left Brand Text</label>
                              <input style={inputStyle} value={config.header.top_bar_left_text} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, top_bar_left_text: e.target.value } }))} />
                            </div>
                            <div>
                              <label style={labelStyle}>Center Label</label>
                              <input style={inputStyle} value={config.header.top_bar_center_text} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, top_bar_center_text: e.target.value } }))} />
                            </div>
                            <div>
                              <label style={labelStyle}>Right Link Text</label>
                              <input style={inputStyle} value={config.header.top_bar_right_text} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, top_bar_right_text: e.target.value } }))} />
                            </div>
                            <div>
                              <label style={labelStyle}>Right Link URL</label>
                              <input style={inputStyle} value={config.header.top_bar_right_url} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, top_bar_right_url: e.target.value } }))} />
                            </div>
                            <div>
                              <label style={labelStyle}>Bar Background</label>
                              <input type="color" value={config.header.top_bar_bg_color} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, top_bar_bg_color: e.target.value } }))} />
                            </div>
                            <div>
                              <label style={labelStyle}>Bar Text Color</label>
                              <input type="color" value={config.header.top_bar_text_color} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, top_bar_text_color: e.target.value } }))} />
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Hero Section */}
                      <div style={{ background: "#f8faf9", border: "1px solid #dceae2", borderRadius: 10, padding: 12 }}>
                        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, fontWeight: 800, color: "#0f3622", marginBottom: 8 }}>
                          <input
                            type="checkbox"
                            checked={config.header.hero_enabled}
                            onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, hero_enabled: e.target.checked } }))}
                          />
                          Hero Banner Block (Editable Background, Emblem, Heading, Subtitle &amp; CTA)
                        </label>
                        {config.header.hero_enabled && (
                          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                              <span style={{ fontSize: 11, fontWeight: 700, color: "#3d6b4f" }}>Hero Color:</span>
                              <input type="color" value={config.header.hero_bg_color} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, hero_bg_color: e.target.value } }))} />
                              {HERO_SWATCHES.map((sw) => (
                                <button
                                  key={sw}
                                  type="button"
                                  onClick={() => updateConfig((c) => ({ ...c, header: { ...c.header, hero_bg_color: sw } }))}
                                  style={{ width: 20, height: 20, borderRadius: 4, background: sw, border: config.header.hero_bg_color === sw ? "2px solid #000" : "1px solid #ccc", cursor: "pointer" }}
                                />
                              ))}
                              <span style={{ fontSize: 11, fontWeight: 700, color: "#3d6b4f", marginLeft: 8 }}>Text:</span>
                              <input type="color" value={config.header.hero_text_color} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, hero_text_color: e.target.value } }))} />
                            </div>

                            <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 8 }}>
                              <div>
                                <label style={labelStyle}>Heading</label>
                                <input style={inputStyle} value={config.header.heading} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, heading: e.target.value } }))} />
                              </div>
                              <div>
                                <label style={labelStyle}>Heading Size (px)</label>
                                <input style={inputStyle} type="number" min={18} max={42} value={config.header.heading_size} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, heading_size: Number(e.target.value) || 28 } }))} />
                              </div>
                              <div>
                                <label style={labelStyle}>Subtitle / Tagline</label>
                                <input style={inputStyle} value={config.header.subtitle} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, subtitle: e.target.value } }))} />
                              </div>
                              <div>
                                <label style={labelStyle}>Subtitle Size (px)</label>
                                <input style={inputStyle} type="number" min={11} max={22} value={config.header.subtitle_size} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, subtitle_size: Number(e.target.value) || 15 } }))} />
                              </div>
                            </div>

                            <div style={{ display: "grid", gridTemplateColumns: "auto 1fr 1fr 1fr", gap: 8, alignItems: "center" }}>
                              <label style={{ fontSize: 11, fontWeight: 700, color: "#0f3622", display: "flex", gap: 4, alignItems: "center" }}>
                                <input type="checkbox" checked={config.header.show_hero_badge} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, show_hero_badge: e.target.checked } }))} />
                                Circle Emblem
                              </label>
                              <input style={inputStyle} value={config.header.hero_badge_text} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, hero_badge_text: e.target.value } }))} placeholder="AI" />
                              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                <span style={{ fontSize: 10 }}>Circle BG</span>
                                <input type="color" value={config.header.hero_badge_bg_color} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, hero_badge_bg_color: e.target.value } }))} />
                              </div>
                              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                <span style={{ fontSize: 10 }}>Emblem Text</span>
                                <input type="color" value={config.header.hero_badge_text_color} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, hero_badge_text_color: e.target.value } }))} />
                              </div>
                            </div>

                            <div style={{ borderTop: "1px solid #e2ede8", paddingTop: 8 }}>
                              <label style={{ fontSize: 11, fontWeight: 700, color: "#0f3622", display: "flex", gap: 6, alignItems: "center", marginBottom: 6 }}>
                                <input type="checkbox" checked={config.header.hero_cta_enabled} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, hero_cta_enabled: e.target.checked } }))} />
                                Hero CTA Button
                              </label>
                              {config.header.hero_cta_enabled && (
                                <div style={{ display: "grid", gridTemplateColumns: "1fr 1.5fr auto auto", gap: 8, alignItems: "center" }}>
                                  <input style={inputStyle} value={config.header.hero_cta_text} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, hero_cta_text: e.target.value } }))} placeholder="GRAB A SEAT" />
                                  <input style={inputStyle} value={config.header.hero_cta_url} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, hero_cta_url: e.target.value } }))} placeholder="https://..." />
                                  <input type="color" title="Button Text" value={config.header.hero_cta_text_color} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, hero_cta_text_color: e.target.value } }))} />
                                  <input type="color" title="Button Border" value={config.header.hero_cta_border_color} onChange={(e) => updateConfig((c) => ({ ...c, header: { ...c.header, hero_cta_border_color: e.target.value } }))} />
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </>
              )}

              {/* TAB 2: BODY & CTA */}
              {sectionTab === "body" && (
                <>
                  <div>
                    <label style={labelStyle}>Email Body (Rich Text Editor)</label>
                    <RichTextEditor
                      value={config.body_html}
                      onChange={(html) => updateConfig((c) => ({ ...c, body_html: html }))}
                      fontFamily={config.font_family}
                      fontSize={config.font_size}
                      textColor={config.text_color}
                      textAlign={config.text_align}
                      onStyleChange={(patch) => updateConfig((c) => ({ ...c, ...patch }))}
                      extraVariables={mode === "outreach" ? ["college", "city", "role"] : ["cohort"]}
                    />
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 10, background: "#f8faf9", border: "1px solid #dceae2", borderRadius: 10, padding: 10 }}>
                    <div>
                      <label style={labelStyle}>Outer Canvas BG</label>
                      <input type="color" value={config.outer_bg_color} onChange={(e) => updateConfig((c) => ({ ...c, outer_bg_color: e.target.value }))} />
                    </div>
                    <div>
                      <label style={labelStyle}>Card Background</label>
                      <input type="color" value={config.card_bg_color} onChange={(e) => updateConfig((c) => ({ ...c, card_bg_color: e.target.value }))} />
                    </div>
                    <div>
                      <label style={labelStyle}>Card Border</label>
                      <input type="color" value={config.card_border_color} onChange={(e) => updateConfig((c) => ({ ...c, card_border_color: e.target.value }))} />
                    </div>
                    <div>
                      <label style={labelStyle}>Link Color</label>
                      <input type="color" value={config.link_color} onChange={(e) => updateConfig((c) => ({ ...c, link_color: e.target.value }))} />
                    </div>
                  </div>

                  {/* Body CTA Button */}
                  <div style={{ background: "#f8faf9", border: "1px solid #dceae2", borderRadius: 10, padding: 12 }}>
                    <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, fontWeight: 800, color: "#0f3622", marginBottom: 8 }}>
                      <input
                        type="checkbox"
                        checked={config.cta.enabled}
                        onChange={(e) => updateConfig((c) => ({ ...c, cta: { ...c.cta, enabled: e.target.checked } }))}
                      />
                      Primary Body CTA Button
                    </label>
                    {config.cta.enabled && (
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1.5fr 1fr", gap: 8 }}>
                        <div>
                          <label style={labelStyle}>Button Text</label>
                          <input style={inputStyle} value={config.cta.text} onChange={(e) => updateConfig((c) => ({ ...c, cta: { ...c.cta, text: e.target.value } }))} />
                        </div>
                        <div>
                          <label style={labelStyle}>Button URL (supports {`{{login_url}}`})</label>
                          <input style={inputStyle} value={config.cta.url} onChange={(e) => updateConfig((c) => ({ ...c, cta: { ...c.cta, url: e.target.value } }))} />
                        </div>
                        <div>
                          <label style={labelStyle}>Alignment</label>
                          <select style={inputStyle} value={config.cta.align} onChange={(e) => updateConfig((c) => ({ ...c, cta: { ...c.cta, align: e.target.value as "left" | "center" | "right" } }))}>
                            <option value="left">Left</option>
                            <option value="center">Center</option>
                            <option value="right">Right</option>
                          </select>
                        </div>
                        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                          <div>
                            <label style={labelStyle}>Fill</label>
                            <input type="color" value={config.cta.bg_color} onChange={(e) => updateConfig((c) => ({ ...c, cta: { ...c.cta, bg_color: e.target.value, border_color: e.target.value } }))} />
                          </div>
                          <div>
                            <label style={labelStyle}>Text</label>
                            <input type="color" value={config.cta.text_color} onChange={(e) => updateConfig((c) => ({ ...c, cta: { ...c.cta, text_color: e.target.value } }))} />
                          </div>
                          <div>
                            <label style={labelStyle}>Radius</label>
                            <input style={{ ...inputStyle, width: 64 }} type="number" min={0} max={24} value={config.cta.border_radius} onChange={(e) => updateConfig((c) => ({ ...c, cta: { ...c.cta, border_radius: Number(e.target.value) || 0 } }))} />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}

              {/* TAB 3: FOOTER & AI */}
              {sectionTab === "footer" && (
                <>
                  <div style={{ background: "#f8faf9", border: "1px solid #dceae2", borderRadius: 10, padding: 12 }}>
                    <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, fontWeight: 800, color: "#0f3622", marginBottom: 10 }}>
                      <input
                        type="checkbox"
                        checked={config.footer.enabled}
                        onChange={(e) => updateConfig((c) => ({ ...c, footer: { ...c.footer, enabled: e.target.checked } }))}
                      />
                      Show Footer &amp; Unsubscribe Link
                    </label>
                    {config.footer.enabled && (
                      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                          <div>
                            <label style={labelStyle}>Company Name</label>
                            <input style={inputStyle} value={config.footer.company_name} onChange={(e) => updateConfig((c) => ({ ...c, footer: { ...c.footer, company_name: e.target.value } }))} />
                          </div>
                          <div>
                            <label style={labelStyle}>Company Address / Tagline</label>
                            <input style={inputStyle} value={config.footer.company_address} onChange={(e) => updateConfig((c) => ({ ...c, footer: { ...c.footer, company_address: e.target.value } }))} />
                          </div>
                          <div>
                            <label style={labelStyle}>Footer Highlight Title (Marketing layout)</label>
                            <input style={inputStyle} value={config.footer.promo_title} onChange={(e) => updateConfig((c) => ({ ...c, footer: { ...c.footer, promo_title: e.target.value } }))} />
                          </div>
                          <div>
                            <label style={labelStyle}>Footer Right Links / Contact</label>
                            <input style={inputStyle} value={config.footer.social_links_text} onChange={(e) => updateConfig((c) => ({ ...c, footer: { ...c.footer, social_links_text: e.target.value } }))} />
                          </div>
                        </div>
                        <div style={{ display: "grid", gridTemplateColumns: "auto 1fr auto auto", gap: 10, alignItems: "center" }}>
                          <label style={{ fontSize: 11, fontWeight: 700, display: "flex", gap: 6, alignItems: "center" }}>
                            <input type="checkbox" checked={config.footer.show_unsubscribe} onChange={(e) => updateConfig((c) => ({ ...c, footer: { ...c.footer, show_unsubscribe: e.target.checked } }))} />
                            Unsubscribe Link
                          </label>
                          <input style={inputStyle} value={config.footer.unsubscribe_text} onChange={(e) => updateConfig((c) => ({ ...c, footer: { ...c.footer, unsubscribe_text: e.target.value } }))} />
                          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                            <span style={{ fontSize: 10 }}>BG</span>
                            <input type="color" value={config.footer.bg_color} onChange={(e) => updateConfig((c) => ({ ...c, footer: { ...c.footer, bg_color: e.target.value } }))} />
                          </div>
                          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                            <span style={{ fontSize: 10 }}>Text</span>
                            <input type="color" value={config.footer.text_color} onChange={(e) => updateConfig((c) => ({ ...c, footer: { ...c.footer, text_color: e.target.value } }))} />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {mode === "send_mail" ? (
                    <div style={{ background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 10, padding: 12 }}>
                      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 800, color: "#0f3622", cursor: "pointer" }}>
                        <input type="checkbox" checked={useLlm} onChange={(e) => setUseLlm(e.target.checked)} />
                        Use AI (LLM) to personalize each recipient&apos;s email
                      </label>
                      <p style={{ margin: "4px 0 8px 22px", fontSize: 11, color: "#166534" }}>
                        Preserves HTML layout, header, CTA, and exact credentials while personalizing greeting &amp; phrasing per recipient. Uncheck for exact placeholder substitution only.
                      </p>
                      {useLlm && (
                        <textarea
                          style={{ ...inputStyle, minHeight: 74, background: "#fff", resize: "vertical" }}
                          value={instructions}
                          onChange={(e) => setInstructions(e.target.value)}
                          placeholder="Instructions for the AI..."
                        />
                      )}
                    </div>
                  ) : (
                    <div style={{ background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 10, padding: 12, display: "flex", flexDirection: "column", gap: 8 }}>
                      <strong style={{ fontSize: 12, color: "#0f3622" }}>College Outreach AI Context (Optional)</strong>
                      <textarea
                        style={{ ...inputStyle, minHeight: 68, background: "#fff" }}
                        value={additionalContext}
                        onChange={(e) => setAdditionalContext(e.target.value)}
                        placeholder="Extra outreach context / workshop details for the LLM..."
                      />
                      <textarea
                        style={{ ...inputStyle, minHeight: 54, background: "#fff" }}
                        value={formattingNotes}
                        onChange={(e) => setFormattingNotes(e.target.value)}
                        placeholder="Tone & formatting notes..."
                      />
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* RIGHT: LIVE PREVIEW PANE */}
          <div style={{ display: "flex", flexDirection: "column", minHeight: 0, background: "#eef2ef" }}>
            <div style={{ padding: "10px 16px", background: "#fff", borderBottom: "1px solid #dceae2", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <span style={{ fontSize: 12, fontWeight: 800, color: "#0f3622" }}>Live Preview</span>
                <button
                  type="button"
                  onClick={() => setPreviewDevice("desktop")}
                  style={{
                    background: previewDevice === "desktop" ? "#0f3622" : "#f0f7f3",
                    color: previewDevice === "desktop" ? "#fff" : "#3d6b4f",
                    border: "1px solid #cce0d4", borderRadius: 6, padding: "4px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer",
                  }}
                >
                  🖥 Desktop
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewDevice("mobile")}
                  style={{
                    background: previewDevice === "mobile" ? "#0f3622" : "#f0f7f3",
                    color: previewDevice === "mobile" ? "#fff" : "#3d6b4f",
                    border: "1px solid #cce0d4", borderRadius: 6, padding: "4px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer",
                  }}
                >
                  📱 Mobile (375px)
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowSampleEditor((v) => !v)}
                style={{ background: "#f0f7f3", color: "#1a5c38", border: "1px solid #cce0d4", borderRadius: 6, padding: "4px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}
              >
                {showSampleEditor ? "Hide Sample Data" : "✎ Sample Recipient"}
              </button>
            </div>

            {showSampleEditor && (
              <div style={{ padding: "10px 16px", background: "#fff", borderBottom: "1px solid #dceae2", display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
                {["name", "company", "email", "username", "password", "login_url"].map((k) => (
                  <div key={k}>
                    <label style={{ fontSize: 10, fontWeight: 700, color: "#6b9e7e" }}>{`{{${k}}}`}</label>
                    <input
                      style={{ ...inputStyle, padding: "4px 8px", fontSize: 11 }}
                      value={sampleVars[k] ?? ""}
                      onChange={(e) => setSampleVars((prev) => ({ ...prev, [k]: e.target.value }))}
                    />
                  </div>
                ))}
              </div>
            )}

            <div style={{ padding: "8px 16px", background: "#f8faf9", borderBottom: "1px solid #e2ede8", fontSize: 12, color: "#0f3622" }}>
              <strong>Subject:</strong> {livePreviewSubject || "(empty subject)"}
            </div>

            <div style={{ flex: 1, minHeight: 0, overflow: "auto", padding: 16, display: "flex", justifyContent: "center", alignItems: "flex-start" }}>
              <iframe
                title="Live HTML Email Preview"
                srcDoc={livePreviewHtml}
                sandbox=""
                style={{
                  width: previewDevice === "mobile" ? 375 : "100%",
                  height: "100%",
                  minHeight: 540,
                  border: previewDevice === "mobile" ? "8px solid #1e293b" : "1px solid #cbd5e1",
                  borderRadius: previewDevice === "mobile" ? 24 : 10,
                  background: "#fff",
                  transition: "width 0.2s ease",
                }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
