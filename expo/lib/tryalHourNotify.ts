/**
 * Tryal Hour notifications, scheduled on the phone itself: one repeating local notification at 8 PM in the phone's own
 * time zone (it follows the phone when it changes zones), and one "results are in" at 9:05 PM on a night the person
 * posted. Fixed identifiers, so scheduling again replaces instead of duplicating. Off = nothing scheduled.
 * expo-notifications is loaded lazily and every call is guarded, like lib/push.ts.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";

import { TRYAL_HOUR_MINUTES, TRYAL_HOUR_NOTIFICATION, TRYAL_HOUR_RESULTS_NOTIFICATION, TRYAL_HOUR_START } from "@/lib/tryalHour";

type NotificationsModule = typeof import("expo-notifications");
function load(): NotificationsModule | null {
  try {
    return require("expo-notifications") as NotificationsModule;
  } catch {
    return null;
  }
}

const PREF_KEY = "tryal:tryalHourNotify";
export const DAILY_ID = "tryal-hour-daily";
export const RESULTS_ID = "tryal-hour-results";

/** On unless the person turned it off. */
export async function getTryalHourNotify(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(PREF_KEY)) !== "0";
  } catch {
    return true;
  }
}

export async function setTryalHourNotify(on: boolean): Promise<void> {
  await AsyncStorage.setItem(PREF_KEY, on ? "1" : "0").catch(() => {});
  await syncTryalHourNotification();
}

/**
 * Makes the phone's schedule match the setting: the 8 PM reminder when on and notifications are allowed, nothing when
 * off. Safe to call on every app start.
 */
export async function syncTryalHourNotification(): Promise<void> {
  try {
    if (Platform.OS === "web") return;
    const N = load();
    if (!N) return;
    await N.cancelScheduledNotificationAsync(DAILY_ID).catch(() => {});
    if (!(await getTryalHourNotify())) {
      await N.cancelScheduledNotificationAsync(RESULTS_ID).catch(() => {});
      return;
    }
    const perm = await N.getPermissionsAsync();
    if (!perm.granted) return;
    await N.scheduleNotificationAsync({
      identifier: DAILY_ID,
      content: { title: TRYAL_HOUR_NOTIFICATION.title, body: TRYAL_HOUR_NOTIFICATION.body, data: { route: "/", kind: "tryal_hour" } },
      trigger: { type: N.SchedulableTriggerInputTypes.DAILY, hour: TRYAL_HOUR_START, minute: 0 },
    });
  } catch {
    // no notifications on this device: Tryal Hour still shows in the app
  }
}

/** After posting during Tryal Hour: "results are in" at 9:05 PM tonight (once; posting again just keeps it). */
export async function scheduleTryalHourResults(now: Date = new Date()): Promise<void> {
  try {
    if (Platform.OS === "web") return;
    const N = load();
    if (!N || !(await getTryalHourNotify())) return;
    const perm = await N.getPermissionsAsync();
    if (!perm.granted) return;
    const at = new Date(now);
    at.setHours(TRYAL_HOUR_START, TRYAL_HOUR_MINUTES + 5, 0, 0);
    if (at.getTime() <= now.getTime()) return;
    await N.cancelScheduledNotificationAsync(RESULTS_ID).catch(() => {});
    await N.scheduleNotificationAsync({
      identifier: RESULTS_ID,
      content: { title: TRYAL_HOUR_RESULTS_NOTIFICATION.title, body: TRYAL_HOUR_RESULTS_NOTIFICATION.body, data: { route: "/", kind: "tryal_hour_results" } },
      trigger: { type: N.SchedulableTriggerInputTypes.DATE, date: at },
    });
  } catch {
    // the summary still shows the next time the app opens
  }
}
