import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth/provider";
import { messages } from "@/lib/messages";
import { AdminPasswordHelp } from "./admin-password-help";
import { ClearPendingLink } from "./clear-pending-link";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: `${messages.auth.loginTitle} — ${messages.app.name}` };

/**
 * Full-route login page form pattern; module #4. Mobile-first:
 * a single centred column that works from 360px up. Uses the authoritative
 * auth provider so revoked/deactivated sessions never redirect-loop to /.
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ reason?: string }>;
}) {
  const session = await auth.getSession({ allowMustChangePassword: true });
  if (session) redirect(session.mustChangePassword ? "/change-password" : "/");

  const { reason } = await searchParams;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-4 px-4 py-8">
      <h1 className="text-base font-semibold text-ink">{messages.auth.loginTitle}</h1>
      {reason === "expired" ? (
        <p
          role="status"
          className="rounded-md border border-accent bg-accent-soft p-3 text-sm text-ink"
        >
          {messages.auth.sessionExpired}
        </p>
      ) : null}
      <ClearPendingLink />
      <LoginForm />
      <AdminPasswordHelp />
    </main>
  );
}
