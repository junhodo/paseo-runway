/**
 * Queue shortcuts the user can rebind. A combo is stored as text such as "Alt+Shift+L":
 * modifiers in a fixed order (Ctrl, Alt, Shift, Meta), then one key. `null` turns a shortcut off.
 */

export const SHORTCUT_ACTION = { next: "next", later: "later", sleep: "sleep" } as const;
export type ShortcutAction = (typeof SHORTCUT_ACTION)[keyof typeof SHORTCUT_ACTION];
export type ShortcutBindings = Record<ShortcutAction, string | null>;

export const DEFAULT_SHORTCUTS: ShortcutBindings = {
  next: "Alt+Shift+Tab",
  later: "Alt+Shift+L",
  sleep: "Alt+Shift+S",
};

/** What each shortcut does, for the settings menu. */
export const SHORTCUT_LABELS: Readonly<Record<ShortcutAction, string>> = {
  next: "Open top / send back",
  later: "Later",
  sleep: "Sleep",
};

const MODIFIERS = ["Ctrl", "Alt", "Shift", "Meta"] as const;
const MODIFIER_KEYS = new Set(["Control", "Alt", "Shift", "Meta", "OS", "AltGraph", "CapsLock", "Fn"]);
const MAC_SYMBOLS: Readonly<Record<(typeof MODIFIERS)[number], string>> = { Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Meta: "⌘" };
const OTHER_NAMES: Readonly<Record<(typeof MODIFIERS)[number], string>> = { Ctrl: "Ctrl", Alt: "Alt", Shift: "Shift", Meta: "Win" };
const KEY_SYMBOLS: Readonly<Record<string, string>> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Enter: "↩",
  Space: "Space",
  Escape: "Esc",
};

export interface KeyEventLike {
  key: string;
  /** Physical key ("KeyL"). Option changes `key` on macOS ("Ò"), so letters and digits use `code`. */
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/** The key part of a combo: "L", "7", "Tab", "ArrowDown", "F5", or null for a bare modifier press. */
export function keyName(event: KeyEventLike): string | null {
  if (MODIFIER_KEYS.has(event.key)) return null;
  const code = event.code ?? "";
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (code === "Space" || event.key === " ") return "Space";
  if (event.key.length === 1) return event.key.toUpperCase();
  return event.key || null;
}

/** The combo an event makes, or null for a bare modifier press. */
export function comboOf(event: KeyEventLike): string | null {
  const key = keyName(event);
  if (!key) return null;
  const held = { Ctrl: event.ctrlKey, Alt: event.altKey, Shift: event.shiftKey, Meta: event.metaKey };
  return [...MODIFIERS.filter((modifier) => held[modifier]), key].join("+");
}

/**
 * A shortcut fires while you type, so it needs Ctrl, Alt, or Cmd; Shift alone would block capital
 * letters. Function keys are the exception.
 */
export function isUsableCombo(combo: string): boolean {
  const parts = combo.split("+");
  const key = parts[parts.length - 1] ?? "";
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(key)) return true;
  return parts.some((part) => part === "Ctrl" || part === "Alt" || part === "Meta");
}

/** Which action an event triggers, if any. */
export function actionFor(event: KeyEventLike, bindings: ShortcutBindings): ShortcutAction | null {
  const combo = comboOf(event);
  if (!combo) return null;
  for (const action of Object.values(SHORTCUT_ACTION)) if (bindings[action] === combo) return action;
  return null;
}

/** Sets one shortcut; another action that had the same combo loses it. */
export function rebind(bindings: ShortcutBindings, action: ShortcutAction, combo: string | null): ShortcutBindings {
  const next = { ...bindings, [action]: combo };
  if (combo) for (const other of Object.values(SHORTCUT_ACTION)) if (other !== action && next[other] === combo) next[other] = null;
  return next;
}

/** "Alt+Shift+L" → "⌥⇧L" on a Mac, "Alt+Shift+L" elsewhere. */
export function formatCombo(combo: string, mac: boolean): string {
  const parts = combo.split("+");
  const key = parts.pop() ?? "";
  const keyText = KEY_SYMBOLS[key] ?? key;
  const modifiers = parts.map((part) => {
    const modifier = part as (typeof MODIFIERS)[number];
    return (mac ? MAC_SYMBOLS : OTHER_NAMES)[modifier] ?? part;
  });
  return mac ? [...modifiers, keyText].join("") : [...modifiers, keyText].join("+");
}
