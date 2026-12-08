import type { EditorConfig, EmailTemplateType } from "@/lib/emailCompiler";

export type MailTemplate = {
  id: number;
  name: string;
  category: string | null;
  description: string | null;
  template_type: EmailTemplateType;
  subject_template: string;
  body_template: string;
  html_content: string | null;
  editor_config: EditorConfig | null;
  personalization_instructions: string | null;
  use_llm: boolean;
  footer_text: string | null;
  variables: string[];
  has_banner: boolean;
  banner_filename: string | null;
  banner_mime_type: string | null;
  banner_size: number | null;
  banner_alt: string | null;
  banner_link_url: string | null;
};

export type SenderProfileOption = {
  id: number;
  name: string;
  display_name: string;
  email_address: string;
  enabled: boolean;
};

export type DefaultSenderOption = {
  display_name: string;
  email_address: string;
  configured: boolean;
  label: string;
};

export type BatchAttachment = {
  id: number;
  filename: string;
  original_filename: string;
  mime_type: string;
  size: number;
  uploaded_at: string;
};

export type RecipientDraft = {
  id: number;
  batch_id: number;
  recipient_name: string | null;
  recipient_email: string;
  variables: Record<string, string>;
  subject: string | null;
  body_text: string | null;
  body_html: string | null;
  validation_report: { ok: boolean; errors: string[]; warnings: string[] } | null;
  status: "PENDING" | "DRAFT" | "APPROVED" | "REJECTED" | "SENT" | "FAILED" | "SUPPRESSED";
  approved_at: string | null;
  provider_message_id: string | null;
  error: string | null;
  sent_at: string | null;
};

export type MailBatchSummary = {
  id: number;
  name: string;
  template_id: number | null;
  template_name: string | null;
  sender_profile_id: number | null;
  from_name: string | null;
  from_email: string | null;
  extra_instructions: string | null;
  status: string;
  total_recipients: number;
  drafted_count: number;
  approved_count: number;
  sent_count: number;
  failed_count: number;
  created_at: string;
  updated_at: string;
};

export type MailBatchDetail = MailBatchSummary & {
  template: MailTemplate | null;
  recipients: RecipientDraft[];
  attachments: BatchAttachment[];
  quota: {
    remaining: number;
    daily_cap: number;
    hourly_cap: number;
  };
};

export const inputStyle: React.CSSProperties = {
  border: "1.5px solid #cce0d4",
  borderRadius: 8,
  padding: "8px 12px",
  fontSize: 13,
  color: "#0f1a14",
  background: "#f8faf9",
  outline: "none",
  width: "100%",
  boxSizing: "border-box",
};

export const cardStyle: React.CSSProperties = {
  background: "#fff",
  borderRadius: 14,
  border: "1px solid #dceae2",
  padding: 20,
  boxShadow: "0 2px 8px rgba(15,54,34,0.04)",
};

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
