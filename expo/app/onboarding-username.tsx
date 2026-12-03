import React, { useState } from "react";
import { ActivityIndicator, Pressable, TextInput, View } from "react-native";
import { useRouter } from "expo-router";

import { SettingsScaffold, settingsStyles as s } from "@/components/SettingsScaffold";
import UiText from "@/components/UiText";
import { theme } from "@/constants/theme";
import { useAuth } from "@/providers/AuthProvider";
import { supabase } from "@/lib/supabase";
import { usernameProblem } from "@/lib/usernameStep";

/** After Sign in with Apple: the new account picks its username (Apple gives none). Then the optional phone and contacts steps. */
export default function OnboardingUsername() {
  const router = useRouter();
  const { user } = useAuth();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const save = async () => {
    const problem = usernameProblem(name);
    if (problem) {
      setErr(problem);
      return;
    }
    if (!user?.id) return;
    setBusy(true);
    setErr(null);
    const { error } = await supabase.from("profiles").update({ username: name.trim(), display_name: name.trim() }).eq("id", user.id);
    setBusy(false);
    if (error) {
      setErr(error.code === "23505" ? "That username is taken. Try another." : "Couldn't save it. Try again.");
      return;
    }
    router.replace("/onboarding-phone" as never);   // it goes on to the contacts step
  };

  return (
    <SettingsScaffold title="Welcome" hideBack>
      <UiText style={s.heading}>Pick your username</UiText>
      <UiText style={s.text}>This is how people see you on Tryal. You can change it later.</UiText>
      <TextInput
        value={name}
        onChangeText={(t) => { setName(t); setErr(null); }}
        placeholder="yourname"
        placeholderTextColor={theme.textDim}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={24}
        autoFocus
        textContentType="username"
        returnKeyType="done"
        onSubmitEditing={() => void save()}
        style={[s.input, { marginTop: 8 }]}
        accessibilityLabel="Username"
      />
      {err ? <UiText style={[s.text, { color: theme.danger }]}>{err}</UiText> : null}
      <View style={{ marginTop: 8 }}>
        <Pressable onPress={() => void save()} disabled={busy || !name.trim()} style={[s.button, (busy || !name.trim()) && { opacity: 0.5 }]}>
          {busy ? <ActivityIndicator color="#fff" /> : <UiText style={s.buttonText}>Continue</UiText>}
        </Pressable>
      </View>
    </SettingsScaffold>
  );
}
