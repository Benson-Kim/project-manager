import { getSchema } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { richTextExtensions } from "../rich-text/extensions";
import { typedLinksPlugin } from "../rich-text/typed-links";

const schema = getSchema(richTextExtensions);
const FOLDER = String.raw`C:\Projects\CIUSS Pilot 2025`;

type Span = { text: string; path?: string; href?: string };

const span = ({ text, path, href }: Span) => ({
  type: "text",
  text,
  ...(path !== undefined ? { marks: [{ type: "localPath", attrs: { path } }] } : {}),
  ...(href !== undefined ? { marks: [{ type: "link", attrs: { href } }] } : {}),
});

/** A document of paragraphs; an empty list of spans is an empty line. */
const doc = (...paragraphs: Span[][]) =>
  schema.nodeFromJSON({
    type: "doc",
    content: paragraphs.map((spans) =>
      spans.length === 0 ? { type: "paragraph" } : { type: "paragraph", content: spans.map(span) },
    ),
  });

/** Every link to this PC in the document, as the text it shows and the path it opens. */
function links(node: ProseMirrorNode): { text: string; path: unknown }[] {
  const found: { text: string; path: unknown }[] = [];
  node.descendants((child) => {
    const mark = child.isText
      ? child.marks.find((candidate) => candidate.type.name === "localPath")
      : undefined;
    if (!mark) return;
    const last = found.at(-1);
    if (last && last.path === mark.attrs.path) last.text += child.text ?? "";
    else found.push({ text: child.text ?? "", path: mark.attrs.path });
  });
  return found;
}

/** Every web or e-mail link in the document, as the address it points at. */
function hrefs(node: ProseMirrorNode): unknown[] {
  const found: unknown[] = [];
  node.descendants((child) => {
    const mark = child.isText
      ? child.marks.find((candidate) => candidate.type.name === "link")
      : undefined;
    if (mark && found.at(-1) !== mark.attrs.href) found.push(mark.attrs.href);
  });
  return found;
}

/** The caret at the start of the paragraph numbered from 1, or at its end. */
function caretIn(document: ProseMirrorNode, line: number, where: "start" | "end"): number {
  let at = 0;
  let seen = 0;
  document.forEach((paragraph, offset) => {
    seen += 1;
    if (seen === line) at = where === "start" ? offset + 1 : offset + paragraph.nodeSize - 1;
  });
  return at;
}

function start(document: ProseMirrorNode, line: number, where: "start" | "end" = "start") {
  return EditorState.create({
    doc: document,
    selection: TextSelection.create(document, caretIn(document, line, where)),
    plugins: [typedLinksPlugin()],
  });
}

const moveTo = (state: EditorState, line: number) =>
  state.apply(
    state.tr.setSelection(TextSelection.create(state.doc, caretIn(state.doc, line, "start"))),
  );

/** Types where the caret is, then leaves the line, which is when a line resolves. */
function typeThenLeave(state: EditorState, text: string, toLine: number) {
  return moveTo(state.apply(state.tr.insertText(text)), toLine);
}

describe("a typed path becomes a link once the line is finished", () => {
  it("leaves the line alone while it is still being typed", () => {
    const typed = start(doc([], [{ text: "after" }]), 1).apply(
      start(doc([], [{ text: "after" }]), 1).tr.insertText(FOLDER),
    );
    expect(links(typed.doc)).toEqual([]);
  });

  it("links the whole line when the caret moves away", () => {
    const left = typeThenLeave(start(doc([], [{ text: "after" }]), 1), FOLDER, 2);
    expect(links(left.doc)).toEqual([{ text: FOLDER, path: FOLDER }]);
  });

  it("links a line that was typed with spaces around the path", () => {
    const left = typeThenLeave(start(doc([], [{ text: "after" }]), 1), `  ${FOLDER}  `, 2);
    expect(links(left.doc)).toEqual([{ text: FOLDER, path: FOLDER }]);
  });

  it("leaves a path mentioned inside a sentence as plain text", () => {
    const left = typeThenLeave(
      start(doc([], [{ text: "after" }]), 1),
      `See ${FOLDER} for the plan`,
      2,
    );
    expect(links(left.doc)).toEqual([]);
  });

  it("refuses a typed program, so following a link can start no code", () => {
    const left = typeThenLeave(
      start(doc([], [{ text: "after" }]), 1),
      String.raw`C:\Windows\System32\cmd.exe`,
      2,
    );
    expect(links(left.doc)).toEqual([]);
  });

  it("refuses a typed network share, which would send Windows credentials out", () => {
    const left = typeThenLeave(
      start(doc([], [{ text: "after" }]), 1),
      String.raw`\\fileserver\finance`,
      2,
    );
    expect(links(left.doc)).toEqual([]);
  });

  it("makes a typed e-mail address a link the mail app answers", () => {
    const left = typeThenLeave(start(doc([], [{ text: "after" }]), 1), "someone@example.com", 2);
    expect(hrefs(left.doc)).toEqual(["mailto:someone@example.com"]);
    expect(links(left.doc)).toEqual([]);
  });

  it("leaves an e-mail address inside a sentence alone", () => {
    const left = typeThenLeave(
      start(doc([], [{ text: "after" }]), 1),
      "mail someone@example.com about it",
      2,
    );
    expect(hrefs(left.doc)).toEqual([]);
  });

  it("never touches a line the caret never entered", () => {
    const typed = start(doc([{ text: FOLDER }], []), 2).apply(
      start(doc([{ text: FOLDER }], []), 2).tr.insertText("note"),
    );
    expect(links(moveTo(typed, 1).doc)).toEqual([]);
  });
});

describe("editing a link's text moves the link with it", () => {
  it("follows text typed onto the end, which the mark itself does not take", () => {
    const state = start(doc([{ text: FOLDER, path: FOLDER }], [{ text: "after" }]), 1, "end");
    const left = typeThenLeave(state, String.raw`\Plans`, 2);
    expect(links(left.doc)).toEqual([{ text: `${FOLDER}\\Plans`, path: `${FOLDER}\\Plans` }]);
  });

  it("follows a correction made inside the path", () => {
    const state = start(doc([{ text: FOLDER, path: FOLDER }], [{ text: "after" }]), 1, "end");
    const shorter = state.apply(state.tr.delete(state.selection.from - 4, state.selection.from));
    const left = moveTo(shorter, 2);
    expect(links(left.doc)).toEqual([
      { text: String.raw`C:\Projects\CIUSS Pilot`, path: String.raw`C:\Projects\CIUSS Pilot` },
    ]);
  });

  it("leaves a link that was given its own words alone", () => {
    const state = start(doc([{ text: "project folder", path: FOLDER }], [{ text: "x" }]), 1, "end");
    const left = typeThenLeave(state, "s", 2);
    expect(links(left.doc)).toEqual([{ text: "project folder", path: FOLDER }]);
  });

  it("keeps a web address out of it", () => {
    const page = { text: "https://example.com", href: "https://example.com" };
    const left = typeThenLeave(start(doc([page], [{ text: "x" }]), 1, "end"), "/plan", 2);
    expect(links(left.doc)).toEqual([]);
  });

  it("settles after one pass, so a resolved line stops changing", () => {
    const once = typeThenLeave(start(doc([], [{ text: "after" }]), 1), FOLDER, 2);
    const back = moveTo(once, 1);
    const away = moveTo(back, 2);
    expect(links(away.doc)).toEqual([{ text: FOLDER, path: FOLDER }]);
    expect(away.doc.eq(once.doc)).toBe(true);
  });
});
