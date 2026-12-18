"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";

import { useAnnouncer } from "@/components/ui/announcer";
import { Badge } from "@/components/ui/badge";
import { IconButton } from "@/components/ui/data-view/datasheet-cells";
import { ListEditorDialog } from "@/components/ui/data-view/list-editor-dialog";
import { Combobox } from "@/components/ui/form/combobox";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { EDIT_LIST, ListOptions, useLookupLists } from "@/components/ui/lookup-lists";
import { useToast } from "@/components/ui/toast";

import type { PermissionOverride } from "@/lib/auth/rbac";
import { ACCESS_LEVELS, type AccessLevel } from "@/lib/auth/types";
import {
  datasheet as datasheetMessages,
  lookupLists as lookupListsMessages,
} from "@/lib/messages/common";
import { people as peopleMessages, projects as projectsMessages } from "@/lib/messages/projects";
import {
  StakeholderQuickCreate,
  useStakeholderQuickCreate,
} from "@/modules/stakeholders/components/stakeholder-quick-create";
import { setProjectAssigneesAction } from "../actions";
import type { UserOption } from "../repository/user-options";
import type { PermissionTemplate } from "../schemas/permission-template";
import type { ProjectAssigneeRow } from "../schemas/project";
import { highestLevel, syncExternalForUser } from "./permission-matrix";
import {
  PermissionsDialog,
  type PermissionsTarget,
  type SavedPermissions,
} from "./permissions-dialog";
import { notifySaved } from "@/lib/cross-window";

const TITLES = "project-assignee.title" as const;
/** The title a new member starts with, when the list still has it. */
const DEFAULT_TITLE = "Team member";

const accessLabels: Record<AccessLevel, string> = {
  Viewer: projectsMessages.accessViewer,
  Contributor: projectsMessages.accessContributor,
  Manager: projectsMessages.accessManager,
};

/** A person who can join the team: a user account, or a stakeholder name without one. */
interface Person {
  personName: string;
  userId: number | null;
  personId?: number | null;
}

interface Member extends Person {
  role: string;
  accessLevel: AccessLevel;
  isExternal: boolean;
}

const toMember = (a: ProjectAssigneeRow): Member => ({
  role: a.Role,
  personName: a.PersonName,
  userId: a.UserId,
  personId: a.PersonId ?? null,
  accessLevel: a.AccessLevel,
  isExternal: a.IsExternal,
});

/** usp_ProjectAssignee_Set identifies a member by (role, personName). */
const sameSlot = (a: Member, b: Pick<Member, "role" | "personName">) =>
  a.role === b.role && a.personName === b.personName;

const cell = "border border-line p-0 align-middle";
const control =
  "h-control w-full min-w-0 cursor-pointer border-0 bg-transparent px-2 text-sm text-ink hover:bg-surface-sunken focus:bg-surface";

/**
 * Project team (req 0.3, ADR-0021/0024) as an inline grid, like the datasheets:
 * a member's title (the managed list 'project-assignee.title') and access level
 * are edited in place and saved at once; × removes; the bottom row adds a
 * person. The ⚙ opens their per-section permissions in this project. The whole
 * team is saved through usp_ProjectAssignee_Set in one audited transaction,
 * which also stops a manager removing their own access.
 */
export function AssigneesEditor({
  projectId,
  initial,
  users,
  stakeholders,
  canEdit,
  overrides: initialOverrides,
  templates = [],
  actorUserId,
  isAdmin,
  canAddStakeholder,
  directory = [],
}: {
  projectId: number;
  initial: ProjectAssigneeRow[];
  users: UserOption[];
  stakeholders: string[];
  /** People in the directory who have no sign-in account, offered by name with their link. */
  directory?: readonly { personId: number; displayName: string }[];
  canEdit: boolean;
  /** The person picker may create a stakeholder in place (stakeholders:create). */
  canAddStakeholder: boolean;
  /** Each member's permission overrides by user id (loaded for Managers only). */
  overrides: Record<number, PermissionOverride[]>;
  /** Role presets for the permissions dialog (optional for test callers). */
  templates?: PermissionTemplate[];
  actorUserId: number;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const { canEdit: canEditLists, lists } = useLookupLists();
  const [members, setMembers] = useState<Member[]>(initial.map(toMember));
  const [overrides, setOverrides] = useState(initialOverrides);
  const [summary, setSummary] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [permissionsFor, setPermissionsFor] = useState<PermissionsTarget | null>(null);
  const [editingTitles, setEditingTitles] = useState(false);

  const defaultTitle =
    lists[TITLES]?.options.find((o) => o.label === DEFAULT_TITLE)?.label ??
    lists[TITLES]?.options[0]?.label ??
    DEFAULT_TITLE;
  const [picked, setPicked] = useState<Person | null>(null);
  const [newTitle, setNewTitle] = useState(defaultTitle);
  const [newAccess, setNewAccess] = useState<AccessLevel>("Contributor");
  const [newIsExternal, setNewIsExternal] = useState(false);
  const [comboboxKey, setComboboxKey] = useState(0);
  const [pickedValue, setPickedValue] = useState("");
  const [created, setCreated] = useState<string[]>([]);
  const quick = useStakeholderQuickCreate(canEdit && canAddStakeholder);

  // Combobox values: "user:<id>" for accounts, "person:<id>" for directory people without one,
  // "name:<name>" for stakeholders the directory does not hold.
  const people = useMemo(() => {
    const listed = new Set(directory.map((p) => p.displayName));
    return new Map<string, Person>([
      ...users.map((u): [string, Person] => [
        `user:${u.UserId}`,
        { personName: u.DisplayName, userId: u.UserId },
      ]),
      ...directory.map((p): [string, Person] => [
        `person:${p.personId}`,
        { personName: p.displayName, userId: null, personId: p.personId },
      ]),
      ...[...stakeholders, ...created]
        .filter((name) => !listed.has(name))
        .map((name): [string, Person] => [`name:${name}`, { personName: name, userId: null }]),
    ]);
  }, [users, directory, stakeholders, created]);
  const personOptions = useMemo(
    () =>
      [...people].map(([value, person]) => ({
        value,
        label:
          person.userId !== null
            ? person.personName
            : person.personId
              ? peopleMessages.picker.directoryOption(person.personName)
              : projectsMessages.assigneeStakeholderOption(person.personName),
      })),
    [people],
  );

  /** Saves the whole team at once; a refusal restores what was there. */
  const saveTeam = (next: Member[], after?: () => void) => {
    const before = members;
    setMembers(next);
    setSummary(null);
    startTransition(async () => {
      const result = await setProjectAssigneesAction({ projectId, assignees: next });
      if (result.ok) {
        setMembers(result.data.map(toMember));
        announce(projectsMessages.teamSaved);
        after?.();
        router.refresh();
        notifySaved();
      } else {
        setMembers(before);
        setSummary(result.error.message);
      }
    });
  };

  const update = (target: Member, change: Partial<Member>) =>
    saveTeam(members.map((m) => (sameSlot(m, target) ? { ...m, ...change } : m)));

  const toggleExternal = (target: Member, nextExternal: boolean) => {
    if (target.userId === null) return;
    if (!isAdmin && target.userId === actorUserId) return;
    saveTeam(syncExternalForUser(members, target.userId, nextExternal));
  };

  const remove = (target: Member) => saveTeam(members.filter((m) => !sameSlot(m, target)));

  const add = () => {
    if (!picked) return;
    const effectiveExternal =
      picked.userId === null || (!isAdmin && picked.userId === actorUserId) ? false : newIsExternal;
    const member: Member = {
      ...picked,
      role: newTitle,
      accessLevel: picked.userId === null ? "Viewer" : newAccess,
      isExternal: effectiveExternal,
    };
    if (members.some((m) => sameSlot(m, member))) return;
    const base =
      member.userId === null
        ? members
        : syncExternalForUser(members, member.userId, member.isExternal);
    saveTeam([...base, member], () => {
      setPicked(null);
      setPickedValue("");
      setNewIsExternal(false);
      setComboboxKey((k) => k + 1);
      toast({ variant: "success", title: projectsMessages.teamSaved });
    });
  };

  /** A changed level is on every title the person holds, so the Access column follows. */
  const permissionsSaved = (userId: number, saved: SavedPermissions) => {
    const { overrides: theirs, accessLevel } = saved;
    setOverrides((now) => ({ ...now, [userId]: theirs }));
    if (accessLevel) {
      setMembers((now) => now.map((m) => (m.userId === userId ? { ...m, accessLevel } : m)));
    }
  };

  /** Titles select: the managed list, plus "Edit list…" for Admins. */
  const titleSelect = (value: string, label: string, onChange: (title: string) => void) => (
    <select
      aria-label={label}
      value={value}
      disabled={pending}
      onChange={(e) => {
        if (e.target.value === EDIT_LIST) {
          setEditingTitles(true);
          return;
        }
        onChange(e.target.value);
      }}
      className={control}
    >
      <ListOptions list={TITLES} current={value} />
      {canEditLists ? <option value={EDIT_LIST}>{lookupListsMessages.editInline}</option> : null}
    </select>
  );

  return (
    <section
      aria-labelledby="assignees-heading"
      className="flex flex-col gap-4 rounded-md border border-line bg-surface bg-[linear-gradient(to_bottom,var(--surface-raised),var(--surface)_40%)]"
    >
      <h2
        id="assignees-heading"
        className="border-b border-line px-pad py-2 text-base font-semibold text-ink"
      >
        {projectsMessages.assigneesSection}
      </h2>
      {canEdit ? (
        <p className="px-4 text-sm text-ink-muted">{projectsMessages.assigneeAccessHint}</p>
      ) : null}
      <div className="px-4">
        <ErrorSummary message={summary} />
      </div>
      <div className="relative overflow-x-auto px-4 pb-4">
        <table className="w-full border-collapse text-sm" data-testid="assignee-list">
          <thead>
            <tr>
              <th
                scope="col"
                className="border border-line bg-surface-raised px-2 py-2 text-left font-medium text-ink-muted"
              >
                {projectsMessages.assigneeName}
              </th>
              <th
                scope="col"
                className="border border-line bg-surface-raised px-2 py-2 text-left font-medium text-ink-muted"
              >
                {projectsMessages.assigneeTitle}
              </th>
              <th
                scope="col"
                className="border border-line bg-surface-raised px-2 py-2 text-left font-medium text-ink-muted"
              >
                {projectsMessages.assigneeAccess}
              </th>
              {canEdit ? (
                <th
                  scope="col"
                  className="border border-line bg-surface-raised px-2 py-2 text-center font-medium text-ink-muted"
                  title={projectsMessages.externalHint}
                >
                  {projectsMessages.externalBadge}
                </th>
              ) : null}
              {canEdit ? (
                <th scope="col" className="w-20 border border-line bg-surface-raised px-2 py-2">
                  <span className="sr-only">{datasheetMessages.actions}</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {members.length === 0 ? (
              <tr>
                <td
                  colSpan={canEdit ? 5 : 3}
                  className="border border-line px-2 py-3 text-ink-muted"
                >
                  {projectsMessages.noAssignees}
                </td>
              </tr>
            ) : null}
            {members.map((m) => {
              const memberOverrides = m.userId === null ? [] : (overrides[m.userId] ?? []);
              const canManagePermissions =
                canEdit && m.userId !== null && (isAdmin || m.userId !== actorUserId);
              const canToggleExternal =
                canEdit && m.userId !== null && (isAdmin || m.userId !== actorUserId);
              return (
                <tr key={`${m.role}:${m.personName}`}>
                  <td className="border border-line px-2 py-2 text-ink">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span>{m.personName}</span>
                      {m.isExternal ? (
                        <Badge value={projectsMessages.externalBadge} tone="orange" />
                      ) : null}
                    </div>
                  </td>
                  <td className={canEdit ? cell : "border border-line px-2 py-2 text-ink-muted"}>
                    {canEdit
                      ? titleSelect(
                          m.role,
                          projectsMessages.assigneeTitleFor(m.personName),
                          (role) => update(m, { role }),
                        )
                      : m.role}
                  </td>
                  <td
                    className={
                      canEdit && m.userId !== null
                        ? cell
                        : "border border-line px-2 py-2 text-ink-muted"
                    }
                  >
                    {m.userId === null ? (
                      projectsMessages.assigneeNoAccount
                    ) : canEdit ? (
                      <select
                        aria-label={projectsMessages.assigneeAccessFor(m.personName)}
                        value={m.accessLevel}
                        disabled={pending}
                        onChange={(e) => update(m, { accessLevel: e.target.value as AccessLevel })}
                        className={control}
                      >
                        {ACCESS_LEVELS.map((level) => (
                          <option key={level} value={level}>
                            {accessLabels[level]}
                          </option>
                        ))}
                      </select>
                    ) : (
                      accessLabels[m.accessLevel]
                    )}
                  </td>
                  {canEdit ? (
                    <td className="border border-line px-2 py-0 text-center">
                      {m.userId === null ? (
                        <span className="text-ink-muted">—</span>
                      ) : (
                        <input
                          type="checkbox"
                          aria-label={projectsMessages.externalToggleFor(m.personName)}
                          title={
                            canToggleExternal
                              ? projectsMessages.externalHint
                              : projectsMessages.externalSelfNote
                          }
                          checked={m.isExternal}
                          disabled={pending || !canToggleExternal}
                          onChange={(e) => toggleExternal(m, e.target.checked)}
                          className="size-4 cursor-pointer accent-accent disabled:cursor-not-allowed disabled:opacity-50"
                        />
                      )}
                    </td>
                  ) : null}
                  {canEdit ? (
                    <td className="border border-line px-1 py-0">
                      <div className="flex items-center justify-end">
                        {canManagePermissions ? (
                          <span className="relative">
                            <IconButton
                              label={projectsMessages.permissionsFor(m.personName)}
                              onClick={() =>
                                setPermissionsFor({
                                  userId: m.userId!,
                                  personName: m.personName,
                                  accessLevel: highestLevel(
                                    members
                                      .filter((other) => other.userId === m.userId)
                                      .map((other) => other.accessLevel),
                                  ),
                                  isExternal: m.isExternal,
                                  overrides: memberOverrides,
                                })
                              }
                            >
                              <CogIcon />
                            </IconButton>
                            {memberOverrides.length > 0 ? (
                              <span
                                title={projectsMessages.customPermissions}
                                className="absolute top-1.5 right-1 size-2 rounded-full bg-accent"
                              />
                            ) : null}
                          </span>
                        ) : null}
                        <IconButton
                          label={projectsMessages.removeAssignee(m.personName)}
                          onClick={() => remove(m)}
                          disabled={pending}
                        >
                          <path d="M4 4l8 8M12 4l-8 8" />
                        </IconButton>
                      </div>
                    </td>
                  ) : null}
                </tr>
              );
            })}
            {canEdit ? (
              <tr className="bg-surface-raised" data-testid="team-add-row">
                <td className="border border-line p-0">
                  <Combobox
                    key={comboboxKey}
                    name="assigneeName"
                    ariaLabel={projectsMessages.assigneeName}
                    placeholder={projectsMessages.newMemberPlaceholder}
                    inCell
                    options={personOptions}
                    defaultValue={pickedValue}
                    addNew={quick.addNew}
                    onSelect={(option) => {
                      const nextPerson = option ? (people.get(option.value) ?? null) : null;
                      setPicked(nextPerson);
                      if (nextPerson?.userId != null) {
                        const existing = members.find((m) => m.userId === nextPerson.userId);
                        setNewIsExternal(existing ? existing.isExternal : false);
                      } else {
                        setNewIsExternal(false);
                      }
                      if (option) setSummary(null);
                    }}
                  />
                </td>
                <td className={cell}>
                  {titleSelect(
                    newTitle,
                    `${datasheetMessages.newEntry}: ${projectsMessages.assigneeTitle}`,
                    setNewTitle,
                  )}
                </td>
                <td className={cell}>
                  <select
                    aria-label={`${datasheetMessages.newEntry}: ${projectsMessages.assigneeAccess}`}
                    value={picked?.userId === null ? "Viewer" : newAccess}
                    disabled={picked?.userId === null}
                    onChange={(e) => setNewAccess(e.target.value as AccessLevel)}
                    className={control}
                  >
                    {ACCESS_LEVELS.map((level) => (
                      <option key={level} value={level}>
                        {accessLabels[level]}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="border border-line px-2 py-0 text-center">
                  <input
                    type="checkbox"
                    aria-label={`${datasheetMessages.newEntry}: ${projectsMessages.externalToggle}`}
                    title={projectsMessages.externalHint}
                    checked={
                      picked?.userId != null && (isAdmin || picked.userId !== actorUserId)
                        ? newIsExternal
                        : false
                    }
                    disabled={
                      pending ||
                      !picked ||
                      picked.userId === null ||
                      (!isAdmin && picked.userId === actorUserId)
                    }
                    onChange={(e) => setNewIsExternal(e.target.checked)}
                    className="size-4 cursor-pointer accent-accent disabled:cursor-not-allowed disabled:opacity-50"
                  />
                </td>
                <td className="border border-line px-1 py-0">
                  <div className="flex items-center justify-end">
                    <IconButton
                      label={projectsMessages.addAssignee}
                      onClick={add}
                      disabled={!picked || pending}
                      className="text-success"
                    >
                      <path d="M3 8.5l3.5 3.5L13 5" />
                    </IconButton>
                  </div>
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {quick.draft === null ? null : (
        <div className="px-4 pb-4">
          <StakeholderQuickCreate
            projectId={projectId}
            typed={quick.draft}
            onCancel={quick.close}
            onCreated={(option) => {
              const value = `name:${option.name}`;
              setCreated((names) => [...names, option.name]);
              setPicked({ personName: option.name, userId: null });
              setPickedValue(value);
              setComboboxKey((k) => k + 1);
              setSummary(null);
              quick.close();
            }}
          />
        </div>
      )}

      <PermissionsDialog
        projectId={projectId}
        target={permissionsFor}
        templates={templates}
        onClose={() => setPermissionsFor(null)}
        onSaved={permissionsSaved}
      />
      {editingTitles ? (
        <ListEditorDialog
          listKey={TITLES}
          column={projectsMessages.assigneeTitle}
          open
          onOpenChange={(open) => {
            if (!open) setEditingTitles(false);
          }}
        />
      ) : null}
    </section>
  );
}

/** A cog wheel (24-unit outline scaled into IconButton's 16-unit box). */
export function CogIcon() {
  return (
    <g transform="scale(0.6667)" strokeWidth="2.4">
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </g>
  );
}
