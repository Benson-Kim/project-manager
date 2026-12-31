import { describe, expect, it, vi } from "vitest";
import { LEAVE_QUESTION, letLeave } from "../leave-question";

function window(answer: "stay" | "leave") {
  let listener: ((event: { preventDefault: () => void }) => void) | undefined;
  const ask = vi.fn(() => answer === "leave");
  const stayed = vi.fn();
  letLeave(
    {
      on: (_name, handler) => {
        listener = handler;
      },
    },
    { ask, stayed },
  );
  const unload = () => {
    const event = { preventDefault: vi.fn() };
    listener!(event);
    return event;
  };
  return { ask, stayed, unload };
}

describe("a window whose page holds unsaved work", () => {
  it("is not asked about until the page refuses to unload", () => {
    expect(window("stay").ask).not.toHaveBeenCalled();
  });

  it("closes when the user leaves", () => {
    const { unload, stayed } = window("leave");
    expect(unload().preventDefault).toHaveBeenCalledTimes(1);
    expect(stayed).not.toHaveBeenCalled();
  });

  it("stays, and ends the quit, when the user stays", () => {
    const { unload, stayed } = window("stay");
    expect(unload().preventDefault).not.toHaveBeenCalled();
    expect(stayed).toHaveBeenCalledTimes(1);
  });

  it("asks in short plain words, staying by default", () => {
    expect(LEAVE_QUESTION.message.length).toBeLessThanOrEqual(90);
    expect(LEAVE_QUESTION.buttons[LEAVE_QUESTION.defaultId]).toBe("Stay");
    expect(LEAVE_QUESTION.cancelId).toBe(LEAVE_QUESTION.defaultId);
  });
});
