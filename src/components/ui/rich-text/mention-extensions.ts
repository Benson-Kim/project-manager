import { Extension, Node, mergeAttributes, type Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import {
  GUEST_MENTION_ID,
  MENTION_ATTRIBUTE,
  isMentionId,
  mentionLabel,
} from "@/lib/rich-text/mentions";

/**
 * @ mentions in the editor. Typing `@` opens a list of the people this record
 * can name — the project's stakeholders and, in a meeting, its guests — and
 * choosing one writes `<span data-mention="12">Name</span>`. The `@` is how a
 * mention is typed, not how it reads: the name is shown as a coloured link, so
 * the sentence still reads as a sentence.
 *
 * The list is supplied by whoever renders the editor, so the editor never
 * decides who may be mentioned: a page that reads nothing offers nothing. The
 * name is written as plain text through ProseMirror, so a person called
 * `<script>` is a person called `<script>`, not markup.
 */

export interface MentionPerson {
  /** A stakeholder's id, or 0 for a guest, who has no row to reach. */
  id: number;
  label: string;
}

export interface MentionQuery {
  /** Where the `@` is, so choosing can replace from there. */
  from: number;
  to: number;
  query: string;
  index: number;
}

export const mentionPluginKey = new PluginKey<MentionQuery | null>("mentionSuggestion");

/** A run of `@` plus a name, started only at the beginning of a word. */
const TRIGGER = /(?:^|[\s(\[])@([\p{L}\p{N} '’.-]{0,60})$/u;

export const Mention = Node.create({
  name: "mention",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      id: {
        default: String(GUEST_MENTION_ID),
        parseHTML: (element) => element.getAttribute(MENTION_ATTRIBUTE),
        renderHTML: (attributes) => ({ [MENTION_ATTRIBUTE]: String(attributes.id) }),
      },
      label: {
        default: "",
        parseHTML: (element) => mentionLabel(element.textContent ?? ""),
        renderHTML: () => ({}),
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: `span[${MENTION_ATTRIBUTE}]`,
        priority: 60,
        getAttrs: (element) =>
          isMentionId(element.getAttribute(MENTION_ATTRIBUTE)) ? null : false,
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, { "data-type": "mention" }),
      mentionLabel(String(node.attrs.label ?? "")),
    ];
  },

  renderText({ node }) {
    return mentionLabel(String(node.attrs.label ?? ""));
  },
});

/**
 * Watches the text before the caret and tells the page what to offer. It holds
 * the highlighted row too, so the arrow keys work inside the editor rather than
 * stealing focus from the text.
 */
export const MentionSuggestion = Extension.create<
  { onQuery: (query: MentionQuery | null) => void },
  /** Who this record may name. Kept here so a longer roster arriving later
   * changes what `@` offers without rebuilding the editor. */
  { people: readonly MentionPerson[] }
>({
  name: "mentionSuggestion",

  addOptions() {
    return { onQuery: () => undefined };
  },

  addStorage() {
    return { people: [] };
  },

  addProseMirrorPlugins() {
    const options = this.options;
    const storage = this.storage;
    const matches = (query: string) => matchPeople(storage.people, query);

    return [
      new Plugin<MentionQuery | null>({
        key: mentionPluginKey,
        state: {
          init: () => null,
          apply(tr, previous) {
            const moved = tr.getMeta(mentionPluginKey) as { index: number } | undefined;
            const found = readQuery(tr.selection.$from);
            if (!found) return null;
            const count = matches(found.query).length;
            if (count === 0) return null;
            const wanted = moved ? moved.index : (previous?.index ?? 0);
            return { ...found, index: ((wanted % count) + count) % count };
          },
        },
        view: () => ({
          update: (view, previous) => {
            const now = mentionPluginKey.getState(view.state) ?? null;
            const before = mentionPluginKey.getState(previous) ?? null;
            if (same(now, before)) return;
            options.onQuery(now);
          },
          destroy: () => options.onQuery(null),
        }),
        props: {
          handleKeyDown(view, event) {
            const state = mentionPluginKey.getState(view.state);
            if (!state) return false;
            if (event.key === "Escape") {
              view.dispatch(view.state.tr.setMeta(mentionPluginKey, { index: -1 }));
              options.onQuery(null);
              return true;
            }
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              const step = event.key === "ArrowDown" ? 1 : -1;
              view.dispatch(view.state.tr.setMeta(mentionPluginKey, { index: state.index + step }));
              return true;
            }
            if (event.key === "Enter" || event.key === "Tab") {
              const person = matches(state.query)[state.index];
              if (!person) return false;
              insertMention(view, state, person);
              return true;
            }
            return false;
          },
        },
      }),
    ];
  },
});

/** Hand the editor a new roster. The list it offers follows without being rebuilt. */
export function setMentionPeople(editor: Editor, people: readonly MentionPerson[]): void {
  const storage = (editor.extensionStorage as unknown as Record<string, unknown>)[
    "mentionSuggestion"
  ] as { people: readonly MentionPerson[] } | undefined;
  if (storage) storage.people = people;
}

function same(a: MentionQuery | null, b: MentionQuery | null): boolean {
  if (a === null || b === null) return a === b;
  return a.from === b.from && a.to === b.to && a.query === b.query && a.index === b.index;
}

function readQuery($from: {
  parent: { type: { spec: { code?: boolean } } };
  parentOffset: number;
  pos: number;
  nodeBefore: unknown;
}): { from: number; to: number; query: string } | null {
  const text = textBefore($from);
  if (text === null) return null;
  const match = TRIGGER.exec(text);
  if (!match) return null;
  const query = match[1] ?? "";
  const to = $from.pos;
  return { from: to - query.length - 1, to, query };
}

function textBefore($from: { parent: unknown; parentOffset: number; pos: number }): string | null {
  const parent = $from.parent as {
    textBetween?: (from: number, to: number, block?: string, leaf?: string) => string;
    isTextblock?: boolean;
  };
  if (!parent.isTextblock || !parent.textBetween) return null;
  return parent.textBetween(Math.max(0, $from.parentOffset - 80), $from.parentOffset, "\n", "\0");
}

/** People whose name contains the typed text, ignoring case and accents. */
export function matchPeople(people: readonly MentionPerson[], query: string): MentionPerson[] {
  const needle = fold(query);
  const found = needle
    ? people.filter((person) => fold(person.label).includes(needle))
    : [...people];
  return found.slice(0, 8);
}

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLocaleLowerCase();

interface MentionView {
  state: { tr: { replaceWith: (from: number, to: number, nodes: unknown) => unknown } };
  dispatch: (tr: unknown) => void;
  focus: () => void;
}

/** Replaces the typed `@name` with the mention and a space after it. */
export function insertMention(view: unknown, query: MentionQuery, person: MentionPerson): void {
  const editorView = view as MentionView & {
    state: { schema: { nodes: Record<string, unknown>; text: (text: string) => unknown } };
  };
  const schema = editorView.state.schema as {
    nodes: { mention?: { create: (attrs: Record<string, unknown>) => unknown } };
    text: (text: string) => unknown;
  };
  const node = schema.nodes.mention?.create({
    id: String(person.id),
    label: mentionLabel(person.label),
  });
  if (!node) return;
  const tr = (
    editorView.state as unknown as {
      tr: { replaceWith: (from: number, to: number, nodes: unknown[]) => unknown };
    }
  ).tr.replaceWith(query.from, query.to, [node, schema.text(" ")]);
  editorView.dispatch(tr);
  editorView.focus();
}
