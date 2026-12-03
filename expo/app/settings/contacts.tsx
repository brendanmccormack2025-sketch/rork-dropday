import React, { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Linking, Pressable } from "react-native";

import { SettingsScaffold, settingsStyles as s } from "@/components/SettingsScaffold";
import UiText from "@/components/UiText";
import { useAuth } from "@/providers/AuthProvider";
import { chooseMoreContacts, contactsAccess, enableContacts, isContactsAvailable, isContactsEnabled, removeContactsData, type ContactsAccess } from "@/lib/contacts";
import { CONTACTS_EXPLAINER_BODY, CONTACTS_EXPLAINER_TITLE } from "@/lib/privacyTexts";

/** Settings → Contacts: explainer first, then the system prompt. Fully optional; "Remove my contacts data" undoes it. */
export default function ContactsScreen() {
  const { user } = useAuth();
  const available = isContactsAvailable();
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [access, setAccess] = useState<ContactsAccess>("off");

  useEffect(() => {
    if (!user?.id) return;
    isContactsEnabled(user.id).then(setEnabled);
    contactsAccess(user.id).then(setAccess);
  }, [user?.id, enabled]);

  if (!available) {
    return (
      <SettingsScaffold title="Contacts">
        <UiText style={s.text}>Contacts matching isn't available in this version of the app. Update Tryal to use it.</UiText>
      </SettingsScaffold>
    );
  }

  const allow = async () => {
    if (!user?.id) return;
    setBusy(true);
    const r = await enableContacts(user.id);
    setBusy(false);
    setEnabled(r === "granted");
    setMsg(r === "granted" ? "Done. Your contacts are checked in the background." : r === "denied" ? "No problem. Tryal works fully without it." : "Not available in this version.");
  };
  const remove = () => {
    Alert.alert("Remove my contacts data", "This deletes the contact hashes Tryal stored for you.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: async () => {
          if (!user?.id) return;
          setBusy(true);
          const ok = await removeContactsData(user.id);
          setBusy(false);
          setEnabled(false);
          setMsg(ok ? "Your contacts data was removed." : "Couldn't remove it. Try again.");
        },
      },
    ]);
  };

  return (
    <SettingsScaffold title="Contacts">
      <UiText style={s.heading}>{CONTACTS_EXPLAINER_TITLE}</UiText>
      <UiText style={s.text}>{CONTACTS_EXPLAINER_BODY}</UiText>
      {msg ? <UiText style={s.ok}>{msg}</UiText> : null}
      {access === "all" ? <UiText style={s.text}>Tryal can check all your contacts.</UiText> : null}
      {access === "limited" ? (
        <>
          <UiText style={s.text}>Tryal can only check the contacts you picked. People you didn't pick count as strangers.</UiText>
          <Pressable
            onPress={async () => {
              if (!user?.id) return;
              setBusy(true);
              const ok = await chooseMoreContacts(user.id);
              setBusy(false);
              setMsg(ok ? "Updated. Those contacts are checked now." : null);
            }}
            disabled={busy}
            style={[s.button, busy && { opacity: 0.5 }]}
          >
            <UiText style={s.buttonText}>Choose more contacts</UiText>
          </Pressable>
        </>
      ) : null}
      {access === "denied" ? (
        <>
          <UiText style={s.text}>Contacts access is off for Tryal in your iPhone's Settings. The contacts checked before still count.</UiText>
          <Pressable onPress={() => void Linking.openSettings()} style={s.button}>
            <UiText style={s.buttonText}>Open Settings</UiText>
          </Pressable>
        </>
      ) : null}
      {!enabled && access !== "denied" ? (
        <Pressable onPress={allow} disabled={busy} style={[s.button, busy && { opacity: 0.5 }]}>
          {busy ? <ActivityIndicator color="#fff" /> : <UiText style={s.buttonText}>Continue</UiText>}
        </Pressable>
      ) : null}
      <Pressable onPress={remove} disabled={busy} style={s.secondary}>
        <UiText style={s.secondaryText}>Remove my contacts data</UiText>
      </Pressable>
    </SettingsScaffold>
  );
}
