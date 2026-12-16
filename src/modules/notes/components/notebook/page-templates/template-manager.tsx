"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form/inputs";
import { formatDate } from "@/lib/format";
import { pageTemplates as pageTemplatesMessages } from "@/lib/messages/notes";
import {
  matchesTemplateSearch,
  type TemplateEntry,
  type TemplateGroup,
} from "../../../notebook/template-library";
import { GROUP_TITLES } from "./template-chooser";

const M = pageTemplatesMessages;

export interface TemplateManagerActions {
  onNew: () => void;
  onEdit: (entry: TemplateEntry) => void;
  onDuplicate: (entry: TemplateEntry) => void;
  onDelete: (entry: TemplateEntry) => void;
  onToggleHidden: (entry: TemplateEntry) => void;
}

/**
 * Every template this person has here, hidden starters included (ADR-0093): find one, start a new
 * one, change or remove the ones they may change, copy any of them, and hide or show a starter.
 */
export function TemplateManager({
  library,
  showShared,
  pending,
  refusal,
  actions,
}: {
  library: readonly TemplateGroup[];
  showShared: boolean;
  pending: boolean;
  refusal: string | null;
  actions: TemplateManagerActions;
}) {
  const [search, setSearch] = useState("");
  const groups = library
    .filter((group) => showShared || group.source !== "shared")
    .map((group) => ({
      ...group,
      entries: group.entries.filter((entry) => matchesTemplateSearch(entry, search)),
    }));
  const found = groups.some((group) => group.entries.length > 0);

  return (
    <div className="space-y-4" data-testid="page-template-manager">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={M.search}
          aria-label={M.search}
          className="min-w-0 flex-1"
        />
        <Button type="button" onClick={actions.onNew} disabled={pending}>
          {M.newTemplate}
        </Button>
      </div>
      {refusal ? (
        <p role="alert" className="text-sm text-danger" data-testid="page-template-refusal">
          {refusal}
        </p>
      ) : null}
      {found ? null : <p className="text-sm text-ink-muted">{M.noMatches}</p>}
      {groups
        .filter((group) => group.entries.length > 0)
        .map((group) => (
          <section key={group.source} aria-label={GROUP_TITLES[group.source]} className="space-y-2">
            <h3 className="text-sm font-semibold text-ink">{GROUP_TITLES[group.source]}</h3>
            <ul className="divide-y divide-line rounded-md border border-line">
              {group.entries.map((entry) => (
                <ManagerRow key={entry.key} entry={entry} pending={pending} actions={actions} />
              ))}
            </ul>
          </section>
        ))}
    </div>
  );
}

function ManagerRow({
  entry,
  pending,
  actions,
}: {
  entry: TemplateEntry;
  pending: boolean;
  actions: TemplateManagerActions;
}) {
  const { template, row } = entry;
  return (
    <li className="space-y-2 p-3" data-testid={`page-template-row-${entry.key}`}>
      <div>
        <p className="text-sm font-medium text-ink">{template.name}</p>
        {template.description ? (
          <p className="text-xs text-ink-muted">{template.description}</p>
        ) : null}
        <p className="mt-0.5 text-xs text-ink-faint">
          {entry.hidden ? M.hiddenTag : null}
          {row ? M.updatedOn(formatDate(row.UpdatedAtUtc)) : null}
          {row && row.ProjectId !== null && !entry.canEdit ? ` · ${M.readOnly}` : null}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {entry.canEdit ? (
          <Button
            type="button"
            size="compact"
            variant="secondary"
            disabled={pending}
            onClick={() => actions.onEdit(entry)}
          >
            {M.edit}
          </Button>
        ) : null}
        <Button
          type="button"
          size="compact"
          variant="secondary"
          disabled={pending}
          onClick={() => actions.onDuplicate(entry)}
        >
          {M.duplicate}
        </Button>
        {entry.starterKey ? (
          <Button
            type="button"
            size="compact"
            variant="ghost"
            disabled={pending}
            onClick={() => actions.onToggleHidden(entry)}
          >
            {entry.hidden ? M.show : M.hide}
          </Button>
        ) : null}
        {entry.canEdit ? (
          <Button
            type="button"
            size="compact"
            variant="danger"
            disabled={pending}
            onClick={() => actions.onDelete(entry)}
          >
            {M.delete}
          </Button>
        ) : null}
      </div>
    </li>
  );
}
