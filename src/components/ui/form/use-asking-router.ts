"use client";

import { useRouter } from "next/navigation";
import { useMemo } from "react";
import { askIfGuarded } from "./unsaved-guard";

/**
 * The router for moves a list or its toolbar makes. Next renders the new page before it writes the
 * address, so the question about unsaved text has to come before the router is called.
 */
export function useAskingRouter() {
  const router = useRouter();
  return useMemo(() => {
    const asking =
      (move: typeof router.push): typeof router.push =>
      (href, options) =>
        askIfGuarded(() => move(href, options), { href });
    return { push: asking(router.push), replace: asking(router.replace) };
  }, [router]);
}
