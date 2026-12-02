import type { Metadata } from "next";
import Link from "next/link";
import { auth } from "@/lib/auth/provider";
import { messages } from "@/lib/messages";
import { formatPercent, parseFraction } from "@/modules/financials/calc/money";
import { MONTHS } from "@/modules/financials/components/months";
import { listTemplates } from "@/modules/financials/repository/templates";
import { SettingsIcon, SettingsIconTile } from "../settings-primitives";

const T = messages.financials.templates;

export const metadata: Metadata = { title: `${T.title} — ${messages.app.name}` };

/**
 * Master financial templates (ADR-0029): every signed-in user can read them
 * (project Managers pick one); only Admins create and edit.
 */
export default async function FinancialTemplatesPage() {
  const session = await auth.requireSession();
  const templates = await listTemplates(session.userId);
  const isAdmin = session.role === "Admin";
  const count = (value: number, singular: string, plural = `${singular}s`) =>
    `${value} ${value === 1 ? singular : plural}`;

  return (
    <div className="mx-auto w-full max-w-6xl pb-8">
      <section
        aria-labelledby="financial-templates-heading"
        className="space-y-6 p-5 sm:p-7 lg:p-8"
      >
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h2
              id="financial-templates-heading"
              className="text-xl font-semibold tracking-tight text-ink"
            >
              {T.title}
            </h2>
            <p className="mt-1 text-sm text-ink-muted">{T.intro}</p>
          </div>
          {isAdmin ? (
            <Link
              href="/settings/financial-templates/new"
              data-testid="new-template"
              className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-on-primary shadow-sm transition-colors hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                className="size-4"
              >
                <path d="M12 5v14M5 12h14" />
              </svg>
              {T.newTemplate}
            </Link>
          ) : null}
        </div>
        <ul className="grid gap-4 md:grid-cols-2" data-testid="template-list">
          {templates.map((t) => {
            const profile = t.definition.taxProfiles.find((item) => item.isDefault);
            const profileRate = profile ? parseFraction(profile.rate) : null;
            return (
              <li key={t.id} className="h-full">
                <article className="group flex h-full flex-col rounded-2xl border border-line bg-surface p-5 shadow-sm transition-[border-color,box-shadow] hover:border-accent/50 hover:shadow-md">
                  <div className="flex min-w-0 items-start gap-4">
                    <SettingsIconTile name="template" tone={t.isDefault ? "strong" : "muted"} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/settings/financial-templates/${t.id}`}
                          className="truncate text-[15px] font-semibold text-ink transition-colors group-hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                        >
                          {t.name}
                        </Link>
                        {t.isDefault ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-accent/20 bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent-strong">
                            <SettingsIcon name="star" className="size-3 fill-current" />
                            {T.defaultBadge}
                          </span>
                        ) : null}
                        {profile && profileRate !== null ? (
                          <span className="rounded-md bg-surface-raised px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                            {messages.financials.taxProfile}: {formatPercent(profileRate)}%
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                  <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line pt-4 text-sm">
                    <div>
                      <dt className="text-xs text-ink-muted">{T.summaryHorizon}</dt>
                      <dd className="mt-1 font-medium text-ink">
                        {messages.financials.yearsCount(t.definition.horizonYears)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-ink-muted">{messages.financials.startMonth}</dt>
                      <dd className="mt-1 font-medium text-ink">
                        {MONTHS[t.definition.fiscalYearStartMonth - 1]}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-ink-muted">{messages.financials.taxProfiles}</dt>
                      <dd className="mt-1 font-medium text-ink">
                        {count(t.definition.taxProfiles.length, "profile")}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-ink-muted">
                        {messages.financials.costCategories}
                      </dt>
                      <dd className="mt-1 font-medium text-ink">
                        {count(t.definition.costCategories.length, "category", "categories")}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-ink-muted">
                        {messages.financials.fundingSources}
                      </dt>
                      <dd className="mt-1 font-medium text-ink">
                        {count(t.definition.fundingSources.length, "source")}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-ink-muted">{T.standardLines}</dt>
                      <dd className="mt-1 font-medium text-ink">
                        {count(t.definition.lines.length, "line")}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-ink-muted">
                        {messages.financials.documents.heading}
                      </dt>
                      <dd className="mt-1 font-medium text-ink">
                        {count(t.definition.documents.length, "document")}
                      </dd>
                    </div>
                  </dl>
                  {isAdmin ? (
                    <footer className="mt-auto flex justify-end pt-4">
                      <Link
                        href={`/settings/financial-templates/${t.id}`}
                        aria-label={`${messages.actions.edit} ${t.name}`}
                        className="inline-flex min-h-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft px-3 text-xs font-medium text-accent-strong transition-colors hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                      >
                        {messages.actions.edit}
                      </Link>
                    </footer>
                  ) : null}
                </article>
              </li>
            );
          })}
        </ul>
        {templates.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line bg-surface-raised/50 px-6 py-12 text-center">
            <div className="mx-auto flex w-fit flex-col items-center">
              <SettingsIconTile name="template" />
            </div>
            <h3 className="mt-3 text-sm font-semibold text-ink">{T.noTemplates}</h3>
            <p className="mx-auto mt-1 max-w-sm text-sm text-ink-muted">{T.emptyTemplates}</p>
            {isAdmin ? (
              <Link
                href="/settings/financial-templates/new"
                className="mt-4 inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-medium text-on-primary hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              >
                <SettingsIcon name="template" className="size-4" />
                {T.createFirstTemplate}
              </Link>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}
