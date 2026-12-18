"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Input, Select, Switch, Textarea } from "@/components/ui/form/inputs";
import { LabelListEditor } from "@/components/ui/form/label-list-editor";
import { Panel } from "@/components/ui/panel";
import { useUnsavedChangesGuard } from "@/components/ui/form/use-unsaved-changes-guard";
import { actions, datasheet, errors as errorMessages, feedback } from "@/lib/messages/common";
import { financials } from "@/lib/messages/financials";
import { deleteTemplateAction, saveTemplateAction } from "../actions";
import { formatPercent, parseFraction } from "../calc/money";
import { SECTION_VALUES } from "../schemas/fields";
import {
  saveTemplateInput,
  type Template,
  type TemplateDefinitionInput,
} from "../schemas/template";
import { fromChoice, RequiredSelect, toChoice, type RequiredChoice } from "./document-dialog";
import { LabelCombobox } from "./label-combobox";
import { MONTHS } from "./months";
import {
  fromDrafts,
  SuggestionsEditor,
  toDrafts,
  type SuggestionDraft,
} from "./suggestions-editor";
import { useFinancialAction } from "./use-financial-action";

/**
 * The master template editor (ADR-0029): settings, tax profiles, cost
 * categories, funding sources, standard lines and the document checklist new
 * financials copy (ADR-0030). Admins edit; everyone else
 * reads (the whole form is a disabled fieldset). Rates are typed as
 * percentages; the action stores fractions. Validated with the action's own
 * schema before sending; the proc checks again.
 */

const M = financials;
const T = M.templates;
const DOC = M.documents;

const EDITOR_SECTIONS = [
  { id: "tpl-settings", label: T.generalFiscal, icon: "settings" },
  { id: "tpl-tax", label: M.taxProfiles, icon: "tax" },
  { id: "tpl-lists", label: T.categoriesFunding, icon: "categories" },
  { id: "tpl-lines", label: T.standardLines, icon: "lines" },
  { id: "tpl-documents", label: DOC.heading, icon: "documents" },
] as const;

type EditorSectionId = (typeof EDITOR_SECTIONS)[number]["id"];

function SectionIcon({ name }: { name: (typeof EDITOR_SECTIONS)[number]["icon"] }) {
  const paths = {
    settings: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33H15a1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82V15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </>
    ),
    tax: (
      <>
        <line x1="19" y1="5" x2="5" y2="19" />
        <circle cx="6.5" cy="6.5" r="2.5" />
        <circle cx="17.5" cy="17.5" r="2.5" />
      </>
    ),
    categories: (
      <>
        <path d="m20.59 13.41-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
        <path d="M7 7h.01" />
      </>
    ),
    lines: (
      <>
        <path d="M8 6h13M8 12h13M8 18h13" />
        <path d="M3 6h.01M3 12h.01M3 18h.01" />
      </>
    ),
    documents: (
      <>
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <path d="M14 2v6h6M9 15l2 2 4-4" />
      </>
    ),
  };

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-4 shrink-0"
    >
      {paths[name]}
    </svg>
  );
}

interface LineState {
  uid: number;
  section: (typeof SECTION_VALUES)[number];
  description: string;
  costCategory: string;
  fundingSource: string;
  taxProfileKey: string;
  isRecurrent: boolean;
  amount: string;
}

interface DocumentState {
  uid: number;
  name: string;
  required: RequiredChoice;
  reason: string;
  suggestions: SuggestionDraft[];
}

interface ProfileState {
  key: string;
  name: string;
  rate: string;
  isDefault: boolean;
}

const percentOf = (fraction: string) => formatPercent(parseFraction(fraction) ?? 0n);

let nextUid = 1;

function initialState(template: Template | null) {
  const d = template?.definition;
  return {
    name: template?.name ?? "",
    isDefault: template?.isDefault ?? false,
    horizonYears: String(d?.horizonYears ?? 5),
    startMonth: String(d?.fiscalYearStartMonth ?? 4),
    escalationRate: d ? percentOf(d.escalationRate) : "0",
    flagThresholdRate: d ? percentOf(d.flagThresholdRate) : "10",
    profiles: (d?.taxProfiles ?? []).map((p) => ({
      ...p,
      rate: percentOf(p.rate),
    })) as ProfileState[],
    categories: d?.costCategories ?? [],
    sources: d?.fundingSources ?? [],
    lines: (d?.lines ?? []).map<LineState>((l) => ({
      uid: nextUid++,
      section: l.section,
      description: l.description,
      costCategory: l.costCategory ?? "",
      fundingSource: l.fundingSource ?? "",
      taxProfileKey: l.taxProfileKey ?? "",
      isRecurrent: l.isRecurrent,
      amount: l.amount ?? "",
    })),
    documents: (d?.documents ?? []).map<DocumentState>((doc) => ({
      uid: nextUid++,
      name: doc.name,
      required: toChoice(doc.required),
      reason: doc.reason ?? "",
      suggestions: toDrafts(doc.suggestions),
    })),
  };
}

function nextProfileKey(profiles: ProfileState[]): string {
  let n = profiles.length + 1;
  while (profiles.some((p) => p.key === `t${n}`)) n++;
  return `t${n}`;
}

export function TemplateEditor({
  template,
  canEdit,
}: {
  template: Template | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const initial = useMemo(() => initialState(template), [template]);
  const [state, setState] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [activeSection, setActiveSection] = useState<EditorSectionId>("tpl-settings");
  const action = useFinancialAction();
  useUnsavedChangesGuard(dirty);

  const change = (patch: Partial<typeof state>) => {
    setState((s) => ({ ...s, ...patch }));
    setDirty(true);
  };
  const changeLine = (uid: number, patch: Partial<LineState>) =>
    change({ lines: state.lines.map((l) => (l.uid === uid ? { ...l, ...patch } : l)) });
  const changeProfile = (index: number, patch: Partial<ProfileState>) =>
    change({
      profiles: state.profiles.map((p, i) =>
        i === index ? { ...p, ...patch } : patch.isDefault ? { ...p, isDefault: false } : p,
      ),
    });
  const addProfile = () => {
    if (state.profiles.length >= 20) return;
    change({
      profiles: [
        ...state.profiles,
        {
          key: nextProfileKey(state.profiles),
          name: "",
          rate: "0",
          isDefault: state.profiles.length === 0,
        },
      ],
    });
  };
  const removeProfile = (index: number) => {
    const removed = state.profiles[index];
    if (!removed) return;
    const profiles = state.profiles.filter((_, i) => i !== index);
    if (removed.isDefault && profiles[0]) profiles[0] = { ...profiles[0], isDefault: true };
    change({
      profiles,
      lines: state.lines.map((line) =>
        line.taxProfileKey === removed.key ? { ...line, taxProfileKey: "" } : line,
      ),
    });
  };
  const addProfileButton = (label: string) => (
    <Button variant="secondary" disabled={state.profiles.length >= 20} onClick={addProfile}>
      <span className="inline-flex items-center gap-1.5">
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="size-4"
        >
          <path d="M12 5v14M5 12h14" />
        </svg>
        {label}
      </span>
    </Button>
  );
  const changeDocument = (uid: number, patch: Partial<DocumentState>) =>
    change({ documents: state.documents.map((d) => (d.uid === uid ? { ...d, ...patch } : d)) });
  const moveDocument = (index: number, delta: -1 | 1) => {
    const documents = [...state.documents];
    const target = index + delta;
    if (target < 0 || target >= documents.length) return;
    [documents[index], documents[target]] = [documents[target]!, documents[index]!];
    change({ documents });
  };
  const moveLine = (index: number, delta: -1 | 1) => {
    const lines = [...state.lines];
    const target = index + delta;
    if (target < 0 || target >= lines.length) return;
    [lines[index], lines[target]] = [lines[target]!, lines[index]!];
    change({ lines });
  };

  const definition: TemplateDefinitionInput = {
    horizonYears: state.horizonYears,
    fiscalYearStartMonth: state.startMonth,
    escalationRate: state.escalationRate,
    flagThresholdRate: state.flagThresholdRate,
    taxProfiles: state.profiles,
    costCategories: state.categories,
    fundingSources: state.sources,
    lines: state.lines.map((l) => ({
      section: l.section,
      description: l.description,
      costCategory: l.costCategory,
      fundingSource: l.fundingSource,
      taxProfileKey: l.taxProfileKey,
      isRecurrent: l.isRecurrent,
      amount: l.amount,
    })),
    documents: state.documents.map((d) => ({
      name: d.name,
      required: fromChoice(d.required),
      reason: d.reason,
      suggestions: fromDrafts(d.suggestions),
    })),
  };
  const activeSectionIndex = EDITOR_SECTIONS.findIndex((section) => section.id === activeSection);
  const previousSection = EDITOR_SECTIONS[activeSectionIndex - 1] ?? null;
  const nextSection = EDITOR_SECTIONS[activeSectionIndex + 1] ?? null;
  const defaultProfile = state.profiles.find((profile) => profile.isDefault);
  const defaultRate = defaultProfile ? parseFraction(defaultProfile.rate) : null;
  const defaultTaxValue = !defaultProfile
    ? T.summaryNone
    : defaultRate === null
      ? defaultProfile.rate || "0"
      : `${formatPercent(defaultRate)}%`;
  const sectionCounts: Record<EditorSectionId, string | null> = {
    "tpl-settings": null,
    "tpl-tax": String(state.profiles.length),
    "tpl-lists": `${state.categories.length} · ${state.sources.length}`,
    "tpl-lines": String(state.lines.length),
    "tpl-documents": String(state.documents.length),
  };
  const fiscalMonth = MONTHS[Number(state.startMonth) - 1] ?? "";
  const advisoryRuleCount = state.documents.reduce(
    (total, document) => total + document.suggestions.length,
    0,
  );

  const save = () => {
    const input = {
      templateId: template?.id ?? null,
      name: state.name,
      isDefault: state.isDefault,
      definition,
      rowVer: template?.rowVer ?? null,
    };
    const parsed = saveTemplateInput.safeParse(input);
    if (!parsed.success) {
      const errors: Record<string, string[]> = {};
      for (const issue of parsed.error.issues)
        (errors[issue.path.join(".")] ??= []).push(issue.message);
      action.setFieldErrors(errors);
      action.setSummary(errorMessages.VALIDATION);
      const path = parsed.error.issues[0]?.path ?? [];
      const sectionByField: Record<string, EditorSectionId> = {
        taxProfiles: "tpl-tax",
        costCategories: "tpl-lists",
        fundingSources: "tpl-lists",
        lines: "tpl-lines",
        documents: "tpl-documents",
      };
      setActiveSection(
        path[0] === "definition"
          ? (sectionByField[String(path[1])] ?? "tpl-settings")
          : "tpl-settings",
      );
      return;
    }
    action.run(() => saveTemplateAction(input), {
      success: T.saved,
      onSuccess: (data) => {
        setDirty(false);
        if (!template) router.replace(`/settings/financial-templates/${data.templateId}`);
      },
    });
  };

  const discard = () => {
    setState(initial);
    setDirty(false);
    action.reset();
  };

  const remove = () => {
    if (!template) return;
    action.run(() => deleteTemplateAction({ templateId: template.id, rowVer: template.rowVer }), {
      success: feedback.deleted,
      onSuccess: () => {
        setDirty(false);
        setConfirmDelete(false);
        router.replace("/settings/financial-templates");
      },
    });
  };

  const err = (path: string) => action.fieldErrors[path];
  /** The errors under one path, keyed relative to it ("suggestions.0.amount"). */
  const errorsUnder = (prefix: string) =>
    Object.fromEntries(
      Object.entries(action.fieldErrors)
        .filter(([key]) => key.startsWith(`${prefix}.`))
        .map(([key, value]) => [key.slice(prefix.length + 1), value]),
    );

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      className="flex flex-col pb-8"
      data-testid="template-editor"
    >
      <header className="sticky top-shell z-(--z-nav) -mx-pad mb-3 border-b border-line bg-canvas/95 px-pad py-2 backdrop-blur">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <Link
              href="/settings/financial-templates"
              aria-label={T.title}
              className="mt-1 flex size-control shrink-0 items-center justify-center rounded-md border border-line bg-surface text-ink-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                className="size-4"
              >
                <path d="m15 18-6-6 6-6" />
              </svg>
            </Link>
            <div className="min-w-0">
              <p className="mb-1 text-xs font-medium text-ink-muted">
                <Link
                  href="/settings/financial-templates"
                  className="transition-colors hover:text-accent"
                >
                  {T.title}
                </Link>
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-base font-medium text-ink">
                  {template?.name || T.newTemplate}
                </h1>
                {template?.isDefault ? <Badge value={T.defaultBadge} /> : null}
                {dirty ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-warning bg-warning-soft px-2.5 py-1 text-xs font-medium text-warning">
                    <span className="size-1.5 rounded-full bg-warning" />
                    {T.unsavedChanges}
                  </span>
                ) : null}
              </div>
              {!canEdit ? <p className="mt-1 text-sm text-ink-muted">{T.adminOnly}</p> : null}
            </div>
          </div>
          {canEdit ? (
            <div className="flex shrink-0 items-center gap-2 self-end sm:self-auto">
              {dirty ? (
                <Button variant="secondary" disabled={action.pending} onClick={discard}>
                  {feedback.discard}
                </Button>
              ) : null}
              {template ? (
                <Button variant="danger" onClick={() => setConfirmDelete(true)}>
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="size-4"
                  >
                    <path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m4 4v6m6-6v6" />
                  </svg>
                  {actions.delete}
                </Button>
              ) : null}
              <Button type="submit" pending={action.pending} data-testid="save-template">
                <span className="inline-flex items-center gap-2">
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="size-4"
                  >
                    <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
                    <path d="M17 21v-8H7v8M7 3v5h8" />
                  </svg>
                  {T.saveTemplate}
                </span>
              </Button>
            </div>
          ) : null}
        </div>
      </header>

      <div className="grid items-start gap-5 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-6">
        <aside className="space-y-4 lg:sticky lg:top-32">
          <nav
            aria-label={T.sectionsHeading}
            className="rounded-lg border border-line bg-surface p-2 shadow-sm"
          >
            <div className="flex items-center justify-between gap-2 px-3 pb-2 pt-2">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                {T.sectionsHeading}
              </p>
              <span className="rounded bg-surface-raised px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
                {T.stepsCount(EDITOR_SECTIONS.length)}
              </span>
            </div>
            <div className="flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible">
              {EDITOR_SECTIONS.map((section) => {
                const isActive = section.id === activeSection;
                const count = sectionCounts[section.id];
                return (
                  <button
                    key={section.id}
                    type="button"
                    aria-current={isActive ? "step" : undefined}
                    onClick={() => setActiveSection(section.id)}
                    className={`flex min-h-control shrink-0 items-center gap-2.5 rounded-md px-3 text-left text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus lg:w-full ${
                      isActive
                        ? "bg-accent-soft text-accent-strong"
                        : "text-ink-muted hover:bg-hover hover:text-ink"
                    }`}
                  >
                    <SectionIcon name={section.icon} />
                    <span className="flex-1 truncate">{section.label}</span>
                    {count !== null ? (
                      <span
                        className={`min-w-6 rounded-full px-1.5 py-0.5 text-center text-[10px] font-semibold tabular-nums ${
                          isActive
                            ? "bg-surface text-accent-strong"
                            : "bg-surface-raised text-ink-muted"
                        }`}
                      >
                        {count}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </nav>

          <section
            aria-labelledby="template-summary-heading"
            className="hidden rounded-lg border border-line bg-surface p-pad shadow-sm lg:block"
          >
            <div className="flex items-center justify-between">
              <h2
                id="template-summary-heading"
                className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-muted"
              >
                {T.summaryHeading}
              </h2>
              <SectionIcon name="documents" />
            </div>
            <dl className="mt-4 space-y-3">
              {[
                [T.summaryHorizon, `${state.horizonYears} yrs · ${fiscalMonth.slice(0, 3)}`],
                [T.summaryDefaultTax, defaultTaxValue],
                [T.summaryAutoEscalation, `${state.escalationRate || 0}% / yr`],
                [T.summaryLowBalance, `≤ ${state.flagThresholdRate || 0}%`],
                [T.summaryAdvisoryRules, `${advisoryRuleCount} ${T.active}`],
              ].map(([label, value]) => (
                <div key={label} className="flex items-center justify-between gap-3 text-sm">
                  <dt className="truncate text-ink-muted">{label}</dt>
                  <dd className="truncate text-right font-semibold tabular-nums text-ink">
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        </aside>

        <div className="flex min-w-0 flex-col gap-5">
          <ErrorSummary message={action.summary} />
          {action.conflict ? (
            <Button variant="secondary" onClick={action.reload}>
              {M.reload}
            </Button>
          ) : null}

          <fieldset disabled={!canEdit || action.pending} className="min-w-0">
            {activeSection === "tpl-settings" ? (
              <Panel id="tpl-settings" title={T.generalFiscal} className="scroll-mt-24">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <Field label={T.name} name="name" errors={err("name")}>
                      <Input
                        value={state.name}
                        maxLength={100}
                        onChange={(e) => change({ name: e.target.value })}
                      />
                    </Field>
                  </div>
                  <Switch
                    label={T.isDefault}
                    checked={state.isDefault}
                    onChange={(e) => change({ isDefault: e.target.checked })}
                    className="sm:col-span-2"
                  />
                  <Field
                    label={M.horizonYears}
                    name="definition.horizonYears"
                    errors={err("definition.horizonYears")}
                  >
                    <Select
                      value={state.horizonYears}
                      onChange={(e) => change({ horizonYears: e.target.value })}
                    >
                      {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field
                    label={M.startMonth}
                    name="definition.fiscalYearStartMonth"
                    errors={err("definition.fiscalYearStartMonth")}
                  >
                    <Select
                      value={state.startMonth}
                      onChange={(e) => change({ startMonth: e.target.value })}
                    >
                      {MONTHS.map((month, i) => (
                        <option key={month} value={i + 1}>
                          {month}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field
                    label={M.escalationRate}
                    name="definition.escalationRate"
                    errors={err("definition.escalationRate")}
                  >
                    <Input
                      inputMode="decimal"
                      value={state.escalationRate}
                      onChange={(e) => change({ escalationRate: e.target.value })}
                    />
                  </Field>
                  <Field
                    label={M.flagThreshold}
                    name="definition.flagThresholdRate"
                    errors={err("definition.flagThresholdRate")}
                  >
                    <Input
                      inputMode="decimal"
                      value={state.flagThresholdRate}
                      onChange={(e) => change({ flagThresholdRate: e.target.value })}
                    />
                  </Field>
                </div>
              </Panel>
            ) : null}

            {activeSection === "tpl-tax" ? (
              <Panel
                id="tpl-tax"
                title={M.taxProfiles}
                action={addProfileButton(M.addProfile)}
                className="scroll-mt-24"
              >
                <p className="mb-4 text-sm text-ink-muted">{T.taxProfilesIntro}</p>
                {err("definition.taxProfiles") ? (
                  <p className="mb-4 text-sm text-danger" role="alert">
                    {err("definition.taxProfiles")![0]}
                  </p>
                ) : null}
                {state.profiles.length === 0 ? (
                  <div className="px-pad py-8 text-center">
                    <span className="mx-auto mb-3 flex size-control items-center justify-center rounded-xl bg-surface-raised text-ink-muted">
                      <SectionIcon name="tax" />
                    </span>
                    <p className="text-sm font-medium text-ink">{T.noTaxProfiles}</p>
                    <p className="mx-auto mt-1 max-w-sm text-xs text-ink-muted">
                      {T.emptyTaxProfiles}
                    </p>
                    <div className="mt-4">{addProfileButton(T.addFirstTaxProfile)}</div>
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-line">
                    <table className="w-full min-w-[560px] border-collapse text-left">
                      <thead className="bg-surface-raised text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                        <tr className="border-b border-line">
                          <th scope="col" className="py-3 pl-5 pr-3">
                            {M.profileName}
                          </th>
                          <th scope="col" className="w-40 px-3 py-3">
                            {M.rate}
                          </th>
                          <th scope="col" className="w-32 px-3 py-3 text-center">
                            {T.defaultBadge}
                          </th>
                          <th scope="col" className="w-16 py-3 pr-5 pl-3 text-right">
                            <span className="sr-only">{datasheet.actions}</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {state.profiles.map((profile, i) => (
                          <tr
                            key={profile.key}
                            data-testid="template-tax-profile"
                            className="transition-colors hover:bg-hover/50"
                          >
                            <td className="py-3 pr-3 pl-5">
                              <Field
                                label={M.profileName}
                                labelClassName="sr-only"
                                name={`definition.taxProfiles.${i}.name`}
                                errors={err(`definition.taxProfiles.${i}.name`)}
                              >
                                <Input
                                  value={profile.name}
                                  maxLength={100}
                                  onChange={(e) => changeProfile(i, { name: e.target.value })}
                                />
                              </Field>
                            </td>
                            <td className="px-3 py-3">
                              <Field
                                label={M.rate}
                                labelClassName="sr-only"
                                name={`definition.taxProfiles.${i}.rate`}
                                errors={err(`definition.taxProfiles.${i}.rate`)}
                              >
                                <div className="relative">
                                  <Input
                                    inputMode="decimal"
                                    value={profile.rate}
                                    onChange={(e) => changeProfile(i, { rate: e.target.value })}
                                    className="pr-10"
                                  />
                                  <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded bg-surface-raised px-1.5 py-0.5 text-xs font-semibold text-ink-muted">
                                    %
                                  </span>
                                </div>
                              </Field>
                            </td>
                            <td className="px-3 py-3 text-center">
                              <input
                                type="radio"
                                name="default-tax-profile"
                                aria-label={`${T.setAsDefault}: ${profile.name || profile.key}`}
                                checked={profile.isDefault}
                                onChange={() => changeProfile(i, { isDefault: true })}
                                className="size-4 accent-accent"
                              />
                            </td>
                            <td className="py-3 pr-5 pl-3 text-right">
                              <Button
                                variant="ghost"
                                aria-label={M.removeProfile(profile.name || profile.key)}
                                onClick={() => removeProfile(i)}
                                className="min-w-9 px-2"
                              >
                                <svg
                                  aria-hidden="true"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="1.8"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  className="size-4"
                                >
                                  <path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m4 4v6m6-6v6" />
                                </svg>
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Panel>
            ) : null}

            {activeSection === "tpl-lists" ? (
              <Panel
                id="tpl-lists"
                title={`${M.costCategories} · ${M.fundingSources}`}
                className="scroll-mt-24"
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  <LabelListEditor
                    legend={M.costCategories}
                    labels={state.categories}
                    maxLength={150}
                    errors={err("definition.costCategories")}
                    onChange={(categories) => change({ categories })}
                    testId="cost-categories"
                  />
                  <LabelListEditor
                    legend={M.fundingSources}
                    labels={state.sources}
                    maxLength={150}
                    errors={err("definition.fundingSources")}
                    onChange={(sources) => change({ sources })}
                    testId="funding-sources"
                  />
                </div>
              </Panel>
            ) : null}

            {activeSection === "tpl-lines" ? (
              <Panel id="tpl-lines" title={T.standardLines} className="scroll-mt-24">
                <ol className="flex flex-col gap-3">
                  {state.lines.map((line, i) => {
                    const path = `definition.lines.${i}`;
                    const name = line.description || `${M.line} ${i + 1}`;
                    return (
                      <li
                        key={line.uid}
                        className="grid gap-3 rounded-md border border-line bg-surface p-3 sm:grid-cols-2 lg:grid-cols-4"
                        data-testid="template-line"
                      >
                        <Field label={M.section} name={`${path}.section`}>
                          <Select
                            value={line.section}
                            onChange={(e) =>
                              changeLine(line.uid, {
                                section: e.target.value as LineState["section"],
                              })
                            }
                          >
                            {SECTION_VALUES.map((s) => (
                              <option key={s} value={s}>
                                {M.sections[s]}
                              </option>
                            ))}
                          </Select>
                        </Field>
                        <div className="sm:col-span-1 lg:col-span-3">
                          <Field
                            label={M.description}
                            name={`${path}.description`}
                            errors={err(`${path}.description`)}
                          >
                            <Input
                              value={line.description}
                              maxLength={255}
                              onChange={(e) =>
                                changeLine(line.uid, { description: e.target.value })
                              }
                            />
                          </Field>
                        </div>
                        <Field
                          label={M.costCategory}
                          name={`${path}.costCategory`}
                          errors={err(`${path}.costCategory`)}
                        >
                          <LabelCombobox
                            name={`${path}.costCategory`}
                            labels={state.categories}
                            value={line.costCategory}
                            onChange={(costCategory) => changeLine(line.uid, { costCategory })}
                          />
                        </Field>
                        <Field
                          label={M.fundingSource}
                          name={`${path}.fundingSource`}
                          errors={err(`${path}.fundingSource`)}
                        >
                          <LabelCombobox
                            name={`${path}.fundingSource`}
                            labels={state.sources}
                            value={line.fundingSource}
                            onChange={(fundingSource) => changeLine(line.uid, { fundingSource })}
                          />
                        </Field>
                        <Field
                          label={M.taxProfile}
                          name={`${path}.taxProfileKey`}
                          errors={err(`${path}.taxProfileKey`)}
                        >
                          <Select
                            value={line.taxProfileKey}
                            onChange={(e) =>
                              changeLine(line.uid, { taxProfileKey: e.target.value })
                            }
                          >
                            <option value="">{M.noTax}</option>
                            {state.profiles.map((p) => (
                              <option key={p.key} value={p.key}>
                                {p.name || p.key}
                              </option>
                            ))}
                          </Select>
                        </Field>
                        <Field
                          label={T.amount}
                          name={`${path}.amount`}
                          errors={err(`${path}.amount`)}
                        >
                          <Input
                            inputMode="decimal"
                            value={line.amount}
                            onChange={(e) => changeLine(line.uid, { amount: e.target.value })}
                          />
                        </Field>
                        <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-4">
                          <Switch
                            label={M.recurrent}
                            checked={line.isRecurrent}
                            onChange={(e) =>
                              changeLine(line.uid, { isRecurrent: e.target.checked })
                            }
                          />
                          <span className="flex-1" />
                          <Button
                            variant="ghost"
                            aria-label={M.moveUp(name)}
                            disabled={i === 0}
                            onClick={() => moveLine(i, -1)}
                          >
                            ↑
                          </Button>
                          <Button
                            variant="ghost"
                            aria-label={M.moveDown(name)}
                            disabled={i === state.lines.length - 1}
                            onClick={() => moveLine(i, 1)}
                          >
                            ↓
                          </Button>
                          <Button
                            variant="ghost"
                            aria-label={M.deleteLine(name)}
                            onClick={() =>
                              change({ lines: state.lines.filter((l) => l.uid !== line.uid) })
                            }
                          >
                            {actions.delete}
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ol>
                <div>
                  <Button
                    variant="secondary"
                    disabled={state.lines.length >= 300}
                    onClick={() =>
                      change({
                        lines: [
                          ...state.lines,
                          {
                            uid: nextUid++,
                            section: "operating",
                            description: "",
                            costCategory: "",
                            fundingSource: "",
                            taxProfileKey: state.profiles.find((p) => p.isDefault)?.key ?? "",
                            isRecurrent: false,
                            amount: "",
                          },
                        ],
                      })
                    }
                  >
                    {M.addLine(M.sections.operating)}
                  </Button>
                </div>
              </Panel>
            ) : null}

            {activeSection === "tpl-documents" ? (
              <Panel id="tpl-documents" title={DOC.heading} className="scroll-mt-24">
                {err("definition.documents") ? (
                  <p className="text-sm text-danger" role="alert">
                    {err("definition.documents")!.join(" ")}
                  </p>
                ) : null}
                {state.documents.length === 0 ? (
                  <p className="text-sm text-ink-muted">{DOC.empty}</p>
                ) : null}
                <ol className="flex flex-col gap-3">
                  {state.documents.map((doc, i) => {
                    const path = `definition.documents.${i}`;
                    const label = doc.name || `${DOC.name} ${i + 1}`;
                    return (
                      <li
                        key={doc.uid}
                        className="flex flex-col gap-3 rounded-md border border-line p-3"
                        data-testid={`template-document-${i}`}
                      >
                        <div className="grid gap-3 sm:grid-cols-2">
                          <Field
                            label={DOC.name}
                            name={`${path}.name`}
                            errors={err(`${path}.name`)}
                          >
                            <Input
                              value={doc.name}
                              maxLength={200}
                              onChange={(e) => changeDocument(doc.uid, { name: e.target.value })}
                            />
                          </Field>
                          <Field label={DOC.required} name={`${path}.required`}>
                            <RequiredSelect
                              value={doc.required}
                              onChange={(required) => changeDocument(doc.uid, { required })}
                            />
                          </Field>
                        </div>
                        <Field
                          label={DOC.reason}
                          name={`${path}.reason`}
                          errors={err(`${path}.reason`)}
                        >
                          <Textarea
                            rows={2}
                            maxLength={2000}
                            value={doc.reason}
                            onChange={(e) => changeDocument(doc.uid, { reason: e.target.value })}
                          />
                        </Field>
                        <SuggestionsEditor
                          value={doc.suggestions}
                          onChange={(suggestions) => changeDocument(doc.uid, { suggestions })}
                          errors={errorsUnder(path)}
                          idPrefix={`tpl-doc-${doc.uid}`}
                        />
                        <div className="flex flex-wrap justify-end gap-1">
                          <Button
                            variant="ghost"
                            aria-label={DOC.moveUp(label)}
                            disabled={i === 0}
                            onClick={() => moveDocument(i, -1)}
                          >
                            ↑
                          </Button>
                          <Button
                            variant="ghost"
                            aria-label={DOC.moveDown(label)}
                            disabled={i === state.documents.length - 1}
                            onClick={() => moveDocument(i, 1)}
                          >
                            ↓
                          </Button>
                          <Button
                            variant="ghost"
                            aria-label={DOC.remove(label)}
                            onClick={() =>
                              change({
                                documents: state.documents.filter((d) => d.uid !== doc.uid),
                              })
                            }
                          >
                            {DOC.removeLabel}
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ol>
                <div>
                  <Button
                    variant="secondary"
                    disabled={state.documents.length >= 50}
                    data-testid="template-add-document"
                    onClick={() =>
                      change({
                        documents: [
                          ...state.documents,
                          { uid: nextUid++, name: "", required: "", reason: "", suggestions: [] },
                        ],
                      })
                    }
                  >
                    {DOC.add}
                  </Button>
                </div>
              </Panel>
            ) : null}
          </fieldset>

          <footer className="flex items-center justify-between border-t border-line pt-4">
            <div>
              {previousSection ? (
                <Button variant="secondary" onClick={() => setActiveSection(previousSection.id)}>
                  <span className="inline-flex items-center gap-2">
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      className="size-4"
                    >
                      <path d="M19 12H5m7 7-7-7 7-7" />
                    </svg>
                    {T.previousStep(previousSection.label)}
                  </span>
                </Button>
              ) : null}
            </div>
            <div>
              {nextSection ? (
                <Button variant="secondary" onClick={() => setActiveSection(nextSection.id)}>
                  <span className="inline-flex items-center gap-2">
                    {T.nextStep(nextSection.label)}
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      className="size-4"
                    >
                      <path d="M5 12h14m-7-7 7 7-7 7" />
                    </svg>
                  </span>
                </Button>
              ) : canEdit ? (
                <Button type="submit" pending={action.pending} data-testid="save-template-stepper">
                  <span className="inline-flex items-center gap-2">
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="size-4"
                    >
                      <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
                      <path d="M17 21v-8H7v8M7 3v5h8" />
                    </svg>
                    {T.saveTemplate}
                  </span>
                </Button>
              ) : null}
            </div>
          </footer>
        </div>
      </div>

      {template ? (
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title={T.deleteTemplate(template.name)}
          body={T.deleteBody}
          confirmLabel={actions.delete}
          onConfirm={remove}
          pending={action.pending}
        />
      ) : null}
    </form>
  );
}
