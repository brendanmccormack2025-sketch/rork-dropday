/**
 * Phone sign-up / sign-in with a text code (Supabase Phone auth, Twilio Verify). Pure helpers; erasable TypeScript only so the
 * Node tests can run them. The screens: app/(auth)/sign-up.tsx, app/(auth)/sign-in.tsx, app/verify-phone.tsx.
 */
import { normalizeE164 } from "./phone.ts";

export const CODE_LENGTH = 6;
/** A new code can be asked for after this long. */
export const RESEND_AFTER_S = 30;

/** What the person typed -> +E.164, using the phone's region for numbers typed without a country code. */
export function phoneForAuth(raw: string, region: string | null): string | null {
  return normalizeE164(raw, region ?? "US");
}

/** Only digits, at most CODE_LENGTH (paste and SMS autofill included). */
export function cleanCode(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, CODE_LENGTH);
}

/** "+14155550123" -> "+1 415 555 0123" (US/Canada), otherwise the number as is. */
export function displayPhone(e164: string): string {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  return m ? `+1 ${m[1]} ${m[2]} ${m[3]}` : e164;
}

/** A signed-in account that still has to verify a number (older email accounts). */
export function needsPhoneVerification(user: { phone?: string | null; phone_confirmed_at?: string | null } | null | undefined): boolean {
  if (!user) return false;
  return !(user.phone && user.phone.length > 0 && user.phone_confirmed_at);
}

/** The person-facing message for an auth error (never the raw server text). */
export function phoneAuthError(message: string | null | undefined, step: "send" | "verify"): string {
  const m = (message ?? "").toLowerCase();
  if (/database error saving new user|duplicate key|username/.test(m)) return "That username is taken. Try another.";
  if (/sign up with your phone/.test(m)) return "Create your account with your phone number.";
  if (/signups? not allowed|user not found/.test(m)) return "There's no account with this number yet. Create one instead.";
  if (/already (been )?registered|already exists|phone.*taken|already in use/.test(m)) return "This number already has a Tryal account. Sign in with it instead.";
  if (/expired|invalid|token/.test(m) && step === "verify") return "That code didn't work. Check it, or ask for a new one.";
  if (/rate|too many|seconds/.test(m)) return "Too many tries. Wait a minute and try again.";
  if (/invalid.*phone|phone.*invalid/.test(m)) return "Enter a full phone number, including the area code.";
  if (/sms|provider|twilio/.test(m)) return "We couldn't send the text right now. Try again in a moment.";
  return step === "send" ? "We couldn't send the code. Check the number and try again." : "That code didn't work. Try again.";
}
