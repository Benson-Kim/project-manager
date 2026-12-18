"use client";

import { useState, useTransition } from "react";
import { useAnnouncer } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { useToast } from "@/components/ui/toast";
import { TONES } from "@/components/ui/tones";
import { OVERRIDABLE_MODULES, OVERRIDE_VERBS, type PermissionOverride } from "@/lib/auth/rbac";
import type { AccessLevel } from "@/lib/auth/types";
import { notifySaved } from "@/lib/cross-window";
import { actions as actionsMessages, errors as errorsMessages } from "@/lib/messages/common";
import { projects as projectsMessages } from "@/lib/messages/projects";
import { setProjectPermissionsAction } from "../actions";
import type { PermissionTemplate } from "../schemas/permission-template";
import {
  SECTION_LABELS,
  VERB_LABELS,
  cellKey,
  choicesFrom,
  choicesFromTemplate,
  isReadDenied,
  levelAllows,
  overridesFrom,
  withChoice,
  type Choice,
  type Choices,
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
  accessLevel: AccessLevel;
  accessLabel: string;
  isExternal?: boolean;
  overrides: PermissionOverride[];
}

/**
 * "Permissions: <person>" — the team's cog (ADR-0024). Per section,
 * viewing, adding, editing and deleting each follow the access level
 * ("Default (yes/no)") or are allowed / denied for this person in this project.
 * Denying View hides the section and disables edits. Only differences are saved
 * (dbo.usp_ProjectPermission_Set); the procs enforce them on every read & write.
 */
export function PermissionsDialog({
  projectId,
  target,
  templates = [],
  onClose,
  onSaved,
}: {
  projectId: number;
  target: PermissionsTarget | null;
  templates?: PermissionTemplate[];
  onClose: () => void;
  onSaved: (userId: number, overrides: PermissionOverride[]) => void;
}) {
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={target ? P.title(target.personName) : ""}
      wide
    >
      {target ? (
        <PermissionsEditor
          key={target.userId}
          projectId={projectId}
          target={target}
          templates={templates}
          onDone={onClose}
          onSaved={onSaved}
        />
      ) : null}
    </Dialog>
  );
}

function PermissionsEditor({
  projectId,
  target,
  templates,
  onDone,
  onSaved,
}: {
  projectId: number;
  target: PermissionsTarget;
  templates: PermissionTemplate[];
  onDone: () => void;
  onSaved: (userId: number, overrides: PermissionOverride[]) => void;
}) {
  const [choices, setChoices] = useState<Choices>(() => choicesFrom(target.overrides));
  const [selectedPresetId, setSelectedPresetId] = useState<string>("");
  const [appliedPreset, setAppliedPreset] = useState<PermissionTemplate | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const { toast } = useToast();
  const { announce } = useAnnouncer();

  const applyPreset = (templateIdText: string) => {
    setSelectedPresetId(templateIdText);
    const id = Number(templateIdText);
    const template = templates.find((t) => t.permissionTemplateId === id) ?? null;
    if (!template) {
      setAppliedPreset(null);
      return;
    }
    setChoices(choicesFromTemplate(template));
    setAppliedPreset(template);
    setSummary(null);
    announce(P.presetApplied(template.name));
  };

  const save = () =>
    startTransition(async () => {
      try {
        const result = await setProjectPermissionsAction({
          projectId,
          userId: target.userId,
          overrides: overridesFrom(target.accessLevel, choices),
        });
        if (result.ok) {
          onSaved(target.userId, result.data);
          toast({ variant: "success", title: P.saved(target.personName) });
          announce(P.saved(target.personName));
          notifySaved();
          onDone();
        } else {
          setSummary(result.error.message);
        }
      } catch {
        setSummary(errorsMessages.INTERNAL);
      }
    });

  return (
    <div className="flex flex-col gap-4">
      <ErrorSummary message={summary} />
      <p className="text-sm text-ink-muted">
        {P.level(target.accessLabel)}. {P.hint}
      </p>
      {templates.length > 0 ? (
        <div className="flex flex-col gap-1.5 rounded-md border border-line bg-surface-raised p-3">
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="permission-preset-select" className="text-xs font-medium text-ink">
              {P.presetLabel}
            </label>
            <select
              id="permission-preset-select"
              aria-label={P.presetPlaceholder}
              value={selectedPresetId}
              disabled={pending}
              onChange={(e) => applyPreset(e.target.value)}
              className="h-control min-w-52 rounded-md border border-line bg-surface px-2.5 text-sm text-ink"
            >
              <option value="">{P.presetPlaceholder}</option>
              {templates.map((t) => (
                <option key={t.permissionTemplateId} value={String(t.permissionTemplateId)}>
                  {t.name}
                </option>
              ))}
            </select>
            {appliedPreset ? (
              <span className="text-xs font-medium text-accent-strong">
                {P.presetApplied(appliedPreset.name)}
              </span>
            ) : null}
          </div>
          {appliedPreset ? (
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-muted">
              {appliedPreset.description ? <span>{appliedPreset.description}</span> : null}
              {appliedPreset.defaultAccessLevel !== target.accessLevel ? (
                <span className="font-medium text-ink">
                  {P.presetLevelNote(ACCESS_LABELS[appliedPreset.defaultAccessLevel])}
                </span>
              ) : null}
              {appliedPreset.defaultIsExternal !== Boolean(target.isExternal) ? (
                <span className="font-medium text-ink">
                  {appliedPreset.defaultIsExternal ? P.presetExternalNote : P.presetInternalNote}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="max-h-[55vh] overflow-auto">
        <table className="w-full border-collapse text-sm" data-testid="permission-matrix">
          <thead>
            <tr>
              <th
                scope="col"
                className="border border-line bg-surface-raised px-2 py-2 text-left font-medium text-ink-muted"
              >
                {P.section}
              </th>
              {OVERRIDE_VERBS.map((verb) => (
                <th
                  key={verb}
                  scope="col"
                  className="border border-line bg-surface-raised px-2 py-2 text-left font-medium text-ink-muted"
                >
                  {VERB_LABELS[verb]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {OVERRIDABLE_MODULES.map((module) => {
              const readDenied = isReadDenied(choices, module);
              return (
                <tr key={module} className={readDenied ? TONES.red.fill : ""}>
                  <th
                    scope="row"
                    className="border border-line px-2 py-1 text-left font-normal text-inherit"
                  >
                    <div className="flex flex-col">
                      <span>{SECTION_LABELS[module]}</span>
                      {readDenied ? (
                        <span className="text-[11px] opacity-85">{P.readDeniedHint}</span>
                      ) : null}
                    </div>
                  </th>
                  {OVERRIDE_VERBS.map((verb) => {
                    const key = cellKey(module, verb);
                    const disabled = readDenied && verb !== "read";
                    const choice = disabled ? "" : (choices[key] ?? "");
                    const tone =
                      choice === "allow"
                        ? TONES.green.fill
                        : choice === "deny"
                          ? TONES.red.fill
                          : "";
                    return (
                      <td key={verb} className="border border-line p-0">
                        <select
                          aria-label={P.cell(VERB_LABELS[verb], SECTION_LABELS[module])}
                          value={choice}
                          disabled={disabled}
                          onChange={(e) => {
                            setSelectedPresetId("");
                            setChoices((current) =>
                              withChoice(current, module, verb, e.target.value as Choice),
                            );
                          }}
                          className={`h-control w-full min-w-28 border-0 bg-transparent px-2 text-sm text-inherit ${
                            disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"
                          } ${tone}`}
                        >
                          <option value="">
                            {P.inherit(
                              disabled ? false : levelAllows(target.accessLevel, module, verb),
                            )}
                          </option>
                          <option value="allow">{P.allow}</option>
                          <option value="deny">{P.deny}</option>
                        </select>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap justify-between gap-2">
        <Button
          variant="secondary"
          onClick={() => {
            setSelectedPresetId("");
            setAppliedPreset(null);
            setChoices({});
          }}
        >
          {P.reset}
        </Button>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onDone}>
            {actionsMessages.cancel}
          </Button>
          <Button onClick={save} pending={pending} data-testid="permissions-save">
            {actionsMessages.save}
          </Button>
        </div>
      </div>
    </div>
  );
}
