import type { Metadata } from "next";
import { SearchInput } from "@/components/ui/data-view/search-input";
import { auth } from "@/lib/auth/provider";
import { flattenSearchParams } from "@/lib/list-params";
import { safeErrorMeta } from "@/lib/log";
import { messages } from "@/lib/messages";
import { PeopleDirectory } from "@/modules/people/components/people-directory";
import { listPeople } from "@/modules/people/repository/people";
import type { Person } from "@/modules/people/schemas/person";
import { listProjectOptions } from "@/modules/projects/repository/projects";
import { SettingsIconTile } from "../settings-primitives";

const P = messages.people;

export const metadata: Metadata = { title: `${P.title} — ${messages.app.name}` };

async function loadPeople(
  search: string | undefined,
  includeInactive: boolean,
  actorUserId: number,
): Promise<Person[] | null> {
  try {
    return await listPeople({ search, includeInactive }, actorUserId);
  } catch (err) {
    console.error("[settings.people] failed:", safeErrorMeta(err));
    return null;
  }
}

/**
 * Settings > People: everyone this deployment knows, signed-in or not. Everyone may read it, with
 * email addresses and rates masked by the proc for those who may not see them; an administrator or
 * a project manager adds people, and only an administrator changes, merges or offboards others.
 */
export default async function PeoplePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth.requireSession();
  const flat = flattenSearchParams(await searchParams);
  const showingLeft = flat.left === "1";
  const isAdmin = session.role === "Admin";
  const [people, projects] = await Promise.all([
    loadPeople(flat.q, showingLeft, session.userId),
    isAdmin ? [] : listProjectOptions(session.userId).catch(() => []),
  ]);
  const canAdd = isAdmin || projects.some((project) => project.access === "Manager");

  return (
    <section className="mx-auto w-full max-w-6xl p-5 pb-8 sm:p-7 lg:p-8">
      <header className="mb-6 flex min-w-0 items-center gap-3">
        <SettingsIconTile name="users" />
        <h1 className="text-xl font-semibold tracking-tight text-ink">{P.title}</h1>
      </header>
      <div className="mb-5">
        <SearchInput testId="people-search" placeholder={P.search} />
      </div>
      {people === null ? (
        <p className="text-sm text-ink-muted" role="status">
          {P.unavailable}
        </p>
      ) : (
        <PeopleDirectory
          people={people}
          actorUserId={session.userId}
          isAdmin={isAdmin}
          canAdd={canAdd}
          showingLeft={showingLeft}
        />
      )}
    </section>
  );
}
