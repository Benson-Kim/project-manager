"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { DialogActions } from "@/components/ui/dialog";
import { Field } from "@/components/ui/form/field";
import { Input, Select, Switch } from "@/components/ui/form/inputs";
import { PLACEHOLDER_CHIP } from "@/components/ui/rich-text/placeholder-chip";
import { RichTextEditor } from "@/components/ui/rich-text/rich-text-editor";
import {
  SharedEditorToolbar,
  SharedToolbarScope,
  useSharedToolbar,
} from "@/components/ui/rich-text/shared-toolbar";
import {
  notes as notesMessages,
  pageTemplates as pageTemplatesMessages,
} from "@/lib/messages/notes";
import { placeholderRanges } from "@/lib/rich-text/placeholders";
import {
  PAGE_PLACEHOLDER_NAMES,
  fillTemplate,
  type PagePlaceholderContext,
} from "../../../notebook/placeholders";
import type { TemplateDraft } from "../../../notebook/template-draft";
import {
  PAGE_TEMPLATE_DESCRIPTION_MAX,
  PAGE_TEMPLATE_NAME_MAX,
  PAGE_TEMPLATE_TITLE_MAX,
} from "../../../schemas/page-template";
import {
  PAGE_FONT_FAMILIES,
  PAGE_FONT_SIZE_CHOICES,
  type PageFontFamily,
  type PageFontSize,
} from "../../../schemas/page-layout";
import { PlaceholderPicker } from "./placeholder-picker";

const M = pageTemplatesMessages;
const N = notesMessages;
const KNOWN = new Set<string>(PAGE_PLACEHOLDER_NAMES);

const FAMILY_LABELS: Record<PageFontFamily, string> = {
  "font-sans": N.fontSans,
  "font-serif": N.fontSerif,
  "font-mono": N.fontMono,
  "font-display": N.fontDisplay,
};

type Target = "title" | "body";

/**
 * Writes one template (ADR-0093): its name and description, the page title it gives, the typeface
 * and size, and the page text in the app's own editor with its whole toolbar. Placeholders go in
 * from the picker where the person was typing and show as chips; the preview fills them in with
 * this page's values, or samples where the page has none.
 */
export function TemplateEditor({
  draft,
  canShare,
  sample,
  pending,
  refusal,
  onSave,
  onCancel,
}: {
  draft: TemplateDraft;
  /** The person manages this project, so a new template may be shared with it. */
  canShare: boolean;
  sample: PagePlaceholderContext;
  pending: boolean;
  refusal: string | null;
  onSave: (draft: TemplateDraft) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(draft);
  const set = (patch: Partial<TemplateDraft>) => setValue((current) => ({ ...current, ...patch }));
  const titleRef = useRef<HTMLInputElement>(null);
  const targetRef = useRef<Target>("body");

  const insertInTitle = (token: string) => {
    const input = titleRef.current;
    const from = input?.selectionStart ?? value.title.length;
    const to = input?.selectionEnd ?? from;
    const next = value.title.slice(0, from) + token + value.title.slice(to);
    if (next.length > PAGE_TEMPLATE_TITLE_MAX) return;
    set({ title: next });
    requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(from + token.length, from + token.length);
    });
  };

  const sizes: readonly PageFontSize[] = (
    PAGE_FONT_SIZE_CHOICES as readonly PageFontSize[]
  ).includes(value.fontSize)
    ? PAGE_FONT_SIZE_CHOICES
    : [...PAGE_FONT_SIZE_CHOICES, value.fontSize];

  return (
    <form
      className="space-y-4"
      data-testid="page-template-editor"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(value);
      }}
      onKeyDown={(event) => {
        // Saves the template, not the page behind it.
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.requestSubmit();
        }
      }}
    >
      <Field label={M.name} name="name">
        <Input
          value={value.name}
          onChange={(e) => set({ name: e.target.value })}
          maxLength={PAGE_TEMPLATE_NAME_MAX}
          required
          autoFocus
        />
      </Field>
      <Field label={M.description} name="description">
        <Input
          value={value.description}
          onChange={(e) => set({ description: e.target.value })}
          maxLength={PAGE_TEMPLATE_DESCRIPTION_MAX}
        />
      </Field>
      <Field label={M.pageTitle} name="title">
        <Input
          ref={titleRef}
          value={value.title}
          onChange={(e) => set({ title: e.target.value })}
          onFocus={() => (targetRef.current = "title")}
          maxLength={PAGE_TEMPLATE_TITLE_MAX}
          placeholder={M.pageTitleHint}
        />
      </Field>
      <TokenLine text={value.title} />
      <div className="grid grid-cols-2 gap-3">
        <Field label={M.typeface} name="fontFamily">
          <Select
            value={value.fontFamily}
            onChange={(e) => set({ fontFamily: e.target.value as PageFontFamily })}
          >
            {PAGE_FONT_FAMILIES.map((family) => (
              <option key={family} value={family}>
                {FAMILY_LABELS[family]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={M.textSize} name="fontSize">
          <Select
            value={value.fontSize}
            onChange={(e) => set({ fontSize: e.target.value as PageFontSize })}
          >
            {sizes.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <SharedToolbarScope>
        <TemplateBody
          html={draft.html}
          onChange={(html) => set({ html })}
          targetRef={targetRef}
          onInsertInTitle={insertInTitle}
        />
      </SharedToolbarScope>

      {draft.id === null && canShare ? (
        <Switch
          label={M.shareWithProject}
          checked={value.shared}
          onChange={(e) => set({ shared: e.target.checked })}
        />
      ) : (
        <p className="text-xs text-ink-muted">{value.shared ? M.sharedHint : M.personalHint}</p>
      )}

      <LivePreview value={value} sample={sample} />

      {refusal ? (
        <p role="alert" className="text-sm text-danger" data-testid="page-template-refusal">
          {refusal}
        </p>
      ) : null}
      <DialogActions onCancel={onCancel}>
        <Button type="submit" pending={pending}>
          {M.save}
        </Button>
      </DialogActions>
    </form>
  );
}

/** The page text with the toolbar of its own scope, and the picker that writes into it. */
function TemplateBody({
  html,
  onChange,
  targetRef,
  onInsertInTitle,
}: {
  html: string;
  onChange: (html: string) => void;
  targetRef: RefObject<Target>;
  onInsertInTitle: (token: string) => void;
}) {
  const shared = useSharedToolbar();
  const insert = (token: string) => {
    if (targetRef.current === "title") {
      onInsertInTitle(token);
      return;
    }
    shared?.active?.editor.chain().focus().insertContent(token).run();
  };
  return (
    <div className="space-y-2">
      <PlaceholderPicker onInsert={insert} />
      <div className="space-y-1" onFocus={() => (targetRef.current = "body")}>
        <p className="text-sm text-ink">{M.body}</p>
        <SharedEditorToolbar />
        <RichTextEditor
          name="html"
          defaultValue={html}
          onChange={onChange}
          label={M.body}
          height="panel"
          placeholderNames={PAGE_PLACEHOLDER_NAMES}
          testId="page-template-body"
        />
      </div>
    </div>
  );
}

/** The title's placeholders shown as chips, since a plain text box cannot tint its own words. */
function TokenLine({ text }: { text: string }) {
  const ranges = placeholderRanges(text, KNOWN);
  if (ranges.length === 0) return null;
  const parts: ReactNode[] = [];
  let at = 0;
  for (const range of ranges) {
    if (range.from > at) parts.push(text.slice(at, range.from));
    parts.push(
      <span key={range.from} className={PLACEHOLDER_CHIP}>
        {text.slice(range.from, range.to)}
      </span>,
    );
    at = range.to;
  }
  parts.push(text.slice(at));
  return (
    <p className="-mt-2 text-xs text-ink-muted" aria-hidden="true">
      {parts}
    </p>
  );
}

/** Filled in a moment after the last change, so typing stays quick on a long template. */
function LivePreview({ value, sample }: { value: TemplateDraft; sample: PagePlaceholderContext }) {
  const [shown, setShown] = useState(() => ({ ...fillTemplate(toTemplate(value), sample), n: 0 }));
  useEffect(() => {
    const timer = setTimeout(
      () =>
        setShown((current) => ({ ...fillTemplate(toTemplate(value), sample), n: current.n + 1 })),
      350,
    );
    return () => clearTimeout(timer);
  }, [value, sample]);

  return (
    <section aria-label={M.livePreview} className="space-y-1" data-testid="page-template-preview">
      <p className="text-sm text-ink">{M.livePreview}</p>
      <div
        className={`rounded-md border border-line bg-surface-sunken p-3 ${value.fontFamily}`}
        style={{ fontSize: value.fontSize }}
      >
        {shown.title ? <p className="mb-2 text-lg font-semibold text-ink">{shown.title}</p> : null}
        <RichTextEditor
          key={shown.n}
          name="preview"
          defaultValue={shown.html}
          label={M.livePreview}
          readOnly
        />
      </div>
    </section>
  );
}

function toTemplate(value: TemplateDraft) {
  return { title: value.title.trim() === "" ? null : value.title, html: value.html };
}
