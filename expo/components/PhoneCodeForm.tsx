import React, { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";

import AuthField from "@/components/AuthField";
import PrimaryButton from "@/components/PrimaryButton";
import UiText from "@/components/UiText";
import { theme } from "@/constants/theme";
import { deviceRegion } from "@/lib/contacts";
import { CODE_LENGTH, RESEND_AFTER_S, cleanCode, displayPhone, phoneAuthError, phoneForAuth } from "@/lib/phoneAuth";

type Props = {
  /** Sends the text (throws on failure). */
  onSend: (phone: string) => Promise<void>;
  /** Checks the code (throws on failure). */
  onVerify: (phone: string, code: string) => Promise<void>;
  /** Extra checks before sending (sign-up: username and the two boxes); return a message to block. */
  beforeSend?: () => string | null;
  sendLabel?: string;
  /** Shown above the number field (sign-up puts the username here). */
  header?: React.ReactNode;
  /** Shown under the number field before the code is sent (sign-up's consents). */
  footer?: React.ReactNode;
};

/** Phone number -> a 6-digit code by text -> signed in. Used by sign-up, sign-in and the verify step of older accounts. */
export default function PhoneCodeForm({ onSend, onVerify, beforeSend, sendLabel = "Send code", header, footer }: Props) {
  const [raw, setRaw] = useState("");
  const [phone, setPhone] = useState<string | null>(null);   // set once the code was sent
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const codeRef = useRef<TextInput>(null);
  const verifyingRef = useRef(false);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const send = async (target?: string) => {
    setError(null);
    const blocked = beforeSend?.() ?? null;
    if (blocked) {
      setError(blocked);
      return;
    }
    const e164 = target ?? phoneForAuth(raw, deviceRegion());
    if (!e164) {
      setError("Enter a full phone number, including the area code.");
      return;
    }
    setBusy(true);
    try {
      await onSend(e164);
      setPhone(e164);
      setCode("");
      setWait(RESEND_AFTER_S);
      setTimeout(() => codeRef.current?.focus(), 250);
    } catch (e) {
      setError(phoneAuthError((e as Error)?.message, "send"));
    } finally {
      setBusy(false);
    }
  };

  const verify = async (value: string) => {
    if (!phone || value.length !== CODE_LENGTH || verifyingRef.current) return;
    verifyingRef.current = true;
    setError(null);
    setBusy(true);
    try {
      await onVerify(phone, value);
    } catch (e) {
      setError(phoneAuthError((e as Error)?.message, "verify"));
      setCode("");
    } finally {
      verifyingRef.current = false;
      setBusy(false);
    }
  };

  if (!phone) {
    return (
      <View style={styles.wrap}>
        {header}
        <AuthField
          label="Phone number"
          value={raw}
          onChangeText={setRaw}
          placeholder="(415) 555-0123"
          keyboardType="phone-pad"
          autoComplete="tel"
          textContentType="telephoneNumber"
          returnKeyType="done"
          onSubmitEditing={() => void send()}
        />
        <UiText style={styles.hint}>We'll text you a code. Your number is never shown to anyone.</UiText>
        {footer}
        {error ? (
          <View style={styles.errorBox}>
            <UiText style={styles.error}>{error}</UiText>
          </View>
        ) : null}
        <PrimaryButton label={sendLabel} onPress={() => void send()} loading={busy} disabled={!raw.trim()} />
      </View>
    );
  }

  return (
    <View style={styles.wrap}>
      <UiText style={styles.sentTo}>
        Enter the code we texted to <UiText weight={700} style={styles.sentNumber}>{displayPhone(phone)}</UiText>
      </UiText>
      <AuthField
        ref={codeRef}
        label="Code"
        value={code}
        onChangeText={(t) => {
          const c = cleanCode(t);
          setCode(c);
          if (c.length === CODE_LENGTH) void verify(c);
        }}
        placeholder="123456"
        keyboardType="number-pad"
        autoComplete="sms-otp"
        textContentType="oneTimeCode"
        maxLength={CODE_LENGTH}
        style={styles.codeInput}
      />
      {error ? (
        <View style={styles.errorBox}>
          <UiText style={styles.error}>{error}</UiText>
        </View>
      ) : null}
      <PrimaryButton label="Continue" onPress={() => void verify(code)} loading={busy} disabled={code.length !== CODE_LENGTH} />
      <View style={styles.row}>
        <Pressable onPress={() => { setPhone(null); setCode(""); setError(null); }} hitSlop={8}>
          <UiText style={styles.link}>Change number</UiText>
        </Pressable>
        <Pressable onPress={() => void send(phone)} disabled={wait > 0 || busy} hitSlop={8}>
          <UiText style={[styles.link, (wait > 0 || busy) && styles.linkOff]}>{wait > 0 ? `Send again in ${wait}s` : "Send again"}</UiText>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 16 },
  hint: { color: theme.textDim, fontSize: 13, marginTop: -8 },
  sentTo: { color: theme.textMuted, fontSize: 15, lineHeight: 21 },
  sentNumber: { color: theme.text },
  codeInput: { fontSize: 22, letterSpacing: 8 },
  errorBox: { backgroundColor: "rgba(232,41,28,0.08)", borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10 },
  error: { color: theme.danger, fontSize: 14, fontWeight: "600" as const },
  row: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 4 },
  link: { color: theme.accent, fontSize: 14, fontWeight: "700" as const },
  linkOff: { color: theme.textDim },
});
