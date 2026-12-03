import React from "react";
import { Pressable, View } from "react-native";
import { useRouter } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Phone } from "lucide-react-native";

import { SettingsScaffold, settingsStyles as s } from "@/components/SettingsScaffold";
import PhoneCodeForm from "@/components/PhoneCodeForm";
import UiText from "@/components/UiText";
import { theme } from "@/constants/theme";
import { useAuth } from "@/providers/AuthProvider";
import { phonePromptKey } from "@/lib/phonePrompt";
import { isContactsAvailable, isContactsEnabled } from "@/lib/contacts";

/**
 * Accounts made with an email before phone sign-up: one required step, verify a phone number by text (it is then the number
 * used to keep posts away from people who know you). There is no skip; signing out is the way back.
 */
export default function VerifyPhone() {
  const router = useRouter();
  const { user, startPhoneVerification, confirmPhoneVerification, signOut } = useAuth();

  const done = async () => {
    if (user?.id) await AsyncStorage.setItem(phonePromptKey(user.id), "1").catch(() => {});
    const askContacts = !!user?.id && isContactsAvailable() && !(await isContactsEnabled(user.id).catch(() => false));
    router.replace((askContacts ? "/onboarding-contacts" : "/(tabs)") as never);
  };

  return (
    <SettingsScaffold title="One more step" hideBack>
      <View style={s.iconBadge}>
        <Phone color={theme.accent} size={32} strokeWidth={2.2} />
      </View>
      <UiText style={[s.heading, s.center]}>Verify your phone number</UiText>
      <UiText style={[s.text, s.center]}>
        Tryal accounts now use a phone number. We'll text you a code. Your number is never shown to anyone; it keeps posts you put on Tryal away from people who know you.
      </UiText>
      <View style={{ marginTop: 8 }}>
        <PhoneCodeForm
          sendLabel="Send code"
          onSend={(phone) => startPhoneVerification(phone)}
          onVerify={async (phone, code) => {
            await confirmPhoneVerification(phone, code);
            await done();
          }}
        />
      </View>
      <Pressable onPress={() => void signOut()} hitSlop={8} style={{ alignItems: "center", paddingVertical: 14 }}>
        <UiText style={[s.text, { fontWeight: "700" }]}>Sign out</UiText>
      </Pressable>
    </SettingsScaffold>
  );
}
