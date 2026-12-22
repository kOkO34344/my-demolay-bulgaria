/** One GoTrue email in the member's language: a code, never a link. */
import type { AuthEmailMessage } from '../_shared/core/authEmail.ts';
import type { Language } from '../_shared/core/locale.ts';
import { wrapEmail, type RenderedEmail } from '../_shared/core/render.ts';
import { renderSystem } from '../_shared/core/templates.ts';

/** `auth.email.otp_expiry` of supabase/config.jsonc (3600 s); a test keeps them equal. */
export const EMAIL_CODE_MINUTES = 60;

export function renderAuthEmail(message: AuthEmailMessage, language: Language): RenderedEmail {
  const text = renderSystem(message.template, language, { minutes: EMAIL_CODE_MINUTES });
  return wrapEmail({
    lang: language,
    subject: text.subject,
    preheader: text.preheader,
    paragraphs: [text.intro],
    code: { label: text.codeLabel, value: message.code },
    footer: [text.expires, text.ignore, text.footer],
  });
}
