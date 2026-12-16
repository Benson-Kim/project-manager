"use client";

import { RouteErrorView } from "@/components/ui/route-error-view";

export default function PrintError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main>
      <RouteErrorView reset={reset} standalone />
    </main>
  );
}
