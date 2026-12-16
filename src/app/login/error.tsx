"use client";

import { RouteErrorView } from "@/components/ui/route-error-view";
import { auth } from "@/lib/messages/common";

export default function LoginError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main>
      <RouteErrorView reset={reset} standalone actionHref="/login" actionLabel={auth.signIn} />
    </main>
  );
}
