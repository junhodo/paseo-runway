import { Modal, TextInput } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { LATER_PRESET_DAYS, laterDateInDays, parseLaterInput } from "../shared/later-date";
import { comboOf, formatCombo } from "../shared/shortcuts";
import type { ThemeColors } from "./common";
import { isMac, setRecordingShortcut, type KeyEventLike, type KeyTarget } from "./queue-keyboard";

interface LaterPromptProps {
  colors: ThemeColors;
  open: boolean;
  onClose(): void;
  /** null: Later with no date. */
  onPick(until: Date | null): void;
  /** The Later shortcut. Pressing it again in the prompt picks "No date", so a double press is the old quick Later. */
  laterCombo?: string | null;
}

function formatDay(date: Date): string {
  return date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

function formatTime(date: Date, now: Date = new Date()): string {
  const time = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return date.toDateString() === now.toDateString() ? time : `${formatDay(date)}, ${time}`;
}

/**
 * Asks when a Later session should come back. Works without the mouse: the field has focus, a
 * number or date plus Enter picks it, Enter on an empty field or the Later shortcut again means no
 * date, and Esc cancels.
 */
export function LaterPrompt({ colors, open, onClose, onPick, laterCombo }: LaterPromptProps) {
  const [text, setText] = useState("");
  const latest = useRef({ onPick, onClose, laterCombo });
  latest.current = { onPick, onClose, laterCombo };
  const mac = isMac();

  const pick = (until: Date | null) => {
    setText("");
    onClose();
    onPick(until);
  };

  // While the prompt is open the queue shortcuts rest; the Later shortcut means "no date".
  useEffect(() => {
    const target = globalThis as unknown as KeyTarget;
    if (!open || !target.addEventListener || !target.removeEventListener) return;
    setRecordingShortcut(true);
    const onKeyDown = (event: KeyEventLike) => {
      const combo = comboOf(event);
      if (!combo || combo !== latest.current.laterCombo) return;
      event.preventDefault();
      event.stopPropagation();
      setText("");
      latest.current.onClose();
      latest.current.onPick(null);
    };
    target.addEventListener("keydown", onKeyDown, true);
    return () => {
      target.removeEventListener?.("keydown", onKeyDown, true);
      setRecordingShortcut(false);
    };
  }, [open]);

  const parsed = parseLaterInput(text);
  const preview =
    parsed.kind === "date"
      ? parsed.exact
        ? `Back at ${formatTime(parsed.until)}`
        : `Back on ${formatDay(parsed.until)}, 9:00`
      : parsed.kind === "noDate"
        ? "Enter alone: no date"
        : parsed.message;
  const submit = () => {
    if (parsed.kind === "error") return;
    pick(parsed.kind === "date" ? parsed.until : null);
  };

  return (
    <Modal
      title="Come back to this session"
      open={open}
      onOpenChange={(next: boolean) => {
        if (next) return;
        setText("");
        onClose();
      }}
    >
      <Modal.Content>
        <View style={styles.buttons}>
          {LATER_PRESET_DAYS.map((days) => (
            <Pressable
              key={days}
              accessibilityRole="button"
              accessibilityLabel={`Come back in ${days} days`}
              onPress={() => pick(laterDateInDays(days))}
              style={[styles.button, { borderColor: colors.border }]}
            >
              <Text style={[styles.buttonText, { color: colors.foreground }]}>{days === 1 ? "1 day" : `${days} days`}</Text>
            </Pressable>
          ))}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Later with no date"
            onPress={() => pick(null)}
            style={[styles.button, { borderColor: colors.border }]}
          >
            <Text style={[styles.buttonText, { color: colors.foregroundMuted }]}>No date</Text>
          </Pressable>
        </View>
        <TextInput
          autoFocus
          accessibilityLabel="Days or date"
          placeholder="30m, 2h, 5, 2w, or 12/30"
          placeholderTextColor={colors.foregroundMuted}
          value={text}
          onChangeText={setText}
          onSubmitEditing={submit}
          style={[styles.input, { color: colors.foreground, borderColor: parsed.kind === "error" ? colors.statusDanger : colors.border }]}
        />
        <Text style={[styles.hint, { color: parsed.kind === "error" ? colors.statusDanger : colors.foregroundMuted }]}>{preview}</Text>
        <Text style={[styles.hint, { color: colors.foregroundMuted }]}>
          {`Enter: confirm · ${laterCombo ? `${formatCombo(laterCombo, mac)} again: no date · ` : ""}Esc: cancel`}
        </Text>
      </Modal.Content>
    </Modal>
  );
}

const styles = StyleSheet.create({
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  button: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 12, paddingVertical: 6 },
  buttonText: { fontSize: 13, fontWeight: "600" },
  input: { fontSize: 14, borderWidth: 1, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 6 },
  hint: { fontSize: 12 },
});
