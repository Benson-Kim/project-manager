import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { auth } from "@/lib/auth/provider";
import { currencyOrNone, NO_CURRENCY } from "@/lib/currency/currencies";
import { listParamsSchema } from "@/lib/list-params";
import { messages } from "@/lib/messages";
import { parsePositiveInt32 } from "@/lib/parse-int32";
import { orNotFound } from "@/lib/row-access";
import { viewerToday } from "@/lib/viewer-day";
import { ProjectMath } from "@/modules/financials/components/project-math/project-math";
import { getEvmSnapshot, listFinancials } from "@/modules/financials/repository/financials";
import { getProjectMathState } from "@/modules/financials/repository/project-math-state";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { listNonWorkingDays } from "@/modules/todo-items/repository/non-working-days";
import { viewerDaysOff } from "@/modules/todo-items/non-working-days";
import { parseProjectId } from "../../project-id";

export const metadata: Metadata = {
  title: `${messages.financials.projectMath.title} · ${messages.financials.title} — ${messages.app.name}`,
};

const DAY_MS = 86_400_000;

/** A year behind and two ahead around the viewer's today (within usp_NonWorkingDay_List's 1100-day cap). */
function workingDayWindow(todayIso: string) {
  const base = Date.parse(`${todayIso}T00:00:00Z`);
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return { from: iso(base - 365 * DAY_MS), to: iso(base + 730 * DAY_MS) };
}

/** The project's currency: the open financial's (?f=<id>), else the first financial that has one. */
export default async function ProjectMathPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth.requireSession();
  const projectId = parseProjectId((await params).id);
  if (projectId === null) notFound();
  const raw = (await searchParams).f;
  const pickedId = parsePositiveInt32(Array.isArray(raw) ? raw[0] : raw);
  const today = await viewerToday();

  const [rows, saved, allows, notWorked] = await Promise.all([
    orNotFound(listFinancials(listParamsSchema.parse({}), session.userId, projectId, 100)),
    getProjectMathState(projectId, session.userId),
    getProjectPermissions(projectId, session.userId),
    listNonWorkingDays(workingDayWindow(today), session.userId),
  ]);
  if (!allows("financials:read")) notFound();
  // Live figures are a read over other sections; without them the cards still work typed.
  const evm = await getEvmSnapshot(projectId, await viewerToday(), session.userId).catch(
    () => null,
  );
  const currencies = rows.map((row) => ({
    id: row.FinancialId,
    currency: currencyOrNone(row.CurrencyCode),
  }));
  const open = pickedId !== null ? currencies.find((row) => row.id === pickedId) : undefined;
  const currency =
    open?.currency ||
    currencies.find((row) => row.currency !== NO_CURRENCY)?.currency ||
    NO_CURRENCY;

  return (
    <ProjectMath
      projectId={projectId}
      currency={currency}
      nonWorkingDays={viewerDaysOff(notWorked).map((day) => day.day)}
      today={today}
      saved={saved}
      canSave={allows("financials:update")}
      live={{
        projectId,
        evm,
        risksHref: allows("risks-issues:read") ? `/projects/${projectId}/risks-issues` : null,
      }}
    />
  );
}
