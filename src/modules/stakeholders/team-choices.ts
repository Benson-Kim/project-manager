import { stakeholders as stakeholdersMessages } from "@/lib/messages/projects";
import { pickerChoices, type PersonOption } from "@/modules/people/schemas/person-ref";
import type { StakeholderOption, TeamCandidate } from "./repository/stakeholder-options";

const PREFIX = "member:";

export function memberChoices(candidates: readonly TeamCandidate[]) {
  return candidates.map((c) => ({
    value: `${PREFIX}${c.personId}`,
    label: stakeholdersMessages.teamMemberOption(c.name),
  }));
}

export function memberOf(
  candidates: readonly TeamCandidate[],
  value: string,
): TeamCandidate | undefined {
  return candidates.find((c) => value === `${PREFIX}${c.personId}`);
}

const nameKey = (name: string) => name.trim().replace(/\s+/g, " ").toLocaleLowerCase();

/**
 * Directory people offered beside a project's stakeholders and team. Someone already listed by
 * name is left out, unless several people share the name and one of them has to be picked.
 */
export function directoryChoices(people: readonly PersonOption[], listed: readonly string[]) {
  const taken = new Set(listed.map(nameKey));
  const shared = new Map<string, number>();
  for (const person of people.filter((p) => p.isActive)) {
    const key = nameKey(person.displayName);
    shared.set(key, (shared.get(key) ?? 0) + 1);
  }
  return pickerChoices(people, null)
    .filter((c) => !taken.has(nameKey(c.name)) || (shared.get(nameKey(c.name)) ?? 0) > 1)
    .map((c) => ({
      value: `person:${c.value}`,
      label: c.label,
      name: c.name,
      personId: Number(c.value),
    }));
}

/** The options with those made since the page loaded, none twice. */
export function withMade(
  options: readonly StakeholderOption[],
  made: readonly StakeholderOption[],
): StakeholderOption[] {
  const ids = new Set(options.map((o) => o.stakeholderId));
  return [...options, ...made.filter((o) => !ids.has(o.stakeholderId))];
}

export interface MemberPickHandlers {
  ensure: (personId: number) => Promise<StakeholderOption | string | null>;
  /** What the box holds now, as soon as it changes and again once a member has an id. */
  heard: (choice: PickChoice | null) => void;
  made: (saved: PickChoice) => void;
  failed: (message: string) => void;
}

export interface PickChoice {
  value: string;
  label: string;
}

/**
 * One single-choice box's picks. A member is heard at once under their own value, which no save
 * accepts, so saving before their stakeholder exists is refused instead of keeping the old person.
 * An answer for an earlier pick is dropped.
 */
export function createMemberPick() {
  let current: string | null = null;
  let latest: MemberPickHandlers;
  const handlers = () => latest;
  return {
    listen(next: MemberPickHandlers) {
      latest = next;
    },
    async pick(choice: PickChoice | null, member: TeamCandidate | undefined) {
      current = choice?.value ?? null;
      handlers().heard(choice);
      if (!choice || !member) return;
      const made = await handlers().ensure(member.personId);
      if (current !== choice.value) return;
      if (typeof made !== "object" || made === null) {
        handlers().failed(made ?? stakeholdersMessages.teamMemberNotAdded(member.name));
        return;
      }
      const saved = { value: String(made.stakeholderId), label: made.name };
      current = saved.value;
      handlers().made(saved);
      handlers().heard(saved);
    },
  };
}

export interface TeamFillHandlers<Details> {
  load: (
    personId: number,
  ) => Promise<{ ok: true; data: Details } | { ok: false; error: { message: string } }>;
  /** The details shown, or null while none are; `value` is what the box holds. */
  filled: (value: string, details: Details | null) => void;
  failed: (message: string) => void;
}

/** The "fill from a team member" box: only the latest choice's answer is used. */
export function createTeamFill<Details>() {
  let current = "";
  let latest: TeamFillHandlers<Details>;
  const handlers = () => latest;
  async function choose(value: string, name: string) {
    current = value;
    handlers().filled(value, null);
    if (value === "") return;
    let result: Awaited<ReturnType<TeamFillHandlers<Details>["load"]>> | null = null;
    try {
      result = await handlers().load(Number(value));
    } catch {
      result = null;
    }
    if (current !== value) return;
    if (result?.ok) return handlers().filled(value, result.data);
    current = "";
    handlers().failed(result?.error.message ?? stakeholdersMessages.teamMemberNotAdded(name));
    handlers().filled("", null);
  }
  return {
    choose,
    listen(next: TeamFillHandlers<Details>) {
      latest = next;
    },
  };
}

/** What the box submits: nothing a save accepts until the chosen member's details are shown. */
export function teamFillSubmits(chosen: string, shown: boolean): string {
  return chosen === "" || shown ? chosen : `${PREFIX}${chosen}`;
}
