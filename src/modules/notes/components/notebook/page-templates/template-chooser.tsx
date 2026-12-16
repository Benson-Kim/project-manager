"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import {
  notes as notesMessages,
  pageTemplates as pageTemplatesMessages,
} from "@/lib/messages/notes";
import type {
  TemplateEntry,
  TemplateGroup,
  TemplatePreviews,
  TemplateSource,
} from "../../../notebook/template-library";
import type { PageTemplate } from "../../../notebook/templates";

const M = pageTemplatesMessages;

export const GROUP_TITLES: Record<TemplateSource, string> = {
  own: M.mine,
  shared: M.shared,
  starter: M.starters,
};

const GROUP_EMPTY: Record<TemplateSource, string> = {
  own: M.noOwn,
  shared: M.noShared,
  starter: M.noStarters,
};

/**
 * Insert > Templates (ADR-0093): the person's own templates, the ones shared with this project and
 * the starters they have not hidden, each with a small preview and the two ways to use it.
 */
export function TemplateChooser({
  open,
  onOpenChange,
  menu,
  previews,
  showShared,
  onApply,
  onManage,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  menu: readonly TemplateGroup[];
  previews: TemplatePreviews;
  /** A page with no project has no shared templates to list. */
  showShared: boolean;
  onApply: (template: PageTemplate, mode: "replace" | "new-page") => void;
  onManage: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={notesMessages.templates} wide>
      <div
        className="max-h-[65vh] space-y-5 overflow-y-auto pr-1"
        data-testid="page-template-chooser"
      >
        {menu
          .filter((group) => showShared || group.source !== "shared")
          .map((group) => (
            <section
              key={group.source}
              aria-label={GROUP_TITLES[group.source]}
              className="space-y-2"
            >
              <h3 className="text-sm font-semibold text-ink">{GROUP_TITLES[group.source]}</h3>
              {group.entries.length === 0 ? (
                <p className="text-sm text-ink-muted">{GROUP_EMPTY[group.source]}</p>
              ) : (
                <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {group.entries.map((entry) => (
                    <TemplateCard
                      key={entry.key}
                      entry={entry}
                      preview={previews[entry.key]}
                      onApply={(mode) => {
                        onApply(entry.template, mode);
                        onOpenChange(false);
                      }}
                    />
                  ))}
                </ul>
              )}
            </section>
          ))}
      </div>
      <div className="mt-4 flex justify-start border-t border-line pt-3">
        <Button type="button" variant="ghost" size="compact" onClick={onManage}>
          {M.manage}
        </Button>
      </div>
    </Dialog>
  );
}

function TemplateCard({
  entry,
  preview,
  onApply,
}: {
  entry: TemplateEntry;
  preview: ReactNode;
  onApply: (mode: "replace" | "new-page") => void;
}) {
  const { template } = entry;
  return (
    <li
      className="flex flex-col gap-2 rounded-md border border-line p-3"
      data-testid={`page-template-${entry.key}`}
    >
      <div>
        <h4 className="text-sm font-semibold text-ink">{template.name}</h4>
        {template.description ? (
          <p className="mt-0.5 text-xs text-ink-muted">{template.description}</p>
        ) : null}
      </div>
      <div
        aria-hidden="true"
        className="pointer-events-none relative h-28 overflow-hidden rounded border border-line bg-surface-sunken"
      >
        <div
          className={`w-[166%] origin-top-left scale-[0.6] p-3 ${template.fontFamily}`}
          style={{ fontSize: template.fontSize }}
        >
          {preview}
        </div>
        <div className="absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-surface-sunken" />
      </div>
      <div className="mt-auto flex flex-wrap gap-2">
        <Button type="button" size="compact" onClick={() => onApply("replace")}>
          {M.useOnPage}
        </Button>
        <Button
          type="button"
          size="compact"
          variant="secondary"
          onClick={() => onApply("new-page")}
        >
          {M.addAsPage}
        </Button>
      </div>
    </li>
  );
}
