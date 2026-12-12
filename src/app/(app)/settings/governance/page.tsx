import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { auth } from "@/lib/auth/provider";
import { messages } from "@/lib/messages";
import { GovernanceSettingsForm } from "@/modules/governance/components/governance-settings-form";
import { getGovernanceSettings } from "@/modules/governance/repository/governance-settings";
import { SettingsIconTile } from "../settings-primitives";

const L = messages.settings.governance;

export const metadata: Metadata = { title: `${L.title} — ${messages.app.name}` };

/**
 * Settings > Governance, Admin only. notFound() for a User keeps the page out of reach, and both
 * usp_GovernanceSettings_Update and usp_Governance_ApplyPrince2Presets refuse a non-Admin too.
 */
export default async function GovernanceSettingsPage() {
  const session = await auth.requireSession();
  if (session.role !== "Admin") notFound();
  const settings = await getGovernanceSettings(session.userId);

  return (
    <section className="mx-auto w-full max-w-6xl p-5 pb-8 sm:p-7 lg:p-8">
      <header className="mb-6 flex items-start gap-3">
        <SettingsIconTile name="settings" />
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">{L.title}</h1>
          <p className="mt-1 max-w-2xl text-sm text-ink-muted">{L.intro}</p>
        </div>
      </header>
      <GovernanceSettingsForm settings={settings} />
    </section>
  );
}
