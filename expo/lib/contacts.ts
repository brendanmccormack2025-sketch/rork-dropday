/**
 * Contacts matching (build in silence). The native module (expo-contacts) ships in build 1.0.5; builds before that
 * have no ExpoContacts module, so everything here checks for it at runtime and quietly does nothing without it.
 * Only phone numbers and email addresses are read (no names), normalised on the phone, and sent over TLS to RPCs that
 * hash them (HMAC with a server-side pepper). Raw numbers and addresses are never stored or logged. The app works fully if contacts are denied.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { requireOptionalNativeModule } from "expo";

import { supabase } from "@/lib/supabase";
import { collectEmails, collectNumbers, contactsAvailable, contactsFingerprint, shouldResync } from "@/lib/contactsSync";
import { regionFromLocale } from "@/lib/phone";

type ContactsModule = {
  requestPermissionsAsync: () => Promise<{ granted: boolean }>;
  getPermissionsAsync: () => Promise<{ granted: boolean; canAskAgain?: boolean; accessPrivileges?: "all" | "limited" | "none" }>;
  /** iOS 18+: with limited access, lets the person add more contacts to what Tryal can see. */
  presentAccessPickerAsync?: () => Promise<string[]>;
  getContactsAsync: (o: { fields: string[]; pageSize: number; pageOffset: number }) => Promise<{
    data: Array<{ id?: string; name?: string; phoneNumbers?: Array<{ number?: string; digits?: string }>; emails?: Array<{ email?: string }> }>;
    hasNextPage: boolean;
  }>;
  Fields: { PhoneNumbers: string; Emails?: string; Name?: string };
};

export function isContactsAvailable(): boolean {
  return contactsAvailable(() => requireOptionalNativeModule("ExpoContacts"));
}

function loadModule(): ContactsModule | null {
  if (!isContactsAvailable()) return null;
  try {
    // required lazily: importing the JS module without its native module throws
    return require("expo-contacts/legacy") as ContactsModule;
  } catch {
    return null;
  }
}

export function deviceRegion(): string | null {
  try {
    return regionFromLocale(Intl.DateTimeFormat().resolvedOptions().locale);
  } catch {
    return null;
  }
}

const keyOf = (userId: string) => `contacts_synced_at:${userId}`;
const enabledKey = (userId: string) => `contacts_enabled:${userId}`;
const fingerprintKey = (userId: string) => `contacts_fp:${userId}`;

async function readAllNumbers(mod: ContactsModule): Promise<{ numbers: string[]; emails: string[] }> {
  const region = deviceRegion();
  const all = new Set<string>();
  const mails = new Set<string>();
  let offset = 0;
  for (let page = 0; page < 200; page++) {
    const res = await mod.getContactsAsync({ fields: [mod.Fields.PhoneNumbers, mod.Fields.Emails ?? "emails"], pageSize: 500, pageOffset: offset });
    for (const n of collectNumbers(res.data, region)) all.add(n);
    for (const e of collectEmails(res.data)) mails.add(e);
    if (!res.hasNextPage) break;
    offset += 500;
  }
  return { numbers: [...all], emails: [...mails] };
}

async function upload(userId: string, mod: ContactsModule, read?: { numbers: string[]; emails: string[] }): Promise<boolean> {
  const { numbers, emails } = read ?? (await readAllNumbers(mod));
  const { error } = await supabase.rpc("sync_my_contacts", { p_numbers: numbers });
  if (error) return false;
  // email matching is best effort: a server without it yet must not break the phone-number sync
  await supabase.rpc("sync_my_contact_emails", { p_emails: emails });
  await supabase.rpc("set_my_email_hash");
  await AsyncStorage.setItem(keyOf(userId), String(Date.now()));
  await AsyncStorage.setItem(fingerprintKey(userId), contactsFingerprint(numbers, emails));
  return true;
}

/** Explainer accepted: asks the system for permission, then syncs. Returns "granted" | "denied" | "unavailable". */
export async function enableContacts(userId: string): Promise<"granted" | "denied" | "unavailable"> {
  const mod = loadModule();
  if (!mod) return "unavailable";
  const perm = await mod.requestPermissionsAsync();
  if (!perm.granted) return "denied";
  await AsyncStorage.setItem(enabledKey(userId), "1");
  await upload(userId, mod);
  return "granted";
}

/**
 * On every app open (only if the user turned it on and permission is still granted): contacts are read on the phone and
 * uploaded when they changed since the last upload, or a week passed. Someone just added to your contacts counts at once.
 */
export async function syncContactsIfDue(userId: string): Promise<void> {
  try {
    const mod = loadModule();
    if (!mod) return;
    if ((await AsyncStorage.getItem(enabledKey(userId))) !== "1") return;
    const perm = await mod.getPermissionsAsync();
    if (!perm.granted) return;
    const read = await readAllNumbers(mod);
    const last = Number(await AsyncStorage.getItem(keyOf(userId)));
    const changed = (await AsyncStorage.getItem(fingerprintKey(userId))) !== contactsFingerprint(read.numbers, read.emails);
    if (!changed && !shouldResync(Number.isFinite(last) && last > 0 ? last : null, Date.now())) return;
    await upload(userId, mod, read);
  } catch {
    // never blocks the app
  }
}

export async function removeContactsData(userId: string): Promise<boolean> {
  const { error } = await supabase.rpc("remove_my_contacts");
  await AsyncStorage.multiRemove([keyOf(userId), enabledKey(userId), fingerprintKey(userId)]).catch(() => {});
  return !error;
}

export async function isContactsEnabled(userId: string): Promise<boolean> {
  return (await AsyncStorage.getItem(enabledKey(userId))) === "1";
}

export type InviteContact = { id: string; name: string; number: string };

/**
 * What Tryal can read right now: every contact, only the ones the person picked (iOS limited access), none (refused in iOS
 * Settings), or the person has not turned it on. If access is taken away later, the hashes already uploaded are KEPT: they
 * are what keeps your posts away from the people you know ("Remove my contacts data" deletes them).
 */
export type ContactsAccess = "all" | "limited" | "denied" | "off" | "unavailable";

export async function contactsAccess(userId: string): Promise<ContactsAccess> {
  const mod = loadModule();
  if (!mod) return "unavailable";
  try {
    const perm = await mod.getPermissionsAsync();
    if (!perm.granted) return perm.canAskAgain === false || perm.accessPrivileges === "none" ? "denied" : "off";
    if ((await AsyncStorage.getItem(enabledKey(userId))) !== "1") return "off";
    return perm.accessPrivileges === "limited" ? "limited" : "all";
  } catch {
    return "unavailable";
  }
}

/** Limited access: iOS's picker to add contacts, then the new set is checked at once. */
export async function chooseMoreContacts(userId: string): Promise<boolean> {
  const mod = loadModule();
  if (!mod?.presentAccessPickerAsync) return false;
  try {
    await mod.presentAccessPickerAsync();
    return await upload(userId, mod);
  } catch {
    return false;
  }
}


/**
 * The names and numbers the "Invite" list shows: read on the phone when the person taps "Choose from contacts", kept in
 * memory only and never uploaded (this is not the contacts sync above). Asks the system for permission; a person who says no
 * still has the invite link and username search.
 */
export async function listContactsToInvite(): Promise<{ status: "ok" | "denied" | "unavailable"; contacts: InviteContact[] }> {
  const mod = loadModule();
  if (!mod) return { status: "unavailable", contacts: [] };
  const perm = await mod.requestPermissionsAsync();
  if (!perm.granted) return { status: "denied", contacts: [] };
  const region = deviceRegion();
  const out: InviteContact[] = [];
  let offset = 0;
  for (let page = 0; page < 20; page++) {
    const res = await mod.getContactsAsync({ fields: [mod.Fields.PhoneNumbers, mod.Fields.Name ?? "name"], pageSize: 500, pageOffset: offset });
    for (const c of res.data) {
      const number = collectNumbers([c], region)[0];
      if (number && c.name) out.push({ id: c.id ?? `${c.name}:${number}`, name: c.name, number });
    }
    if (!res.hasNextPage) break;
    offset += 500;
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return { status: "ok", contacts: out };
}

