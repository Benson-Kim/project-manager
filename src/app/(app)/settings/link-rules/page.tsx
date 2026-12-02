import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { auth } from "@/lib/auth/provider";
import { messages } from "@/lib/messages";
import { LinkRulesMatrix } from "@/modules/requirements/components/link-rules-matrix";
import { listLinkRules } from "@/modules/requirements/repository/requirements";
import { SettingsIconTile } from "../settings-primitives";

const L = messages.settings.linkRules;

export const metadata: Metadata = { title: `${L.title} — ${messages.app.name}` };

/**
 * Settings > Link rules, Admin only. notFound() for a User keeps the page out of reach, and the
 * action and usp_RequirementLinkRule_Set both refuse a non-Admin too.
 */
export default async function LinkRulesPage() {
  const session = await auth.requireSession();
  if (session.role !== "Admin") notFound();
  const rules = await listLinkRules(session.userId);

  return (
    <section className="mx-auto w-full max-w-6xl p-5 pb-8 sm:p-7 lg:p-8">
      <header className="mb-6 flex items-start gap-3">
        <SettingsIconTile name="link" />
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">{L.title}</h1>
          <p className="mt-1 max-w-2xl text-sm text-ink-muted">{L.intro}</p>
        </div>
      </header>
      <div className="overflow-hidden rounded-2xl border border-line bg-surface p-5 shadow-sm">
        <LinkRulesMatrix rules={rules} />
      </div>
    </section>
  );
}
