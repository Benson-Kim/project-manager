import type { Metadata } from "next";
import { auth } from "@/lib/auth/provider";
import { messages } from "@/lib/messages";
import { ScoringRules } from "@/modules/governance/components/scoring-rules";
import { SettingsIconTile } from "../settings-primitives";

const L = messages.settings.scoring;

export const metadata: Metadata = { title: `${L.title} — ${messages.app.name}` };

/** Settings > Progress and health: the rules behind the figures, for everyone who reads them. */
export default async function ScoringPage() {
  await auth.requireSession();
  return (
    <section className="mx-auto w-full max-w-6xl pb-8 pt-3">
      <header className="mb-6 flex items-start gap-3">
        <SettingsIconTile name="star" />
        <div>
          <h1 className="text-base font-medium text-ink">{L.title}</h1>
          <p className="mt-1 max-w-2xl text-sm text-ink-muted">{L.intro}</p>
        </div>
      </header>
      <ScoringRules />
    </section>
  );
}
