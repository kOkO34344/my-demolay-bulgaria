/**
 * The privacy contact and the youth-protection contact (M2i decision C5).
 *
 * The addresses are deployment configuration (VITE_LEGAL_PRIVACY_CONTACT, VITE_LEGAL_YOUTH_CONTACT),
 * never committed text: the legal files carry only the tokens {{privacy_contact}} and
 * {{youth_contact}}. An unset or malformed value gives `null`, and the renderer then shows the
 * fallback sentence ("the contact in the privacy notice"). `npm run check:legal -- --env` fails the
 * production build check in that case.
 */

export interface LegalContacts {
  /** A validated bare e-mail address, or null. */
  privacy: string | null;
  youth: string | null;
}

export type ContactEnv = Record<string, unknown>;

// A conservative address: one "@", a dotted host, no quotes, spaces, "?", "#" or angle brackets,
// so that the value can only ever build a plain `mailto:` link.
const ADDRESS =
  /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/;

/** The address when the value is well formed, otherwise null. */
export function parseContactAddress(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const address = value.trim();
  if (address.length === 0 || address.length > 254) return null;
  return ADDRESS.test(address) ? address : null;
}

function isUnset(value: unknown): boolean {
  return (
    value === undefined || value === null || (typeof value === 'string' && value.trim() === '')
  );
}

/** Reads the two contacts. The youth contact falls back to the privacy contact when it is unset. */
export function readLegalContacts(env: ContactEnv = import.meta.env): LegalContacts {
  const privacy = parseContactAddress(env.VITE_LEGAL_PRIVACY_CONTACT);
  const youthRaw = env.VITE_LEGAL_YOUTH_CONTACT;
  const youth = isUnset(youthRaw) ? privacy : parseContactAddress(youthRaw);
  return { privacy, youth };
}

/** True for the placeholder values in `.env.example` (any address on an `.invalid` host). */
export function isExampleContact(address: string): boolean {
  return /@example\.invalid$/i.test(address);
}
