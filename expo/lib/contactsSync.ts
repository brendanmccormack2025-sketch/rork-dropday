/**
 * Contacts matching, the pure parts (no native import): is the native module there, what to send, when to re-sync.
 * Only phone numbers and email addresses are ever read from contacts for matching: no names, nothing else. Erasable TypeScript only (Node tests).
 */
import { normalizeE164 } from "./phone.ts";

/** Contacts are re-synced on app open at most this often. */
export const CONTACTS_RESYNC_MS = 7 * 24 * 60 * 60 * 1000;
/** The server keeps at most this many numbers (and as many email addresses) per user. */
export const MAX_CONTACT_NUMBERS = 10000;

/** Current builds (before 1.0.5) have no ExpoContacts native module: the contacts option is then hidden. */
export function contactsAvailable(getNativeModule: () => unknown): boolean {
  try {
    return !!getNativeModule();
  } catch {
    return false;
  }
}

/**
 * A short fingerprint of what would be uploaded (numbers + emails, order ignored): contacts are read on every app open and
 * uploaded only when it changed (or a week passed), so someone added to your contacts counts right away.
 */
export function contactsFingerprint(numbers: string[], emails: string[]): string {
  const text = [...numbers].sort().join(",") + "|" + [...emails].sort().join(",");
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${numbers.length}.${emails.length}.${h.toString(16)}`;
}

export function shouldResync(lastSyncedMs: number | null | undefined, nowMs: number): boolean {
  if (lastSyncedMs == null || !Number.isFinite(lastSyncedMs)) return true;
  return nowMs - lastSyncedMs >= CONTACTS_RESYNC_MS;
}

export type ContactLike = {
  phoneNumbers?: Array<{ number?: string | null; digits?: string | null }> | null;
  emails?: Array<{ email?: string | null; address?: string | null }> | null;
};

/** Unique E.164 numbers from contacts. Reads phoneNumbers only; everything else on a contact is ignored. */
export function collectNumbers(contacts: ContactLike[], region: string | null): string[] {
  const out = new Set<string>();
  for (const c of contacts) {
    for (const p of c.phoneNumbers ?? []) {
      const n = normalizeE164(p.number ?? p.digits ?? null, region);
      if (n) out.add(n);
      if (out.size >= MAX_CONTACT_NUMBERS) return [...out];
    }
  }
  return [...out];
}

/** Unique lower-case email addresses from contacts (matched server-side after hashing; relay addresses simply never match). */
export function collectEmails(contacts: ContactLike[]): string[] {
  const out = new Set<string>();
  for (const c of contacts) {
    for (const e of c.emails ?? []) {
      const v = (e.email ?? e.address ?? "").trim().toLowerCase();
      if (v.length >= 5 && v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) out.add(v);
      if (out.size >= MAX_CONTACT_NUMBERS) return [...out];
    }
  }
  return [...out];
}
