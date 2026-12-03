import React, { useEffect, useState } from "react";
import { ActivityIndicator, Platform, StyleSheet, View } from "react-native";
import * as AppleAuthentication from "expo-apple-authentication";

/** Apple's own button (required look), for sign-up and sign-in. Cancelling the Apple sheet is not an error. */
export function useAppleAvailable(): boolean {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    if (Platform.OS !== "ios") return;
    AppleAuthentication.isAvailableAsync().then(setOk, () => setOk(false));
  }, []);
  return ok;
}

export default function AppleSignInButton({
  kind,
  disabled,
  onPress,
  onError,
}: {
  kind: "sign-up" | "sign-in";
  disabled?: boolean;
  onPress: () => Promise<void>;
  onError: (message: string | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <View style={[styles.wrap, (disabled || busy) && styles.off]} pointerEvents={disabled || busy ? "none" : "auto"}>
      <AppleAuthentication.AppleAuthenticationButton
        buttonType={kind === "sign-up" ? AppleAuthentication.AppleAuthenticationButtonType.SIGN_UP : AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
        buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
        cornerRadius={999}
        style={styles.button}
        onPress={async () => {
          onError(null);
          setBusy(true);
          try {
            await onPress();
          } catch (e) {
            const code = (e as { code?: string })?.code;
            if (code !== "ERR_REQUEST_CANCELED" && code !== "ERR_CANCELED") {
              onError("Sign in with Apple didn't work. Try again.");
            }
          } finally {
            setBusy(false);
          }
        }}
      />
      {busy ? (
        <View style={styles.spinner} pointerEvents="none">
          <ActivityIndicator color="#fff" />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { height: 54 },
  off: { opacity: 0.4 },
  button: { width: "100%", height: 54 },
  spinner: { position: "absolute", top: 0, bottom: 0, left: 0, right: 0, alignItems: "flex-end", justifyContent: "center", paddingRight: 20 },
});
