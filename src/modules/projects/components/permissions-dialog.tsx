"use client";

import { useRef, useState, useTransition } from "react";
import { useAnnouncer } from "@/components/ui/announcer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SearchBox } from "@/components/ui/data-view/search-input";
import { Dialog } from "@/components/ui/dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { UnsavedChangesScope, useUnsavedPart } from "@/components/ui/form/unsaved-scope";
import { SaveButton } from "@/components/ui/save-button";
import { EmptyState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { ToolbarHint } from "@/components/ui/toolbar-hint";
import type { OverridableModule, PermissionOverride } from "@/lib/auth/rbac";
import { ACCESS_LEVELS, type AccessLevel } from "@/lib/auth/types";
import { notifySaved } from "@/lib/cross-window";
import { actions as actionsMessages, errors as errorsMessages } from "@/lib/messages/common";
import { projects as projectsMessages } from "@/lib/messages/projects";
import { setProjectPermissionsAction } from "../actions";
import type { PermissionTemplate } from "../schemas/permission-template";
import { PermissionGrid } from "./permission-grid";
import {
  changedSections,
  choicesFrom,
  draftFromTemplate,
  draftOverrides,
  groupsInView,
  hasChanges,
  type Draft,
} from "./permission-matrix";

const P = projectsMessages.permissions;

const ACCESS_LABELS: Record<AccessLevel, string> = {
  Viewer: projectsMessages.accessViewer,
  Contributor: projectsMessages.accessContributor,
  Manager: projectsMessages.accessManager,
};

export interface PermissionsTarget {
  userId: number;
  personName: string;
  /** The highest level of their titles in the project, which is what the procs enforce. */
  accessLevel: AccessLevel;
  isExternal: boolean;
  overrides: PermissionOverride[];
}

export interface SavedPermissions {
  overrides: PermissionOverride[];
  /** Set only when the level changed: every title the person holds has it now. */
  accessLevel?: AccessLevel;
}

interface PermissionsWindowProps {
  projectId: number;
  target: PermissionsTarget;
  templates: readonly PermissionTemplate[];
  onClose: () => void;
  onSaved: (userId: number, saved: SavedPermissions) => void;
}

/**
 * "Permissions: <person>" — the team's cog (ADR-0024, ADR-0099). Each section's View, Add, Edit
 * and Delete follow the access level or are allowed / denied for this person in this project.
 * The level itself, alone or with a role preset, is picked here too and saved with them. Only the
 * differences are saved (dbo.usp_ProjectPermission_Set); the procs enforce them on every read and
 * write. Cancel drops the changes; ✕, Escape and a press outside ask first.
 */
export function PermissionsDialog({
  target,
  ...rest
}: Omit<PermissionsWindowProps, "target"> & { target: PermissionsTarget | null }) {
  return target ? (
    <UnsavedChangesScope key={target.userId}>
      <PermissionsWindow target={target} {...rest} />
    </UnsavedChangesScope>
  ) : null;
}

/** What a hover hint belongs to. A name shows its own in full only when the row cuts it off. */
function hintedPart(target: EventTarget | null): HTMLElement | null {
  const part = target instanceof Element ? target.closest<HTMLElement>("[data-hint]") : null;
  if (!part || part.dataset.hintIfCut === undefined) return part;
  const text = part.querySelector("[data-cut]");
  return text && text.scrollWidth > text.clientWidth ? part : null;
}

function PermissionsWindow({
  projectId,
  target,
  templates,
  onClose,
  onSaved,
}: PermissionsWindowProps) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [saved] = useState<Draft>(() => ({
    level: target.accessLevel,
    choices: choicesFrom(target.overrides),
  }));
  const [draft, setDraft] = useState(saved);
  const [preset, setPreset] = useState<PermissionTemplate | null>(null);
  const [search, setSearch] = useState("");
  // "Overrides only": the sections it lets through, or null when it is off. One that is reset
  // stays until the filter is off, so the next row does not slide under the mouse.
  const [only, setOnly] = useState<ReadonlySet<OverridableModule> | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const { toast } = useToast();
  const { announce } = useAnnouncer();

  const dirty = hasChanges(saved, draft);
  const { leave } = useUnsavedPart("permissions", dirty);
  const count = draftOverrides(draft).length;

  const change = (next: Draft, from: PermissionTemplate | null = null) => {
    setDraft(next);
    setPreset(from);
    setSummary(null);
    setOnly((shown) => shown && new Set([...shown, ...changedSections(next)]));
  };

  const pick = (value: string) => {
    const level = ACCESS_LEVELS.find((each) => each === value);
    if (level) return change({ ...draft, level });
    const template = templates.find((each) => String(each.permissionTemplateId) === value);
    if (template) change(draftFromTemplate(template), template);
  };

  const save = () =>
    startTransition(async () => {
      const accessLevel = draft.level === saved.level ? undefined : draft.level;
      try {
        const result = await setProjectPermissionsAction({
          projectId,
          userId: target.userId,
          overrides: draftOverrides(draft),
          accessLevel,
        });
        if (!result.ok) {
          setSummary(result.error.message);
          return;
        }
        onSaved(target.userId, { overrides: result.data, accessLevel });
        toast({ variant: "success", title: P.saved(target.personName) });
        announce(P.saved(target.personName));
        notifySaved();
        onClose();
      } catch {
        setSummary(errorsMessages.INTERNAL);
      }
    });

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) leave(onClose);
      }}
      onEscapeKeyDown={(event) => {
        // An open menu hears the same key after this, and is all it closes.
        if (document.activeElement?.closest('[role="menu"]')) event.preventDefault();
      }}
      title={P.title(target.personName)}
      badge={<Badge value={ACCESS_LABELS[draft.level]} />}
      tall
    >
      <div ref={bodyRef} className="relative flex min-h-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-pad py-2">
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder={P.search}
            testId="permissions-search"
          />
          <Button
            variant="secondary"
            aria-pressed={only !== null}
            onClick={() => setOnly(only ? null : changedSections(draft))}
            className="aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent-strong"
          >
            {P.overridesOnly}
            {count > 0 ? (
              <span className="rounded-full bg-hover px-1.5 text-xs text-ink tabular-nums">
                {count}
              </span>
            ) : null}
          </Button>
          <label className="flex min-w-0 flex-1 items-center justify-end gap-2 text-xs font-medium text-ink-muted">
            <span className="max-md:sr-only">{P.presetLabel}</span>
            <select
              value={preset ? String(preset.permissionTemplateId) : draft.level}
              disabled={pending}
              onChange={(event) => pick(event.target.value)}
              className="h-control min-w-0 cursor-pointer rounded-md border border-line bg-surface px-2 text-sm text-ink max-sm:flex-1"
            >
              <optgroup label={P.levels}>
                {ACCESS_LEVELS.map((level) => (
                  <option key={level} value={level}>
                    {ACCESS_LABELS[level]}
                  </option>
                ))}
              </optgroup>
              {templates.length > 0 ? (
                <optgroup label={P.presets}>
                  {templates.map((template) => (
                    <option
                      key={template.permissionTemplateId}
                      value={String(template.permissionTemplateId)}
                    >
                      {template.name}
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </select>
          </label>
          {preset && preset.defaultIsExternal !== target.isExternal ? (
            <p role="status" className="w-full text-xs text-ink-muted">
              {preset.defaultIsExternal ? P.presetExternalNote : P.presetInternalNote}
            </p>
          ) : null}
        </div>
        {summary ? (
          <div className="px-pad pt-2">
            <ErrorSummary message={summary} />
          </div>
        ) : null}
        <PermissionGrid
          draft={draft}
          groups={groupsInView(search, only)}
          disabled={pending}
          onChange={change}
          empty={
            <EmptyState
              title={only && count === 0 && !search.trim() ? P.noOverrides : P.noMatch}
              action={
                <Button
                  variant="secondary"
                  onClick={() => {
                    setSearch("");
                    setOnly(null);
                  }}
                >
                  {actionsMessages.clearFilters}
                </Button>
              }
            />
          }
        />
        {/* On a phone the summary has a line of its own, and Reset all sits with the buttons. */}
        <div className="flex flex-wrap items-center gap-2 rounded-b-lg border-t border-line bg-surface-raised px-pad py-2">
          <span
            role="status"
            data-testid="permissions-summary"
            className="text-sm text-ink-muted max-sm:w-full"
          >
            {count === 0
              ? P.inherited(ACCESS_LABELS[draft.level])
              : P.overrides(count, changedSections(draft).size)}
          </span>
          {count > 0 ? (
            <Button
              variant="ghost"
              size="mini"
              disabled={pending}
              onClick={() => change({ ...draft, choices: {} })}
            >
              {P.resetAll}
            </Button>
          ) : null}
          <div className="ml-auto flex items-center gap-2">
            <Button variant="secondary" disabled={pending} onClick={onClose}>
              {actionsMessages.cancel}
            </Button>
            <SaveButton
              dirty={dirty}
              pending={pending}
              onClick={save}
              data-testid="permissions-save"
            >
              {dirty ? (
                <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
              ) : null}
              {P.save}
            </SaveButton>
          </div>
        </div>
        <ToolbarHint toolbar={bodyRef} controlOf={hintedPart} />
      </div>
    </Dialog>
  );
}
