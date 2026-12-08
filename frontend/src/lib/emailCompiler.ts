export type EmailTemplateType = "simple_text" | "professional_document" | "branded_marketing";

export type HeaderConfig = {
  enabled: boolean;
  style: string;
  show_top_bar: boolean;
  top_bar_bg_color: string;
  top_bar_text_color: string;
  top_bar_left_text: string;
  top_bar_center_text: string;
  top_bar_right_text: string;
  top_bar_right_url: string;
  logo_url: string;
  logo_alt: string;
  logo_width: number;
  logo_align: "left" | "center" | "right";
  banner_url: string;
  banner_alt: string;
  banner_link_url: string;
  hero_enabled: boolean;
  hero_bg_color: string;
  hero_text_color: string;
  hero_badge_text: string;
  hero_badge_bg_color: string;
  hero_badge_text_color: string;
  show_hero_badge: boolean;
  heading: string;
  heading_size: number;
  subtitle: string;
  subtitle_size: number;
  hero_cta_enabled: boolean;
  hero_cta_text: string;
  hero_cta_url: string;
  hero_cta_bg_color: string;
  hero_cta_text_color: string;
  hero_cta_border_color: string;
};

export type CtaConfig = {
  enabled: boolean;
  text: string;
  url: string;
  bg_color: string;
  text_color: string;
  border_color: string;
  align: "left" | "center" | "right";
  border_radius: number;
};

export type FooterConfig = {
  enabled: boolean;
  bg_color: string;
  text_color: string;
  company_name: string;
  company_address: string;
  promo_title: string;
  promo_text: string;
  social_links_text: string;
  show_unsubscribe: boolean;
  unsubscribe_text: string;
  unsubscribe_url: string;
};

export type EditorConfig = {
  template_type: EmailTemplateType;
  outer_bg_color: string;
  card_bg_color: string;
  card_border_color: string;
  font_family: string;
  font_size: number;
  text_color: string;
  text_align: "left" | "center" | "right";
  link_color: string;
  header: HeaderConfig;
  body_html: string;
  cta: CtaConfig;
  footer: FooterConfig;
};

export const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

const FONT_STACKS: Record<string, string> = {
  sans: "'Segoe UI', Arial, Helvetica, sans-serif",
  arial: "Arial, Helvetica, sans-serif",
  georgia: "Georgia, 'Times New Roman', Times, serif",
  verdana: "Verdana, Geneva, sans-serif",
  trebuchet: "'Trebuchet MS', Arial, Helvetica, sans-serif",
  mono: "'Courier New', Courier, monospace",
};

export function resolveAssetUrl(url: string | null | undefined): string {
  const u = (url ?? "").trim();
  if (!u) return "";
  if (u.startsWith("/assets/")) return `${API_BASE}${u}`;
  return u;
}

export function resolveHtmlAssetsForPreview(html: string): string {
  if (!html) return "";
  return html.replaceAll('src="/assets/', `src="${API_BASE}/assets/`);
}

function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function safeUrl(url: string | undefined): string {
  const u = (url ?? "").trim();
  if (!u) return "";
  const lower = u.toLowerCase();
  if (lower.startsWith("javascript:") || lower.startsWith("vbscript:") || lower.startsWith("data:text")) {
    return "#";
  }
  return u;
}

export function substitutePreviewVariables(text: string, vars: Record<string, string>): string {
  if (!text) return "";
  const normVars: Record<string, string> = {};
  for (const [k, v] of Object.entries(vars)) {
    normVars[k.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")] = v;
  }
  return text
    .replace(/\{\{\s*([a-zA-Z0-9_ .-]+?)\s*\}\}/g, (full, key) => {
      const k = String(key).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
      return normVars[k] ?? full;
    })
    .replace(/\[([A-Za-z][A-Za-z0-9_ .-]{0,40})\]/g, (full, key) => {
      const k = String(key).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
      return normVars[k] ?? full;
    });
}

function styleBodyForPreview(
  bodyHtml: string,
  fontStack: string,
  fontSize: number,
  textColor: string,
  textAlign: string,
  linkColor: string,
): string {
  const pStyle = `margin:0 0 14px 0;font-family:${fontStack};font-size:${fontSize}px;line-height:1.65;color:${textColor};text-align:${textAlign};`;
  const apply = (html: string, tag: string, css: string) =>
    html.replace(new RegExp(`<${tag}(\\s+[^>]*)?>`, "gi"), (_m, attrs = "") => {
      const sm = /style="([^"]*)"/i.exec(attrs);
      if (sm) {
        return `<${tag}${attrs.replace(/style="([^"]*)"/i, `style="${css}${sm[1]}"`)}>`;
      }
      return `<${tag} style="${css}"${attrs}>`;
    });

  let out = bodyHtml || "";
  out = apply(out, "p", pStyle);
  out = apply(out, "div", `margin:0 0 10px 0;font-family:${fontStack};font-size:${fontSize}px;line-height:1.65;color:${textColor};`);
  out = apply(out, "ul", `margin:6px 0 16px 0;padding-left:22px;font-family:${fontStack};font-size:${fontSize}px;color:${textColor};`);
  out = apply(out, "ol", `margin:6px 0 16px 0;padding-left:22px;font-family:${fontStack};font-size:${fontSize}px;color:${textColor};`);
  out = apply(out, "li", `margin:0 0 6px 0;line-height:1.6;font-family:${fontStack};font-size:${fontSize}px;color:${textColor};`);
  out = apply(out, "a", `color:${linkColor};text-decoration:underline;`);
  return out;
}

export function compileEmailHtmlClient(
  cfg: EditorConfig,
  sampleVars: Record<string, string>,
): string {
  const fontStack = FONT_STACKS[cfg.font_family] ?? FONT_STACKS.sans;
  const fontSize = Math.max(12, Math.min(26, Number(cfg.font_size) || 15));
  const h = cfg.header;
  const f = cfg.footer;
  const cta = cfg.cta;

  const headerRows: string[] = [];
  if (h.enabled) {
    if (h.show_top_bar) {
      const logoUrl = resolveAssetUrl(safeUrl(h.logo_url));
      const leftHtml = logoUrl
        ? `<img src="${escapeHtml(logoUrl)}" alt="${escapeHtml(h.logo_alt || "Logo")}" width="${Math.min(160, Math.max(40, h.logo_width || 110))}" style="display:block;height:auto;max-height:36px;border:0;" />`
        : `<span style="font-family:${fontStack};font-size:17px;font-weight:800;color:${escapeHtml(h.top_bar_text_color)};">${escapeHtml(h.top_bar_left_text)}</span>`;
      const rightUrl = safeUrl(h.top_bar_right_url);
      const rightHtml =
        rightUrl && h.top_bar_right_text
          ? `<a href="${escapeHtml(rightUrl)}" target="_blank" style="color:${escapeHtml(h.top_bar_text_color)};font-family:${fontStack};font-size:11px;font-weight:700;text-decoration:underline;">${escapeHtml(h.top_bar_right_text)}</a>`
          : `<span style="color:${escapeHtml(h.top_bar_text_color)};font-family:${fontStack};font-size:11px;font-weight:600;">${escapeHtml(h.top_bar_right_text)}</span>`;
      headerRows.push(
        `<tr><td bgcolor="${escapeHtml(h.top_bar_bg_color)}" style="background-color:${escapeHtml(h.top_bar_bg_color)};padding:12px 24px;border-bottom:1px solid rgba(255,255,255,0.18);">` +
          `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>` +
          `<td align="left" valign="middle" width="35%">${leftHtml}</td>` +
          `<td align="center" valign="middle" width="35%" style="font-family:${fontStack};font-size:12px;font-weight:600;color:${escapeHtml(h.top_bar_text_color)};letter-spacing:0.08em;">${escapeHtml(h.top_bar_center_text)}</td>` +
          `<td align="right" valign="middle" width="30%">${rightHtml}</td>` +
          `</tr></table></td></tr>`,
      );
    }

    const bannerUrl = resolveAssetUrl(safeUrl(h.banner_url));
    if (bannerUrl) {
      let img = `<img src="${escapeHtml(bannerUrl)}" alt="${escapeHtml(h.banner_alt || "Banner")}" width="600" style="display:block;width:100%;max-width:600px;height:auto;border:0;" />`;
      const link = safeUrl(h.banner_link_url);
      if (link) img = `<a href="${escapeHtml(link)}" target="_blank" style="text-decoration:none;">${img}</a>`;
      headerRows.push(`<tr><td align="center" style="padding:0;background-color:${escapeHtml(h.hero_bg_color)};">${img}</td></tr>`);
    }

    if (h.hero_enabled) {
      const logoUrl = !h.show_top_bar ? resolveAssetUrl(safeUrl(h.logo_url)) : "";
      const lw = Math.min(220, Math.max(40, h.logo_width || 130));
      const logoRow = logoUrl
        ? `<tr><td align="${h.logo_align}" style="padding-bottom:12px;"><img src="${escapeHtml(logoUrl)}" alt="${escapeHtml(h.logo_alt || "Logo")}" width="${lw}" style="display:inline-block;width:${lw}px;max-width:100%;height:auto;border:0;" /></td></tr>`
        : "";
      const badgeRow =
        h.show_hero_badge && h.hero_badge_text.trim()
          ? `<tr><td align="center" style="padding-bottom:16px;"><table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td align="center" valign="middle" width="76" height="76" style="width:76px;height:76px;background-color:${escapeHtml(h.hero_badge_bg_color)};border-radius:50%;font-family:${fontStack};font-size:26px;font-weight:800;color:${escapeHtml(h.hero_badge_text_color)};">${escapeHtml(h.hero_badge_text)}</td></tr></table></td></tr>`
          : "";
      const headingRow = h.heading
        ? `<tr><td align="center" style="font-family:${fontStack};font-size:${h.heading_size}px;font-weight:300;letter-spacing:0.06em;line-height:1.2;color:${escapeHtml(h.hero_text_color)};padding-bottom:6px;">${escapeHtml(h.heading)}</td></tr>`
        : "";
      const subRow = h.subtitle
        ? `<tr><td align="center" style="font-family:${fontStack};font-size:${h.subtitle_size}px;font-style:italic;line-height:1.45;color:${escapeHtml(h.hero_text_color)};opacity:0.92;padding-bottom:12px;">${escapeHtml(h.subtitle)}</td></tr>`
        : "";
      const heroCtaRow =
        h.hero_cta_enabled && h.hero_cta_text.trim()
          ? `<tr><td align="center" style="padding-top:6px;"><table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td align="center" style="background-color:${escapeHtml(h.hero_cta_bg_color)};border:1.5px solid ${escapeHtml(h.hero_cta_border_color)};border-radius:4px;"><a href="${escapeHtml(safeUrl(h.hero_cta_url) || "#")}" target="_blank" style="display:inline-block;padding:10px 24px;font-family:${fontStack};font-size:12px;font-weight:700;letter-spacing:0.06em;color:${escapeHtml(h.hero_cta_text_color)};text-decoration:none;">${escapeHtml(h.hero_cta_text)}</a></td></tr></table></td></tr>`
          : "";
      const padY = cfg.template_type === "branded_marketing" ? 34 : 26;
      headerRows.push(
        `<tr><td bgcolor="${escapeHtml(h.hero_bg_color)}" style="background-color:${escapeHtml(h.hero_bg_color)};padding:${padY}px 28px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">${logoRow}${badgeRow}${headingRow}${subRow}${heroCtaRow}</table></td></tr>`,
      );
    }
  }

  const styledBody = styleBodyForPreview(
    cfg.body_html,
    fontStack,
    fontSize,
    cfg.text_color,
    cfg.text_align,
    cfg.link_color,
  );

  const bodyCta =
    cta.enabled && cta.text.trim()
      ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:16px;"><tr><td align="${cta.align}" style="padding:8px 0;"><table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td align="center" style="background-color:${escapeHtml(cta.bg_color)};border:1.5px solid ${escapeHtml(cta.border_color)};border-radius:${cta.border_radius}px;"><a href="${escapeHtml(safeUrl(cta.url) || "#")}" target="_blank" style="display:inline-block;padding:12px 26px;font-family:${fontStack};font-size:13px;font-weight:700;letter-spacing:0.05em;color:${escapeHtml(cta.text_color)};text-decoration:none;">${escapeHtml(cta.text)}</a></td></tr></table></td></tr></table>`
      : "";

  let footerRow = "";
  if (f.enabled) {
    const unsubHtml = f.show_unsubscribe
      ? `<div style="margin-top:8px;"><a href="${escapeHtml(safeUrl(f.unsubscribe_url) || "#unsubscribe")}" target="_blank" style="color:${escapeHtml(f.text_color)};text-decoration:underline;font-family:${fontStack};font-size:11px;">${escapeHtml(f.unsubscribe_text || "Unsubscribe")}</a></div>`
      : "";
    if (cfg.template_type === "branded_marketing" && (f.promo_title || f.social_links_text)) {
      footerRow =
        `<tr><td bgcolor="${escapeHtml(f.bg_color)}" style="background-color:${escapeHtml(f.bg_color)};padding:18px 28px;border-top:1px solid #e5e7eb;">` +
        `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>` +
        `<td align="left" valign="top" width="55%" style="font-family:${fontStack};font-size:11px;line-height:1.5;color:${escapeHtml(f.text_color)};">` +
        `${f.promo_title ? `<div style="font-weight:700;color:#0f3622;margin-bottom:2px;">${escapeHtml(f.promo_title)}</div>` : ""}` +
        `${f.promo_text ? `<div>${escapeHtml(f.promo_text)}</div>` : ""}` +
        `<div>${escapeHtml(f.company_name)}${f.company_address ? ` · ${escapeHtml(f.company_address)}` : ""}</div></td>` +
        `<td align="right" valign="top" width="45%" style="font-family:${fontStack};font-size:11px;line-height:1.5;color:${escapeHtml(f.text_color)};">` +
        `${f.social_links_text ? `<div>${escapeHtml(f.social_links_text)}</div>` : ""}${unsubHtml}</td>` +
        `</tr></table></td></tr>`;
    } else {
      const line = [f.company_name, f.company_address].filter(Boolean).map(escapeHtml).join(" · ");
      footerRow =
        `<tr><td bgcolor="${escapeHtml(f.bg_color)}" align="center" style="background-color:${escapeHtml(f.bg_color)};padding:16px 28px;border-top:${cfg.template_type !== "simple_text" ? "1px solid #e5e7eb" : "none"};font-family:${fontStack};font-size:11px;line-height:1.5;color:${escapeHtml(f.text_color)};">` +
        `${line ? `<div>${line}</div>` : ""}${unsubHtml}</td></tr>`;
    }
  }

  const cardBorderCss =
    cfg.template_type !== "simple_text"
      ? `border:1px solid ${escapeHtml(cfg.card_border_color)};border-radius:8px;overflow:hidden;`
      : "";
  const bodyPad = cfg.template_type !== "simple_text" ? "32px 32px 26px 32px" : "24px 20px";

  const rawHtml =
    `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>` +
    `<body style="margin:0;padding:0;background-color:${escapeHtml(cfg.outer_bg_color)};font-family:${fontStack};">` +
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:${escapeHtml(cfg.outer_bg_color)};padding:20px 10px;">` +
    `<tr><td align="center">` +
    `<table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background-color:${escapeHtml(cfg.card_bg_color)};${cardBorderCss}">` +
    `${headerRows.join("")}` +
    `<tr><td style="padding:${bodyPad};font-family:${fontStack};font-size:${fontSize}px;line-height:1.65;color:${escapeHtml(cfg.text_color)};text-align:${cfg.text_align};">${styledBody}${bodyCta}</td></tr>` +
    `${footerRow}` +
    `</table></td></tr></table></body></html>`;

  return substitutePreviewVariables(rawHtml, sampleVars);
}
