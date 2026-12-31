"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { useAnnouncer } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Select } from "@/components/ui/form/inputs";
import { useUnsavedPart } from "@/components/ui/form/unsaved-scope";
import { useToast } from "@/components/ui/toast";
import { PANEL_BODY, PANEL_SHELL } from "@/components/ui/panel-styles";
import { actions, app, feedback } from "@/lib/messages/common";
import { meetings } from "@/lib/messages/meetings";
import { stakeholders } from "@/lib/messages/projects";
import { PersonPicker } from "@/modules/people/components/person-picker";
import { StakeholderQuickCreate } from "@/modules/stakeholders/components/stakeholder-quick-create";
import { TeamMemberAdder } from "@/modules/stakeholders/components/team-member-adder";
import { getLastMeetingAttendeesAction, setParticipantsAction } from "../actions";
import type { MeetingRoster, RosterEntry } from "../schemas/meeting";
import {
  ATTENDANCE,
  attendNewMember,
  attendanceCounts,
  attendanceOf,
  chairChanged,
  chairOf,
  choicesAfterSave,
  choose,
  filterRoster,
  guestEntry,
  guestProblem,
  hasChanges,
  isGuest,
  participantsPayload,
  personKey,
  pickChair,
  rosterAfterSave,
  type Attendance,
  type Chair,
  type Choices,
} from "../schemas/participant-roster";
import { notifySaved } from "@/lib/cross-window";
import { useEditGate } from "@/modules/edit-sessions/components/edit-presence";

const M = meetings;
const NO_CHOICES: Choices = new Map();
const INPUT = "min-h-control w-full rounded-md border border-line bg-surface px-3 text-sm text-ink";

/**
 * The workspace's participant panel (checklist rows 13 and 54): every
 * stakeholder of the project with Not invited / Attended / Apology, the
 * meeting's guests, a search and the counts. Save sends the whole list once,
 * with the stamp the roster was read with, so a change made by someone else
 * since is a CONFLICT with a reload. A newer roster from a page refresh
 * replaces the panel's own unless it holds unsaved choices; then the save
 * conflicts instead of the choices silently landing on someone else's change.
 * An older roster (two refreshes finishing out of order) is ignored.
 *
 * A guest, someone who is not a stakeholder of the project, is typed in by
 * name and organization and joins the list as attended, unsaved, until Save
 * stores them. Not invited drops an unsaved guest and uninvites a saved one,
 * whose row Set removes.
 *
 * Add member makes a new stakeholder in a pop-up on this page; they join the list as attended,
 * unsaved, once the refreshed roster lists them.
 *
 * One of them may be marked as chairing the meeting, which the minutes and the printed copy name;
 * dropping that person from the meeting leaves nobody chairing.
 */
export function ParticipantsPanel({
  meetingId,
  projectId,
  roster,
  canEdit: mayEdit,
  canAddStakeholder,
  headingId,
}: {
  meetingId: number;
  projectId: number;
  roster: MeetingRoster;
  canEdit: boolean;
  canAddStakeholder: boolean;
  headingId: string;
}) {
  const canEdit = useEditGate(mayEdit);
  const router = useRouter();
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const [base, setBase] = useState(roster);
  const [seen, setSeen] = useState(roster);
  const [choices, setChoices] = useState<Choices>(NO_CHOICES);
  const [picked, setPicked] = useState<Chair | undefined>(undefined);
  const [drafts, setDrafts] = useState<RosterEntry[]>([]);
  const [query, setQuery] = useState("");
  const [summary, setSummary] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [pending, startTransition] = useTransition();
  const [importPending, setImportPending] = useState(false);
  const [addingMember, setAddingMember] = useState(false);
  const [newMember, setNewMember] = useState<number | null>(null);
  const canAddMember = canEdit && canAddStakeholder;
  const entries = drafts.length === 0 ? base.entries : [...base.entries, ...drafts];
  const chair = chairOf(entries, choices, picked);
  const chairLabel = entries.find((entry) => personKey(entry) === chair)?.Label ?? null;
  const dirty = canEdit && (hasChanges(entries, choices) || chairChanged(entries, choices, picked));
  const { markClean } = useUnsavedPart("meeting-participants", dirty);
  const searchId = useId();

  // A roster read with the panel's own stamp is the same state (another refresh
  // finished); an older one lost a race with a save and is ignored; a newer one
  // replaces the panel's state only when nothing is unsaved.
  if (seen !== roster) {
    setSeen(roster);
    if (roster.stamp === base.stamp) {
      setBase(roster);
    } else if (roster.stamp > base.stamp && !dirty) {
      setBase(roster);
      setChoices(NO_CHOICES);
      setPicked(undefined);
    }
  }

  if (newMember !== null) {
    const attended = attendNewMember(entries, choices, newMember);
    if (attended) {
      setNewMember(null);
      setChoices(attended);
    }
  }

  const visible = filterRoster(entries, query);
  const counts = attendanceCounts(entries, choices);

  const pick = (entry: RosterEntry, attendance: Attendance) => {
    if (attendance === "none" && isGuest(entry) && entry.MeetingParticipantId === null) {
      const key = personKey(entry);
      setDrafts((current) => current.filter((draft) => personKey(draft) !== key));
      setChoices((current) => {
        const next = new Map(current);
        next.delete(key);
        return next;
      });
      return;
    }
    setChoices((current) => choose(current, entry, attendance));
  };

  const removeEntry = (entry: RosterEntry) => {
    if (isGuest(entry) && entry.MeetingParticipantId === null) {
      const key = personKey(entry);
      setDrafts((current) => current.filter((draft) => personKey(draft) !== key));
      setChoices((current) => {
        const next = new Map(current);
        next.delete(key);
        return next;
      });
      return;
    }
    setChoices((current) => choose(current, entry, "none"));
  };

  const addGuest = (name: string, organization: string, personId: string): string | null => {
    const problem = guestProblem(entries, name, organization);
    if (problem) return M.guestProblem[problem];
    const draft = guestEntry(name, organization, { GuestPersonId: Number(personId) || undefined });
    setDrafts((current) => [...current, draft]);
    setChoices((current) => choose(current, draft, "attended"));
    announce(M.guestAdded(draft.Label));
    return null;
  };

  const handleImportFromLast = async () => {
    setImportPending(true);
    try {
      const result = await getLastMeetingAttendeesAction({ meetingId, projectId });
      if (!result.ok) {
        toast({ variant: "error", title: result.error.message });
        return;
      }
      if (!result.data || result.data.attendees.length === 0) {
        toast({ variant: "warning", title: M.noPreviousMeeting });
        return;
      }

      let addedCount = 0;
      let nextChoices = new Map(choices);
      const nextDrafts = [...drafts];
      const existingLabels = new Set(entries.map((e) => e.Label.toLowerCase()));

      for (const att of result.data.attendees) {
        if (att.StakeholderId !== null) {
          const match = entries.find((e) => e.StakeholderId === att.StakeholderId);
          if (match) {
            const currentAtt = attendanceOf(match, nextChoices);
            if (currentAtt !== "attended") {
              nextChoices = choose(nextChoices, match, "attended");
              addedCount++;
            }
          }
        } else {
          // Guest
          if (!existingLabels.has(att.Label.toLowerCase())) {
            const [name, ...orgParts] = att.Label.split(" - ");
            const org = orgParts.join(" - ");
            const draft = guestEntry(name.trim(), org.trim(), { CarriedOver: true });
            nextDrafts.push(draft);
            nextChoices = choose(nextChoices, draft, "attended");
            existingLabels.add(att.Label.toLowerCase());
            addedCount++;
          }
        }
      }

      if (addedCount === 0) {
        toast({ variant: "info", title: M.allAttendeesImported });
        return;
      }

      setDrafts(nextDrafts);
      setChoices(nextChoices);
      toast({ variant: "success", title: M.importedAttendees(addedCount) });
      announce(M.importedAttendees(addedCount));
    } finally {
      setImportPending(false);
    }
  };

  const chooseChair = (key: Chair) => {
    const next = pickChair(entries, choices, key);
    setChoices(next.choices);
    setPicked(next.picked);
  };

  const toggleChair = (entry: RosterEntry) => {
    const key = personKey(entry);
    chooseChair(chair === key ? null : key);
  };

  const reload = () => {
    setBase(seen);
    setDrafts([]);
    setChoices(NO_CHOICES);
    setPicked(undefined);
    setSummary(null);
    setConflict(false);
    markClean();
    router.refresh();
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!dirty) return;
    setSummary(null);
    setConflict(false);
    const sent = choices;
    const sentEntries = entries;
    const sentDrafts = drafts;
    startTransition(async () => {
      const result = await setParticipantsAction({
        meetingId,
        stamp: base.stamp,
        participants: participantsPayload(sentEntries, sent, chair),
      });
      if (result.ok) {
        // The radios stay live during the save: picks made meanwhile are kept
        // over what was stored, so the panel stays dirty until they are saved.
        const stored = result.data
          ? rosterAfterSave(sentEntries, result.data.participants)
          : sentEntries;
        if (result.data) {
          setBase({ entries: stored, stamp: result.data.participantsStamp });
          setDrafts((current) => current.filter((draft) => !sentDrafts.includes(draft)));
        }
        setChoices((current) => choicesAfterSave(sentEntries, stored, sent, current));
        setPicked(undefined);
        toast({ variant: "success", title: feedback.saved });
        announce(feedback.saved);
        router.refresh();
        notifySaved();
      } else if (result.error.code === "UNAUTHENTICATED") {
        router.push("/login?reason=expired");
      } else {
        setSummary(result.error.message);
        if (result.error.code === "CONFLICT") setConflict(true);
      }
    });
  };

  return (
    <section className={PANEL_SHELL} data-testid="participants-panel" aria-labelledby={headingId}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-2.5">
        <div className="flex items-center gap-2">
          <h2
            id={headingId}
            className="text-xs font-semibold uppercase tracking-wide text-ink-muted"
          >
            {M.participants}
          </h2>
          <span className="text-xs text-ink-muted" data-testid="participant-counts">
            {M.attendedCount(counts.attended)} · {M.apologyCount(counts.apologies)}
          </span>
          {chairLabel && !canEdit ? (
            <span className="text-xs font-medium text-ink" data-testid="participant-chair-name">
              {M.chairedBy}: {chairLabel}
            </span>
          ) : null}
        </div>
        {canEdit ? (
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              pending={importPending}
              onClick={handleImportFromLast}
              className="min-h-mini px-2.5 py-0.5 text-xs font-semibold"
            >
              ⬆ {M.importFromLast}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                const el = document.querySelector<HTMLInputElement>(
                  `[id="${searchId}-guest-name"] input[role="combobox"], [id="${searchId}-guest-name"] input[name]:not([type="hidden"])`,
                );
                el?.focus();
                el?.scrollIntoView({ behavior: "smooth", block: "center" });
              }}
              className="min-h-mini px-2.5 py-0.5 text-xs font-semibold"
            >
              + {M.guest.split(",")[0]}
            </Button>
            {canAddMember ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() => setAddingMember(true)}
                data-testid="participants-add-member"
                className="min-h-mini px-2.5 py-0.5 text-xs font-semibold"
              >
                + {M.member}
              </Button>
            ) : (
              <Link
                href={`/projects/${projectId}/stakeholders`}
                className="inline-flex min-h-mini items-center rounded-md border border-line bg-surface px-2.5 py-0.5 text-xs font-semibold text-ink transition-colors hover:bg-surface-soft"
              >
                + {M.member}
              </Link>
            )}
            <TeamMemberAdder
              projectId={projectId}
              onAdded={(stakeholderId) => {
                setNewMember(stakeholderId);
                router.refresh();
                notifySaved();
              }}
            />
          </div>
        ) : null}
      </div>
      {canAddMember && addingMember ? (
        <StakeholderQuickCreate
          projectId={projectId}
          typed=""
          title={M.addMember}
          onCreated={(option) => {
            setAddingMember(false);
            setNewMember(option.stakeholderId);
          }}
          onCancel={() => setAddingMember(false)}
        />
      ) : null}

      <div className={PANEL_BODY}>
        <ErrorSummary message={summary} />
        {conflict ? (
          <div>
            <Button type="button" variant="secondary" onClick={reload}>
              {M.reload}
            </Button>
          </div>
        ) : null}
        {base.entries.length === 0 ? (
          <div className="flex flex-col gap-1 text-sm text-ink-muted">
            <p>{M.noStakeholders}</p>
            <Link
              href={`/projects/${projectId}/stakeholders`}
              className="inline-flex min-h-control items-center font-medium text-accent"
            >
              {stakeholders.viewStakeholders}
            </Link>
          </div>
        ) : null}
        {entries.length > 0 ? (
          <div className="flex flex-col gap-1">
            <label htmlFor={searchId} className="text-sm font-medium text-ink">
              {M.searchParticipants}
            </label>
            <input
              id={searchId}
              type="search"
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              data-testid="participant-search"
              className={INPUT}
            />
          </div>
        ) : null}
        {canEdit ? <GuestForm idPrefix={searchId} onAdd={addGuest} /> : null}
        {entries.length > 0 ? (
          <form
            noValidate
            onSubmit={onSubmit}
            aria-labelledby={headingId}
            className="flex flex-col gap-4"
          >
            {canEdit ? (
              <div className="flex flex-wrap items-center gap-2" data-testid="chair-picker">
                <label htmlFor={`${searchId}-chair`} className="text-sm font-medium text-ink">
                  {M.chairedBy}
                </label>
                <div className="w-full sm:max-w-xs">
                  <Select
                    id={`${searchId}-chair`}
                    data-testid="chair-select"
                    value={chair ?? ""}
                    aria-describedby={`${searchId}-chair-hint`}
                    onChange={(event) => chooseChair(event.target.value || null)}
                  >
                    <option value="">{M.noChair}</option>
                    {entries
                      .filter((entry) => !entry.IsHistorical)
                      .map((entry) => (
                        <option key={personKey(entry)} value={personKey(entry)}>
                          {entry.Label}
                        </option>
                      ))}
                  </Select>
                </div>
                <p id={`${searchId}-chair-hint`} className="text-xs text-ink-muted">
                  {M.chairPickHint}
                </p>
              </div>
            ) : null}
            {!canEdit ? (
              <p id={`${searchId}-read-only`} className="sr-only">
                {app.readOnly}
              </p>
            ) : null}
            {visible.length === 0 ? (
              <p className="text-sm text-ink-muted">{M.noParticipantMatch}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line">
                {visible.map((entry) => (
                  <li key={personKey(entry)} className="py-2 first:pt-0">
                    <ParticipantRow
                      entry={entry}
                      attendance={attendanceOf(entry, choices)}
                      isChair={chair === personKey(entry)}
                      onChair={canEdit ? toggleChair : undefined}
                      disabled={!canEdit || entry.IsHistorical}
                      describedBy={canEdit ? undefined : `${searchId}-read-only`}
                      onPick={pick}
                      onRemove={canEdit ? removeEntry : undefined}
                    />
                  </li>
                ))}
              </ul>
            )}
            {canEdit ? (
              <div>
                <Button
                  type="submit"
                  pending={pending}
                  disabled={!dirty}
                  data-testid="participants-save"
                >
                  {actions.save}
                </Button>
              </div>
            ) : null}
          </form>
        ) : null}
      </div>
    </section>
  );
}

/** Name and organization of someone who is not a stakeholder; Enter adds them. */
function GuestForm({
  idPrefix,
  onAdd,
}: {
  idPrefix?: string;
  onAdd: (name: string, organization: string, personId: string) => string | null;
}) {
  const generatedId = useId();
  const id = idPrefix ? `${idPrefix}-guest` : generatedId;
  const [name, setName] = useState("");
  const [personId, setPersonId] = useState("");
  // The picker keeps its own text; a new key empties it for the next guest.
  const [added, setAdded] = useState(0);
  const [organization, setOrganization] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const problem = onAdd(name, organization, personId);
    setError(problem);
    if (problem) return;
    setName("");
    setPersonId("");
    setAdded((n) => n + 1);
    setOrganization("");
  };
  return (
    <form
      noValidate
      onSubmit={submit}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-hint`}
      className="flex flex-col gap-2 rounded-md border border-line p-3"
      data-testid="guest-form"
    >
      <div className="flex flex-col gap-0.5">
        <p id={`${id}-title`} className="text-sm font-medium text-ink">
          {M.addGuest}
        </p>
        <p id={`${id}-hint`} className="text-xs text-ink-muted">
          {M.addGuestHint}
        </p>
      </div>
      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <div id={`${id}-name`} data-testid="guest-name">
          <Field label={M.guestName} name="guestName">
            <PersonPicker
              key={added}
              personIdName="guestPersonId"
              textName="guestName"
              keepName
              onValue={(text, picked) => {
                setName(text);
                setPersonId(picked);
              }}
            />
          </Field>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-organization`} className="text-sm text-ink">
            {M.guestOrganization}
          </label>
          <input
            id={`${id}-organization`}
            value={organization}
            onChange={(event) => setOrganization(event.target.value)}
            maxLength={255}
            autoComplete="organization"
            data-testid="guest-organization"
            className={INPUT}
          />
        </div>
        <Button type="submit" variant="secondary" data-testid="guest-add">
          {M.addGuestAction}
        </Button>
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </form>
  );
}

/** One person: a radio group named by their label, with a toggle for who chairs. */
function ParticipantRow({
  entry,
  attendance,
  isChair,
  disabled,
  describedBy,
  onPick,
  onChair,
  onRemove,
}: {
  entry: RosterEntry;
  attendance: Attendance;
  isChair: boolean;
  disabled: boolean;
  describedBy?: string;
  onPick: (entry: RosterEntry, attendance: Attendance) => void;
  onChair?: (entry: RosterEntry) => void;
  onRemove?: (entry: RosterEntry) => void;
}) {
  const name = useId();
  const guest = isGuest(entry);

  let displayName = entry.Label;
  let roleOrg = "";
  if (guest) {
    displayName = entry.GuestName || entry.Label;
    roleOrg = entry.GuestOrganization || "";
  } else {
    const parts = entry.Label.split(" - ");
    displayName = parts[0];
    roleOrg = parts.slice(1).join(" - ");
  }

  let statusBorder = "border-l-4 border-transparent hover:bg-surface-soft";
  if (attendance === "attended") {
    statusBorder = "border-l-4 border-emerald-500 bg-emerald-50/40";
  } else if (attendance === "apology") {
    statusBorder = "border-l-4 border-amber-500 bg-amber-50/40";
  }

  return (
    <fieldset
      disabled={disabled}
      aria-describedby={describedBy}
      data-testid="participant-row"
      className={`group flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 rounded-md px-3 py-2 transition-colors min-w-0 ${statusBorder}`}
    >
      <legend className="sr-only">
        {entry.Label}
        {guest ? ` - ${M.guest}` : ""}
        {isChair ? ` - ${M.chair}` : ""}
        {entry.IsHistorical ? ` - ${M.historical}` : ""}
      </legend>

      <div className="flex flex-col min-w-0 flex-1">
        <span className="block truncate text-sm text-ink" title={displayName}>
          {displayName}
        </span>
        {guest ? (
          <span className="block truncate text-xs text-ink-muted">
            {roleOrg ? `${roleOrg} · ` : ""}
            {M.guest}
          </span>
        ) : roleOrg ? (
          <span className="block truncate text-xs text-ink-muted" title={roleOrg}>
            {roleOrg}
          </span>
        ) : null}
        {entry.IsHistorical ? (
          <span className="block text-xs text-ink-muted">{M.historical}</span>
        ) : null}
      </div>

      <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">
        {onChair ? (
          <button
            type="button"
            aria-pressed={isChair}
            onClick={() => onChair(entry)}
            data-testid="participant-chair"
            title={M.chairHint}
            className={`inline-flex min-h-6 shrink-0 items-center rounded border px-1.5 py-0.5 text-[10px] font-bold capitalize tracking-wider transition-colors ${
              isChair
                ? "border-accent bg-accent text-white"
                : "border-line text-ink-muted hover:bg-surface-soft hover:text-ink"
            }`}
          >
            {M.chair}
          </button>
        ) : isChair ? (
          <span
            data-testid="participant-chair"
            className="shrink-0 rounded border border-accent bg-accent px-1.5 py-0.5 text-[10px] font-bold capitalize tracking-wider text-white"
          >
            {M.chair}
          </span>
        ) : null}

        {guest ? (
          <span className="rounded px-1.5 py-0.5 text-[10px] font-bold capitalize tracking-wider border border-purple-200 text-purple-700 bg-purple-50 shrink-0">
            {M.guest.split(",")[0]}
          </span>
        ) : (
          <span className="rounded px-1.5 py-0.5 text-[10px] font-bold capitalize tracking-wider border border-indigo-200 text-indigo-700 bg-indigo-50 shrink-0">
            {M.member}
          </span>
        )}

        <div className="inline-flex rounded border border-line bg-surface overflow-hidden">
          {ATTENDANCE.map((value) => {
            const isChecked = attendance === value;
            let activeStyle = "";
            if (isChecked) {
              if (value === "attended") activeStyle = "bg-emerald-700 text-white font-semibold";
              else if (value === "apology") activeStyle = "bg-amber-700 text-white font-semibold";
              else activeStyle = "bg-slate-600 text-white font-semibold";
            } else {
              activeStyle = "text-ink-muted hover:bg-surface-soft hover:text-ink";
            }
            return (
              <label
                key={value}
                className={`relative flex min-h-mini cursor-pointer items-center justify-center px-2.5 py-1 text-xs border-r border-line last:border-r-0 transition-colors has-focus-visible:z-10 has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-focus ${activeStyle}`}
              >
                <input
                  type="radio"
                  name={name}
                  value={value}
                  checked={isChecked}
                  onChange={() => onPick(entry, value)}
                  className="absolute inset-0 m-0 cursor-pointer appearance-none opacity-0"
                />
                <span>{M.attendance[value]}</span>
              </label>
            );
          })}
        </div>

        {onRemove && !disabled ? (
          <button
            type="button"
            onClick={() => onRemove(entry)}
            aria-label={`${actions.delete} ${displayName}`}
            title={actions.delete}
            className="flex size-mini items-center justify-center rounded text-base leading-none text-ink-muted opacity-0 transition-opacity hover:bg-danger-soft hover:text-danger focus:opacity-100 focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100"
          >
            ×
          </button>
        ) : (
          <span className="w-7" />
        )}
      </div>
    </fieldset>
  );
}
