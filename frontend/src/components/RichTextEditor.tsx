"use client";

import { useEffect, useRef, useState } from "react";

const FONT_OPTIONS = [
  { value: "sans", label: "Segoe UI / Sans", css: "'Segoe UI', Arial, Helvetica, sans-serif" },
  { value: "arial", label: "Arial", css: "Arial, Helvetica, sans-serif" },
  { value: "georgia", label: "Georgia (Serif)", css: "Georgia, 'Times New Roman', serif" },
  { value: "verdana", label: "Verdana", css: "Verdana, Geneva, sans-serif" },
  { value: "trebuchet", label: "Trebuchet MS", css: "'Trebuchet MS', Arial, sans-serif" },
  { value: "mono", label: "Courier New", css: "'Courier New', Courier, monospace" },
];

const QUICK_VARS = ["name", "company", "email", "username", "password", "login_url"];

const toolBtnStyle: React.CSSProperties = {
  background: "#fff",
  border: "1px solid #cce0d4",
  borderRadius: 6,
  padding: "4px 8px",
  fontSize: 12,
  fontWeight: 600,
  color: "#0f3622",
  cursor: "pointer",
  lineHeight: 1.2,
};

export function RichTextEditor({
  value,
  onChange,
  fontFamily,
  fontSize,
  textColor,
  textAlign,
  onStyleChange,
  extraVariables = [],
}: {
  value: string;
  onChange: (html: string) => void;
  fontFamily: string;
  fontSize: number;
  textColor: string;
  textAlign: "left" | "center" | "right";
  onStyleChange: (patch: {
    font_family?: string;
    font_size?: number;
    text_color?: string;
    text_align?: "left" | "center" | "right";
  }) => void;
  extraVariables?: string[];
}) {
  const editorRef = useRef<HTMLDivElement>(null);
  const [sourceMode, setSourceMode] = useState(false);

  // Sync external preset/load changes without resetting cursor during typing
  useEffect(() => {
    if (!sourceMode && editorRef.current && editorRef.current.innerHTML !== value) {
      editorRef.current.innerHTML = value || "";
    }
  }, [value, sourceMode]);

  function exec(cmd: string, arg?: string) {
    editorRef.current?.focus();
    document.execCommand(cmd, false, arg);
    if (editorRef.current) {
      onChange(editorRef.current.innerHTML);
    }
  }

  function insertLink() {
    const raw = window.prompt("Enter link URL (https://..., mailto:..., or {{login_url}}):", "https://");
    if (!raw) return;
    const trimmed = raw.trim();
    const lower = trimmed.toLowerCase();
    if (lower.startsWith("javascript:") || lower.startsWith("vbscript:")) {
      alert("Unsafe link protocol blocked.");
      return;
    }
    exec("createLink", trimmed);
  }

  function insertVariable(varName: string) {
    const token = `{{${varName}}}`;
    if (sourceMode) {
      onChange(`${value}${token}`);
      return;
    }
    editorRef.current?.focus();
    document.execCommand("insertText", false, token);
    if (editorRef.current) {
      onChange(editorRef.current.innerHTML);
    }
  }

  const vars = Array.from(new Set([...QUICK_VARS, ...extraVariables]));

  return (
    <div style={{ border: "1.5px solid #cce0d4", borderRadius: 10, overflow: "hidden", background: "#fff" }}>
      {/* Toolbar Row 1: Typography & Formatting */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, padding: "8px 10px", background: "#f0f7f3", borderBottom: "1px solid #dceae2", alignItems: "center" }}>
        <select
          value={fontFamily}
          onChange={(e) => onStyleChange({ font_family: e.target.value })}
          title="Font family"
          style={{ ...toolBtnStyle, padding: "4px 6px" }}
        >
          {FONT_OPTIONS.map((f) => (
            <option key={f.value} value={f.value}>{f.label}</option>
          ))}
        </select>

        <select
          value={fontSize}
          onChange={(e) => onStyleChange({ font_size: Number(e.target.value) })}
          title="Font size"
          style={{ ...toolBtnStyle, padding: "4px 6px" }}
        >
          {[13, 14, 15, 16, 18, 20, 22].map((sz) => (
            <option key={sz} value={sz}>{sz}px</option>
          ))}
        </select>

        <label title="Default text color" style={{ ...toolBtnStyle, display: "inline-flex", alignItems: "center", gap: 4, padding: "3px 6px" }}>
          <span style={{ fontSize: 11 }}>A</span>
          <input
            type="color"
            value={textColor}
            onChange={(e) => onStyleChange({ text_color: e.target.value })}
            style={{ width: 18, height: 18, border: "none", padding: 0, background: "none", cursor: "pointer" }}
          />
        </label>

        <div style={{ width: 1, height: 18, background: "#cce0d4" }} />

        <button type="button" onClick={() => exec("bold")} title="Bold" style={{ ...toolBtnStyle, fontWeight: 800 }}>B</button>
        <button type="button" onClick={() => exec("italic")} title="Italic" style={{ ...toolBtnStyle, fontStyle: "italic" }}>I</button>
        <button type="button" onClick={() => exec("underline")} title="Underline" style={{ ...toolBtnStyle, textDecoration: "underline" }}>U</button>

        <div style={{ width: 1, height: 18, background: "#cce0d4" }} />

        <button type="button" onClick={() => exec("insertUnorderedList")} title="Bulleted list" style={toolBtnStyle}>• List</button>
        <button type="button" onClick={() => exec("insertOrderedList")} title="Numbered list" style={toolBtnStyle}>1. List</button>
        <button type="button" onClick={insertLink} title="Insert link" style={toolBtnStyle}>🔗 Link</button>

        <div style={{ width: 1, height: 18, background: "#cce0d4" }} />

        {(["left", "center", "right"] as const).map((al) => (
          <button
            key={al}
            type="button"
            onClick={() => {
              onStyleChange({ text_align: al });
              exec(al === "left" ? "justifyLeft" : al === "center" ? "justifyCenter" : "justifyRight");
            }}
            style={{
              ...toolBtnStyle,
              background: textAlign === al ? "#1a5c38" : "#fff",
              color: textAlign === al ? "#fff" : "#0f3622",
            }}
          >
            {al === "left" ? "⬅" : al === "center" ? "⬌" : "➡"}
          </button>
        ))}

        <button
          type="button"
          onClick={() => setSourceMode((m) => !m)}
          style={{
            ...toolBtnStyle,
            marginLeft: "auto",
            background: sourceMode ? "#0f3622" : "#fff",
            color: sourceMode ? "#fff" : "#0f3622",
          }}
        >
          {sourceMode ? "👁 Visual" : "</> HTML"}
        </button>
      </div>

      {/* Toolbar Row 2: Personalization Variable Chips */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 4, padding: "6px 10px", background: "#f8faf9", borderBottom: "1px solid #e6efe9", alignItems: "center" }}>
        <span style={{ fontSize: 10, fontWeight: 700, color: "#4a7a5c", textTransform: "uppercase", marginRight: 4 }}>Insert Variable:</span>
        {vars.map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => insertVariable(v)}
            style={{
              background: "#fff",
              border: "1px solid #cce0d4",
              borderRadius: 5,
              padding: "2px 7px",
              fontSize: 11,
              fontFamily: "monospace",
              color: "#1a5c38",
              cursor: "pointer",
            }}
          >
            +{`{{${v}}}`}
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            const custom = window.prompt("Variable name (letters/underscores, e.g. cohort):");
            if (custom?.trim()) insertVariable(custom.trim().toLowerCase().replace(/[^a-z0-9_]+/g, "_"));
          }}
          style={{
            background: "#e8f5ee",
            border: "1px solid #cce0d4",
            borderRadius: 5,
            padding: "2px 7px",
            fontSize: 11,
            fontWeight: 700,
            color: "#0f3622",
            cursor: "pointer",
          }}
        >
          + Custom
        </button>
      </div>

      {/* Editor Surface */}
      {sourceMode ? (
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          style={{
            width: "100%",
            minHeight: 260,
            padding: 14,
            border: "none",
            outline: "none",
            fontFamily: "monospace",
            fontSize: 12,
            lineHeight: 1.5,
            boxSizing: "border-box",
            resize: "vertical",
          }}
        />
      ) : (
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          onInput={(e) => onChange(e.currentTarget.innerHTML)}
          style={{
            minHeight: 260,
            maxHeight: 420,
            overflowY: "auto",
            padding: 16,
            outline: "none",
            fontFamily: FONT_OPTIONS.find((f) => f.value === fontFamily)?.css ?? FONT_OPTIONS[0].css,
            fontSize,
            color: textColor,
            textAlign,
            lineHeight: 1.6,
          }}
        />
      )}
    </div>
  );
}
