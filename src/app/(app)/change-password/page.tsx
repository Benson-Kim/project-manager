import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth/provider";
import { messages } from "@/lib/messages";
import { projectLinkAddress } from "@/modules/calendar-sync/feed-origin";
import { ChangePasswordForm } from "./change-password-form";

export const metadata: Metadata = {
  title: `${messages.auth.changePasswordTitle} — ${messages.app.name}`,
};

/**
 * Forced (and voluntary) password change (module #4). Users with
 * MustChangePassword = 1 are routed here by the proxy gate and AppLayout and
 * cannot reach anything else until they set a new password.
 */
export default async function ChangePasswordPage() {
  const session = await auth.getSession({ allowMustChangePassword: true });
  if (!session) redirect("/login");

  return (
    <div className="mx-auto flex w-full max-w-sm flex-col gap-4 px-4 py-8">
      <div className="flex flex-col gap-2">
        <h1 className="text-base font-medium text-ink">{messages.auth.changePasswordTitle}</h1>
        <p className="text-sm text-ink-muted">
          {session.mustChangePassword
            ? messages.auth.changePasswordIntro
            : messages.auth.changePasswordNeutral}
        </p>
        {projectLinkAddress() !== null ? (
          <p className="text-sm text-ink-muted">{messages.auth.changePasswordLinks}</p>
        ) : null}
      </div>
      <ChangePasswordForm />
    </div>
  );
}
