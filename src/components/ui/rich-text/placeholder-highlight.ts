import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { placeholderRanges } from "@/lib/rich-text/placeholders";
import { PLACEHOLDER_CHIP } from "./placeholder-chip";

/**
 * Shows each placeholder token of a known name (`{{today}}`) as a tinted chip while it is written
 * (ADR-0093). Only a decoration: the document keeps the plain text the token is. A token is read
 * inside one run of text, as it is filled in later, so a token split by a format change shows plain
 * here and stays as typed when the text is used.
 */
export function placeholderDecorations(doc: PMNode, known: ReadonlySet<string>): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    for (const range of placeholderRanges(node.text, known)) {
      decorations.push(
        Decoration.inline(pos + range.from, pos + range.to, {
          class: PLACEHOLDER_CHIP,
          "data-token": range.name,
        }),
      );
    }
  });
  return DecorationSet.create(doc, decorations);
}

export const PlaceholderHighlight = Extension.create<{ names: readonly string[] }>({
  name: "placeholderHighlight",
  addOptions: () => ({ names: [] }),
  addProseMirrorPlugins() {
    const known = new Set(this.options.names);
    const key = new PluginKey<DecorationSet>("placeholderHighlight");
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: (_, state) => placeholderDecorations(state.doc, known),
          apply: (tr, set) => (tr.docChanged ? placeholderDecorations(tr.doc, known) : set),
        },
        props: {
          decorations: (state) => key.getState(state),
        },
      }),
    ];
  },
});
