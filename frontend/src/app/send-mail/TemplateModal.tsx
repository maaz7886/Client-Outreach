"use client";

import { api } from "@/lib/api";
import { BuilderSavePayload, EmailBuilderModal } from "@/components/EmailBuilder";
import { MailTemplate } from "./types";

export function TemplateModal({
  initial,
  onClose,
  onSaved,
}: {
  initial: MailTemplate | null;
  onClose: () => void;
  onSaved: (saved: MailTemplate) => void;
}) {
  async function handleSave(payload: BuilderSavePayload) {
    const body = {
      name: payload.name,
      category: payload.category || null,
      description: payload.description || null,
      template_type: payload.template_type,
      subject_template: payload.subject_template,
      body_template: initial?.body_template || payload.name,
      editor_config: payload.editor_config,
      use_llm: payload.use_llm,
      personalization_instructions: payload.personalization_instructions || null,
      footer_text: payload.editor_config.footer.company_name || null,
    };

    const saved = initial
      ? await api<MailTemplate>(`/api/send-mail/templates/${initial.id}`, {
          method: "PATCH",
          body: JSON.stringify(body),
        })
      : await api<MailTemplate>("/api/send-mail/templates", {
          method: "POST",
          body: JSON.stringify(body),
        });

    onSaved(saved);
  }

  return (
    <EmailBuilderModal
      title={initial ? `HTML Template Builder — ${initial.name}` : "Create HTML Email Template"}
      mode="send_mail"
      initialName={initial?.name ?? ""}
      initialCategory={initial?.category ?? "Onboarding"}
      initialDescription={initial?.description ?? ""}
      initialSubject={initial?.subject_template ?? "Welcome aboard, {{name}}!"}
      initialConfig={initial?.editor_config ?? null}
      initialUseLlm={initial?.use_llm ?? true}
      initialInstructions={
        initial?.personalization_instructions ??
        "Personalize the greeting and opening warmth for this recipient while keeping the structure and credentials intact."
      }
      onClose={onClose}
      onSave={handleSave}
    />
  );
}
