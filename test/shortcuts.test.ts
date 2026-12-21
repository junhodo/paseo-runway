import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_SHORTCUTS, actionFor, comboOf, formatCombo, isUsableCombo, rebind } from "../shared/shortcuts.ts";

const key = (key: string, code: string, mods: Partial<{ ctrl: boolean; alt: boolean; shift: boolean; meta: boolean }> = {}) => ({
  key,
  code,
  ctrlKey: !!mods.ctrl,
  altKey: !!mods.alt,
  shiftKey: !!mods.shift,
  metaKey: !!mods.meta,
});

test("combo uses the physical key, so Option letters on macOS still read as letters", () => {
  assert.equal(comboOf(key("Ò", "KeyL", { alt: true, shift: true })), "Alt+Shift+L");
  assert.equal(comboOf(key("¡", "Digit1", { alt: true })), "Alt+1");
  assert.equal(comboOf(key("Tab", "Tab", { alt: true, shift: true })), "Alt+Shift+Tab");
  assert.equal(comboOf(key("ArrowDown", "ArrowDown", { ctrl: true, meta: true })), "Ctrl+Meta+ArrowDown");
});

test("a bare modifier press is not a combo", () => {
  assert.equal(comboOf(key("Shift", "ShiftLeft", { shift: true })), null);
  assert.equal(comboOf(key("Alt", "AltLeft", { alt: true })), null);
});

test("default bindings keep the old keys", () => {
  assert.equal(actionFor(key("Tab", "Tab", { alt: true, shift: true }), DEFAULT_SHORTCUTS), "next");
  assert.equal(actionFor(key("Ò", "KeyL", { alt: true, shift: true }), DEFAULT_SHORTCUTS), "later");
  assert.equal(actionFor(key("Í", "KeyS", { alt: true, shift: true }), DEFAULT_SHORTCUTS), "sleep");
  assert.equal(actionFor(key("L", "KeyL", { shift: true }), DEFAULT_SHORTCUTS), null);
  assert.equal(actionFor(key("Ò", "KeyL", { alt: true, shift: true, ctrl: true }), DEFAULT_SHORTCUTS), null);
});

test("a rebound or turned-off shortcut follows the bindings", () => {
  const bindings = rebind(rebind(DEFAULT_SHORTCUTS, "later", "Ctrl+Alt+J"), "sleep", null);
  assert.equal(actionFor(key("j", "KeyJ", { ctrl: true, alt: true }), bindings), "later");
  assert.equal(actionFor(key("Ò", "KeyL", { alt: true, shift: true }), bindings), null);
  assert.equal(actionFor(key("Í", "KeyS", { alt: true, shift: true }), bindings), null);
});

test("taking another action's combo turns that one off", () => {
  const bindings = rebind(DEFAULT_SHORTCUTS, "sleep", "Alt+Shift+L");
  assert.deepEqual(bindings, { next: "Alt+Shift+Tab", later: null, sleep: "Alt+Shift+L" });
});

test("combos that would type text are refused", () => {
  assert.equal(isUsableCombo("L"), false);
  assert.equal(isUsableCombo("Shift+L"), false);
  assert.equal(isUsableCombo("Alt+L"), true);
  assert.equal(isUsableCombo("Meta+Shift+K"), true);
  assert.equal(isUsableCombo("F5"), true);
});

test("combos display with Mac symbols or names", () => {
  assert.equal(formatCombo("Alt+Shift+Tab", true), "⌥⇧Tab");
  assert.equal(formatCombo("Ctrl+Meta+ArrowDown", true), "⌃⌘↓");
  assert.equal(formatCombo("Alt+Shift+L", false), "Alt+Shift+L");
  assert.equal(formatCombo("Meta+K", false), "Win+K");
});
