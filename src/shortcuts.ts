// Shared keyboard flow for desktop and hardware keyboards on the mobile
// companion: J/K navigate, 1/2/3 reply, E archive, Esc backs out, ⌘⇧R routes.
import { effect, keymap } from "nsh";
import type { OneStore } from "./store";

export function bindShortcuts(s: OneStore) {
  effect(() => {
    const inbox = () => s.screen() === "inbox" && !s.settingsOpen() && !s.routerOpen() && !s.shellConfirm();
    const offs = [
      keymap.bind("j", () => inbox() && s.moveInbox(1), { when: "notEditing" }),
      keymap.bind("k", () => inbox() && s.moveInbox(-1), { when: "notEditing" }),
      keymap.bind("1", () => inbox() && s.quickReply("1"), { when: "notEditing" }),
      keymap.bind("2", () => inbox() && s.quickReply("2"), { when: "notEditing" }),
      keymap.bind("3", () => inbox() && s.quickReply("3"), { when: "notEditing" }),
      keymap.bind("e", () => inbox() && s.archiveCurrent(), { when: "notEditing" }),
      keymap.bind("mod+shift+r", () => s.openRouter()),
      keymap.bind("mod+d", () => s.openRouter()),
      keymap.bind("escape", () => {
        if (s.pending()) {
          s.cancelPending();
        } else if (s.shellConfirm()) {
          s.cancelShellSend();
        } else if (s.routerOpen()) {
          s.closeRouter();
        } else if (s.settingsOpen()) {
          s.closeSettings();
        } else if (s.screen() === "agent") {
          s.backToInbox();
        }
      }),
    ];
    return () => offs.forEach((off) => off());
  });
}
