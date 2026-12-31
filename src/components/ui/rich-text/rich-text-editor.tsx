"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { useFieldContext } from "@/components/ui/form/field";
import { asRichText } from "@/lib/rich-text/plain-text";
import type { EditorHeight, ImageUploadTarget } from "./editor-surface";
import type { TypedAhead } from "./use-type-ahead";
import type { MentionPerson } from "./mention-extensions";
import { useMentionPeople } from "./mention-people";

/**
 * Word-like rich-text field (ADR-0025). This wrapper is light; the Tiptap
 * editor is a separate chunk loaded on mount, so pages keep their first-load
 * budget. The wrapper owns a hidden bridge input carrying the field name and
 * the HTML from the first render, so the form submits the stored value even
 * before the editor arrives; the editor keeps it current (see editor-surface).
 * Server half: richTextSchema in the form schema, RichTextView for display.
 *
 * Usage, inside a form:
 *   <Field label={…} name="description" errors={form.errors.description}>
 *     <RichTextEditor name="description" defaultValue={row?.Description} />
 *   </Field>
 */
const EditorSurface = dynamic(() => import("./editor-surface").then((m) => m.EditorSurface), {
  ssr: false,
  loading: () => <EditorPlaceholder />,
});

export interface RichTextEditorProps {
  /** Form field name; the HTML is submitted under it. */
  name: string;
  /** Stored HTML. Pass it through the server sanitiser first (legacy markup). */
  defaultValue?: string | null;
  /** Not editable and not submitted (an enclosing disabled fieldset does the same). */
  disabled?: boolean;
  /** Not editable, still submitted. */
  readOnly?: boolean;
  /** Called with the HTML after each edit ("" when the document is empty). */
  onChange?: (html: string) => void;
  /** Accessible name when no Field label names the editor (a datasheet cell's panel). */
  label?: string;
  /** Takes focus, cursor at the end, when it loads. */
  autoFocus?: boolean;
  /**
   * For an editor opened to be typed into at once: hands over, once, what was typed before it
   * loaded, and whether to take focus. The cursor goes to the end.
   */
  typedAhead?: () => TypedAhead;
  /** How tall the writing area may grow; a field has a ceiling, a page does not. */
  height?: EditorHeight;
  /** Ctrl+F finds and Ctrl+H replaces in the text (a notebook page). */
  findReplace?: boolean;
  findSeed?: string;
  /** Enables pasting and dropping images directly into the editor. */
  imageUpload?: ImageUploadTarget;
  /** The people `@` may name here; the page's own by default. */
  mentionPeople?: readonly MentionPerson[];
  /** Placeholder names whose `{{name}}` tokens are shown as chips (a page template). */
  placeholderNames?: readonly string[];
  /** Test hook on the wrapper. */
  testId?: string;
}

export function RichTextEditor({
  name,
  defaultValue,
  disabled = false,
  readOnly = false,
  onChange,
  label,
  autoFocus = false,
  typedAhead,
  height = "field",
  findReplace = false,
  findSeed,
  imageUpload,
  mentionPeople,
  placeholderNames,
  testId,
}: RichTextEditorProps) {
  const field = useFieldContext();
  // A page may name its people once for every box on it (MentionPeopleScope).
  const pagePeople = useMentionPeople();
  const people = mentionPeople ?? pagePeople;
  // State, not a ref: the editor mounts once the bridge exists, and reads it.
  const [bridge, setBridge] = useState<HTMLInputElement | null>(null);

  return (
    <div data-rich-text={name} data-testid={testId}>
      {/* type=text (hidden attribute), not type=hidden: React only reports
          input events from text-like inputs, and fieldset onChange relies on them. */}
      <input
        ref={setBridge}
        type="text"
        hidden
        name={name}
        defaultValue={defaultValue ?? ""}
        disabled={disabled}
      />
      {bridge ? (
        <EditorSurface
          bridge={bridge}
          initialHtml={asRichText(defaultValue ?? "")}
          readOnly={readOnly}
          inputId={field?.inputId}
          labelId={field?.labelId}
          errorId={field?.invalid ? field.errorId : undefined}
          invalid={field?.invalid ?? false}
          onChange={onChange}
          label={field?.labelId ? undefined : label}
          autoFocus={autoFocus}
          typedAhead={typedAhead}
          height={height}
          findReplace={findReplace}
          findSeed={findSeed}
          imageUpload={imageUpload}
          mentionPeople={people}
          placeholderNames={placeholderNames}
        />
      ) : (
        <EditorPlaceholder height={height} />
      )}
    </div>
  );
}

/** Same footprint as the editor, so nothing jumps when it arrives. */
function EditorPlaceholder({ height }: { height?: EditorHeight }) {
  return (
    <div
      aria-hidden="true"
      className={
        height === "page"
          ? "min-h-[14.75rem]"
          : "min-h-[14.75rem] rounded-md border border-line bg-surface"
      }
    />
  );
}
