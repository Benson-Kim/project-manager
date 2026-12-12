import { TONES } from "@/components/ui/tones";
import { messages } from "@/lib/messages";
import type { HealthRag } from "../schemas/portfolio";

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
      {rag ? messages.governance.rag[rag] : messages.governance.rag.none}
    </span>
  );
}
