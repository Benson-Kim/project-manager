export const LEAVE_QUESTION = {
  type: "warning" as const,
  message: "Some changes are not saved yet.",
  buttons: ["Stay", "Leave"],
  defaultId: 0,
  cancelId: 0,
  noLink: true,
};

type Unloading = {
  on: (
    name: "will-prevent-unload",
    handler: (event: { preventDefault: () => void }) => void,
  ) => void;
};

/**
 * Electron drops a close that the page refuses without a word. Ask instead. `ask` answers at once,
 * as the event is decided when the handler returns; preventing it lets the window go.
 */
export function letLeave(
  contents: Unloading,
  { ask, stayed }: { ask: () => boolean; stayed: () => void },
): void {
  contents.on("will-prevent-unload", (event) => {
    if (ask()) event.preventDefault();
    else stayed();
  });
}
