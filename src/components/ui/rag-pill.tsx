import { TONES } from "@/components/ui/tones";
import { governance } from "@/lib/messages/governance";

export const HEALTH_RAGS = ["Red", "Amber", "Green"] as const;
export type HealthRag = (typeof HEALTH_RAGS)[number];

const TONE_OF: Record<HealthRag, string> = {
  Red: TONES.red.badge,
  Amber: TONES.orange.badge,
  Green: TONES.green.badge,
};

/** A health pill: the word always shows, so the colour is never the only signal. */
export function RagPill({ rag, testId }: { rag: HealthRag | null | undefined; testId?: string }) {
  const tone = rag ? TONE_OF[rag] : TONES.gray.badge;
  return (
    <span
      data-testid={testId}
      data-rag={rag ?? "none"}
      className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium leading-5 ${tone}`}
    >
      {rag ? governance.rag[rag] : governance.rag.notRated}
    </span>
  );
}
