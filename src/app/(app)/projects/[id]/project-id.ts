import { parsePositiveInt32 } from "@/lib/parse-int32";

/** Validates the [id] route param (ADR-0018 layout); null means notFound(). */
export function parseProjectId(raw: string): number | null {
  return parsePositiveInt32(raw);
}
