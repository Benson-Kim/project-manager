import { Extension } from "@tiptap/core";
import type { Mark, MarkType, Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  Plugin,
  PluginKey,
  type EditorState,
  type Selection,
  type Transaction,
} from "@tiptap/pm/state";
import { isAllowedLocalPath, normaliseLinkInput } from "@/lib/rich-text/links";

/**
 * Links that are typed rather than pasted, and links whose text is then corrected. Pasting a
 * folder path already makes a link (ADR-0075) and a typed web address already becomes one
 * (autolink); a typed path and a typed e-mail address have to as well, or the same line means
 * different things depending on how it got there.
 *
 * The rule is the paste rule: a line counts when the whole of it is an address. A link a person
 * gave their own words ("the project folder") is left alone — only text that still reads as an
 * address follows what it says.
 *
 * A line resolves when the caret leaves it, never while it is being typed, so "C:\P" does not
 * become a link on the way to "C:\Projects".
 */
export type LinkEdit = {
  from: number;
  to: number;
  /** localPath carries the path it opens; link carries the address it points at. */
  mark: "localPath" | "link";
  value: string;
  /** What the mark is taken off first: a whole line, so no stray space keeps the old link. */
  clear: { from: number; to: number };
};

type TextRun = { from: number; to: number; text: string; mark: Mark | null };

type MarkedRun = { from: number; to: number; text: string; path: string };

function runEdit(run: MarkedRun | null): LinkEdit | null {
  if (!run) return null;
  const path = run.text.trim();
  if (path === "" || path === run.path || !isAllowedLocalPath(path)) return null;
  const clear = { from: run.from, to: run.to };
  return { from: run.from, to: run.to, mark: "localPath", value: path, clear };
}

/** A link whose own text was edited into another path now points where it reads. */
function editedRuns(runs: TextRun[]): LinkEdit[] {
  const edits: LinkEdit[] = [];
  let open: MarkedRun | null = null;
  for (const run of runs) {
    const path = run.mark ? String(run.mark.attrs.path ?? "") : null;
    if (path !== null && open && open.path === path && open.to === run.from) {
      open.to = run.to;
      open.text += run.text;
      continue;
    }
    const edit = runEdit(open);
    if (edit) edits.push(edit);
    open = path === null ? null : { from: run.from, to: run.to, text: run.text, path };
  }
  const last = runEdit(open);
  if (last) edits.push(last);
  return edits;
}

/** A line that is nothing but an e-mail address, read the way the link dialog reads one. */
function typedMailAddress(line: string): string | null {
  const href = normaliseLinkInput(line);
  return href !== null && /^mailto:/i.test(href) ? href : null;
}

/** A line that is nothing but an address becomes the link to it, however it was written. */
function wholeLineEdit(
  text: string,
  at: number,
  runs: TextRun[],
  plain: boolean,
  marked: boolean,
): LinkEdit | null {
  if (!plain || runs.length === 0) return null;
  const line = text.trim();
  if (line === "") return null;
  const path = isAllowedLocalPath(line);
  // A line already linked to this PC keeps that link, whatever its words now look like.
  const mail = path || marked ? null : typedMailAddress(line);
  if (!path && mail === null) return null;
  const from = at + 1 + (text.length - text.trimStart().length);
  const to = from + line.length;
  const value = mail ?? line;
  const attr = mail === null ? "path" : "href";
  const already = runs.every((run) =>
    run.to <= from || run.from >= to
      ? run.mark === null
      : run.from >= from && run.to <= to && run.mark?.attrs[attr] === value,
  );
  const clear = { from: at + 1, to: runs[runs.length - 1].to };
  return already ? null : { from, to, mark: mail === null ? "localPath" : "link", value, clear };
}

/** What a single line needs so the links in it match the text they show. */
export function blockLinkEdits(
  block: ProseMirrorNode,
  at: number,
  type: MarkType,
  link?: MarkType,
): LinkEdit[] {
  if (!block.isTextblock || block.content.size === 0) return [];
  const runs: TextRun[] = [];
  let pos = at + 1;
  let plain = true;
  block.forEach((child) => {
    if (!child.isText || (link && link.isInSet(child.marks))) plain = false;
    runs.push({
      from: pos,
      to: pos + child.nodeSize,
      text: child.isText ? (child.text ?? "") : "",
      mark: type.isInSet(child.marks) ?? null,
    });
    pos += child.nodeSize;
  });
  const marked = runs.some((run) => run.mark !== null);
  const whole = wholeLineEdit(block.textContent, at, runs, plain, marked);
  return whole ? [whole] : editedRuns(runs);
}

/** The lines named here, brought back in step with their text; null when nothing has to change. */
export function typedLinkTransaction(state: EditorState, blocks: number[]): Transaction | null {
  const type = state.schema.marks.localPath;
  const link = state.schema.marks.link;
  if (!type) return null;
  const edits: LinkEdit[] = [];
  for (const at of blocks) {
    const block = state.doc.nodeAt(at);
    if (block) edits.push(...blockLinkEdits(block, at, type, link));
  }
  if (edits.length === 0) return null;
  // Marking changes no position, so the edits need no mapping between them.
  const tr = state.tr;
  for (const edit of edits) {
    const marking = edit.mark === "localPath" ? type : link;
    if (!marking) continue;
    tr.removeMark(edit.clear.from, edit.clear.to, type);
    if (link) tr.removeMark(edit.clear.from, edit.clear.to, link);
    tr.addMark(
      edit.from,
      edit.to,
      marking.create(edit.mark === "localPath" ? { path: edit.value } : { href: edit.value }),
    );
  }
  return tr;
}

/** Where the line holding the caret starts, or null when the selection is not in text. */
function caretBlock(selection: Selection): number | null {
  const head = selection.$head;
  return head.depth > 0 && head.parent.isTextblock ? head.before(head.depth) : null;
}

const pendingKey = new PluginKey<number[]>("localPathPending");

/** At most the few lines a person can have touched since the last time one resolved. */
const PENDING_LIMIT = 4;

/** Remembers the lines that have been typed into, and resolves each as the caret leaves it. */
export function typedLinksPlugin(): Plugin<number[]> {
  return new Plugin<number[]>({
    key: pendingKey,
    state: {
      init: () => [],
      apply(tr, pending, _old, next) {
        const settled = tr.getMeta(pendingKey) as number[] | undefined;
        const kept = pending.map((at) => tr.mapping.map(at)).filter((at) => !settled?.includes(at));
        if (!tr.docChanged) return kept;
        const at = caretBlock(next.selection);
        if (at === null || kept.includes(at)) return kept;
        return [...kept, at].slice(-PENDING_LIMIT);
      },
    },
    appendTransaction: (_transactions, _old, state) => {
      const pending = pendingKey.getState(state) ?? [];
      const caret = caretBlock(state.selection);
      const left = pending.filter((at) => at !== caret);
      if (left.length === 0) return null;
      return (typedLinkTransaction(state, left) ?? state.tr).setMeta(pendingKey, left);
    },
  });
}

export const TypedLinks = Extension.create({
  name: "localPathTyping",

  addProseMirrorPlugins() {
    return [typedLinksPlugin()];
  },

  /** Clicking Save takes the focus but not the caret, so the last line resolves here too. */
  onBlur() {
    const pending = pendingKey.getState(this.editor.state) ?? [];
    if (pending.length === 0) return;
    const tr = (typedLinkTransaction(this.editor.state, pending) ?? this.editor.state.tr).setMeta(
      pendingKey,
      pending,
    );
    this.editor.view.dispatch(tr);
  },
});
