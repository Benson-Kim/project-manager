"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useCallback } from "react";
import { useAskingRouter } from "@/components/ui/form/use-asking-router";

/**
 * URL is the list state : q / sort / dir / view / page + module
 * filters. Updates replace history (no back-button spam) except page changes,
 * which push so back returns to the previous page. A view further down a page, such as the
 * dashboard's calendar, passes `keepScroll` so a change does not jump back to the top.
 */
export function useListUrlState({ keepScroll = false }: { keepScroll?: boolean } = {}) {
  const router = useAskingRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const update = useCallback(
    (changes: Record<string, string | null>, options?: { push?: boolean }) => {
      const params = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(changes)) {
        if (value === null || value === "") params.delete(key);
        else params.set(key, value);
      }
      // Any change except explicit paging resets to page 1.
      if (!("page" in changes)) params.delete("page");
      const query = params.toString();
      const url = query ? `${pathname}?${query}` : pathname;
      const scroll = { scroll: !keepScroll };
      if (options?.push) router.push(url, scroll);
      else router.replace(url, scroll);
    },
    [router, pathname, searchParams, keepScroll],
  );

  return { searchParams, update };
}
