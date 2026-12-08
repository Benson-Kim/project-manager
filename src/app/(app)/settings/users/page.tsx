import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { ListPager } from "@/components/ui/data-view/list-pager";
import { SearchInput } from "@/components/ui/data-view/search-input";
import { auth } from "@/lib/auth/provider";
import { DEFAULT_PAGE_SIZE, parseListParams, totalPages } from "@/lib/list-params";
import { messages } from "@/lib/messages";
import { AddUserButton, UserActions } from "@/modules/auth/components/users-admin";
import { listUsers } from "@/modules/auth/repository/users";
import { USER_SORT, type UserRow } from "@/modules/auth/schemas/user";
import { SettingsIconTile } from "../settings-primitives";

const U = messages.settings.users;

export const metadata: Metadata = { title: `${U.title} — ${messages.app.name}` };

function statusOf(user: UserRow, now = Date.now()): string {
  if (!user.IsActive) return U.deactivated;
  if (user.LockedUntilUtc && user.LockedUntilUtc.getTime() > now) return U.locked;
  if (user.MustChangePassword) return U.mustChangePassword;
  return U.active;
}

/**
 * Settings > Users, Admin only. notFound() for a User keeps the page out of reach, and
 * usp_User_List refuses a non-Admin too, so hiding the link is never the only control.
 */
export default async function UsersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth.requireSession();
  if (session.role !== "Admin") notFound();
  const params = parseListParams(await searchParams, USER_SORT);
  const { rows: users, totalCount } = await listUsers(params, session.userId);
  // eslint-disable-next-line react-hooks/purity -- async Server Component request timestamp
  const now = Date.now();

  return (
    <section className="mx-auto w-full max-w-6xl p-5 pb-8 sm:p-7 lg:p-8">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <SettingsIconTile name="users" />
          <h1 className="text-xl font-semibold tracking-tight text-ink">{U.title}</h1>
        </div>
        <AddUserButton />
      </header>
      <div className="mb-5">
        <SearchInput testId="users-search" placeholder={U.search} />
      </div>
      <div data-testid="users-table" role="table" aria-label={U.title}>
        <div role="rowgroup" className="sr-only">
          <div role="row">
            {[U.displayName, U.username, U.role, U.status, messages.datasheet.actions].map(
              (label) => (
                <span key={label} role="columnheader">
                  {label}
                </span>
              ),
            )}
          </div>
        </div>
        <div role="rowgroup" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {users.map((user) => (
            <article
              key={user.UserId}
              role="row"
              className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-3 rounded-2xl border border-line bg-surface p-5 shadow-sm"
            >
              <div role="cell" className="col-span-2 flex items-start gap-3">
                <SettingsIconTile name="users" />
                <h2 className="min-w-0 flex-1 truncate pt-1 text-base font-semibold text-ink">
                  {user.DisplayName}
                  {user.UserId === session.userId ? (
                    <span className="ml-2 text-sm font-normal text-ink-muted">({U.you})</span>
                  ) : null}
                </h2>
              </div>
              <div role="cell" className="col-span-2 border-t border-line pt-3">
                <span className="text-xs text-ink-muted">{U.username}</span>
                <p className="mt-1 truncate text-sm font-medium text-ink">{user.Username}</p>
              </div>
              <div role="cell">
                <span className="text-xs text-ink-muted">{U.role}</span>
                <p data-testid="user-role" className="mt-1 text-sm font-medium text-ink">
                  {user.RoleName ? U.roles[user.RoleName] : ""}
                </p>
              </div>
              <div role="cell" className="justify-self-end">
                <span className="sr-only">{U.status}</span>
                <Badge value={statusOf(user, now)} />
              </div>
              <div role="cell" className="col-span-2 mt-1 border-t border-line pt-4">
                {user.RoleName ? (
                  <UserActions
                    isSelf={user.UserId === session.userId}
                    user={{
                      userId: user.UserId,
                      username: user.Username,
                      displayName: user.DisplayName,
                      email: user.Email,
                      role: user.RoleName,
                      isActive: user.IsActive,
                      isLocked: Boolean(user.LockedUntilUtc && user.LockedUntilUtc.getTime() > now),
                      rowVer: user.RowVer,
                    }}
                  />
                ) : null}
              </div>
            </article>
          ))}
        </div>
      </div>
      <ListPager
        className="mt-4"
        page={params.page}
        pages={totalPages(totalCount, DEFAULT_PAGE_SIZE)}
      />
    </section>
  );
}
