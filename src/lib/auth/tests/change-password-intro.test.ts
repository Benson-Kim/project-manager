import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import ChangePasswordPage from "@/app/(app)/change-password/page";
import { messages } from "@/lib/messages";

const session = vi.hoisted(() => ({ mustChangePassword: false }));

vi.mock("@/lib/auth/provider", () => ({ auth: { getSession: async () => session } }));
vi.mock("@/modules/calendar-sync/feed-origin", () => ({ projectLinkAddress: () => null }));
vi.mock("@/app/(app)/change-password/change-password-form", () => ({
  ChangePasswordForm: () => null,
}));

const intro = async (mustChangePassword: boolean) => {
  session.mustChangePassword = mustChangePassword;
  return renderToStaticMarkup(await ChangePasswordPage());
};

describe("change password intro", () => {
  it("says a change is required only when it is", async () => {
    expect(await intro(true)).toContain(messages.auth.changePasswordIntro);
    const voluntary = await intro(false);
    expect(voluntary).toContain(messages.auth.changePasswordNeutral);
    expect(voluntary).not.toContain(messages.auth.changePasswordIntro);
  });
});
