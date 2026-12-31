import type { MessageBoxOptions } from "electron";
import { ADMIN_USERNAME } from "./admin-account";
import { desktopAdmin as copy } from "../src/lib/messages/common";

export interface CredentialsPrompt {
  ask(options: MessageBoxOptions): Promise<{ response: number }>;
  copyText(text: string): void;
}

/**
 * Shows a new administrator password until the person says it is saved. Enter, Esc and the
 * close button never end it: people press them without reading, and the password is not stored.
 */
export async function showAdminCredentials(
  prompt: CredentialsPrompt,
  password: string,
  reason: string,
): Promise<void> {
  let copied = false;
  for (;;) {
    const shown = await prompt.ask({
      type: "info",
      title: copy.title,
      message: reason,
      detail: [
        copy.credentials(ADMIN_USERNAME, password),
        ...(copied ? [copy.copied] : []),
        `${copy.onlyThisOne}\n${copy.chooseOwn}`,
      ].join("\n\n"),
      buttons: [copy.copyPassword, copy.next],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (shown.response === 0) {
      prompt.copyText(password);
      copied = true;
      continue;
    }
    const confirmed = await prompt.ask({
      type: "warning",
      title: copy.title,
      message: copy.savedQuestion,
      detail: copy.savedDetail,
      buttons: [copy.showAgain, copy.saved],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (confirmed.response === 1) return;
  }
}
