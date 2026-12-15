import type { ReactNode } from "react";
import type { PageTemplateLibraryData, PageTemplateRow } from "../schemas/page-template";
import { PAGE_TEMPLATES, type PageTemplate, type StarterKey } from "./templates";

/**
 * The templates one reader has on one page (ADR-0093), in the order the Insert menu and the manager
 * show them: their own, then the ones shared with this page's project, then the starters that come
 * with the app. A starter the reader hid stays in the manager, marked, so it can be shown again,
 * and leaves the menu.
 */

export type TemplateSource = "own" | "shared" | "starter";

export interface TemplateEntry {
  /** Unique across the three groups: "t-<id>" for a saved template, "s-<key>" for a starter. */
  key: string;
  source: TemplateSource;
  template: PageTemplate;
  /** The saved row, for a template that has one. */
  row: PageTemplateRow | null;
  starterKey: StarterKey | null;
  hidden: boolean;
  /** The reader may change it: a template of theirs, or a shared one on a project they manage. */
  canEdit: boolean;
}

/** Each entry's small preview, rendered on the server, keyed by the entry's key. */
export type TemplatePreviews = Record<string, ReactNode>;

export interface TemplateGroup {
  source: TemplateSource;
  entries: TemplateEntry[];
}

export function savedTemplateKey(id: number): string {
  return `t-${id}`;
}

export function starterTemplateKey(key: StarterKey): string {
  return `s-${key}`;
}

function fromRow(row: PageTemplateRow, source: TemplateSource): TemplateEntry {
  return {
    key: savedTemplateKey(row.NotePageTemplateId),
    source,
    template: {
      id: savedTemplateKey(row.NotePageTemplateId),
      name: row.Name,
      description: row.Description ?? "",
      title: row.Title,
      fontFamily: row.FontFamily,
      fontSize: row.FontSize,
      html: row.Html,
    },
    row,
    starterKey: null,
    hidden: false,
    canEdit: row.CanEdit,
  };
}

const byName = (a: TemplateEntry, b: TemplateEntry) =>
  a.template.name.localeCompare(b.template.name, undefined, { sensitivity: "base" }) ||
  a.key.localeCompare(b.key);

/**
 * Every template the reader has here, in three groups that are always present and in this order.
 * A shared row of any project but this page's own is left out, whatever the list returned.
 */
export function templateLibrary(
  data: PageTemplateLibraryData,
  projectId: number | null,
): TemplateGroup[] {
  const hidden = new Set(data.hiddenStarters);
  const own = data.templates
    .filter((row) => row.ProjectId === null)
    .map((row) => fromRow(row, "own"))
    .sort(byName);
  const shared = data.templates
    .filter((row) => projectId !== null && row.ProjectId === projectId)
    .map((row) => fromRow(row, "shared"))
    .sort(byName);
  const starters = PAGE_TEMPLATES.map<TemplateEntry>((starter) => ({
    key: starterTemplateKey(starter.id),
    source: "starter",
    template: starter,
    row: null,
    starterKey: starter.id,
    hidden: hidden.has(starter.id),
    canEdit: false,
  }));
  return [
    { source: "own", entries: own },
    { source: "shared", entries: shared },
    { source: "starter", entries: starters },
  ];
}

/** The Insert menu: the same groups with the hidden starters taken out. */
export function templateMenu(library: readonly TemplateGroup[]): TemplateGroup[] {
  return library.map((group) => ({
    source: group.source,
    entries: group.entries.filter((entry) => !entry.hidden),
  }));
}

/** A template whose name or description holds every word of the search, ignoring case. */
export function matchesTemplateSearch(entry: TemplateEntry, search: string): boolean {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const text = `${entry.template.name} ${entry.template.description}`.toLowerCase();
  return words.every((word) => text.includes(word));
}

/** Every entry of the library, flat, for looking one up by key. */
export function libraryEntries(library: readonly TemplateGroup[]): TemplateEntry[] {
  return library.flatMap((group) => group.entries);
}
