"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Input, Switch } from "@/components/ui/form/inputs";
import { notifySaved } from "@/lib/cross-window";
import { settings as settingsMessages } from "@/lib/messages/admin";
import { errors as errorsMessages } from "@/lib/messages/common";
import { governance as governanceMessages } from "@/lib/messages/governance";
import { applyPrince2PresetsAction, updateGovernanceSettingsAction } from "../actions";
import {
  DOCUMENT_LINK_BASE_MAX,
  DOCUMENT_PATTERN_MAX,
  DOCUMENT_PREFIX_MAX,
  FOOTER_NOTICE_MAX,
  GOVERNANCE_MODES,
  updateGovernanceSettingsInput,
  type GovernanceMode,
  type GovernanceSettings,
} from "../schemas/settings";

const L = settingsMessages.governance;

/**
 * Settings > Governance, Admin only. Everything a governance document shows about the workspace is
 * edited here, and every field may be left empty: an empty prefix or link base simply drops out of
 * the document rather than being filled with someone else's house style.
 */
export function GovernanceSettingsForm({ settings }: { settings: GovernanceSettings }) {
  const [form, setForm] = useState(settings);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [presetPending, startPreset] = useTransition();
  const router = useRouter();

  const set = <K extends keyof GovernanceSettings>(key: K, value: GovernanceSettings[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  function save() {
    setError(null);
    setNote(null);
    const parsed = updateGovernanceSettingsInput.safeParse(form);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? errorsMessages.VALIDATION);
      return;
    }
    start(async () => {
      try {
        const result = await updateGovernanceSettingsAction(parsed.data);
        if (result.ok) {
          setForm(result.data);
          setNote(L.saved);
          notifySaved();
          router.refresh();
        } else {
          setError(result.error.message);
        }
      } catch {
        setError(errorsMessages.INTERNAL);
      }
    });
  }

  function applyPresets() {
    setError(null);
    setNote(null);
    startPreset(async () => {
      try {
        const result = await applyPrince2PresetsAction({});
        if (result.ok) {
          setNote(L.presetAdded(result.data.reduce((total, list) => total + list.added, 0)));
          notifySaved();
          router.refresh();
        } else {
          setError(result.error.message);
        }
      } catch {
        setError(errorsMessages.INTERNAL);
      }
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <ErrorSummary message={error} />
      <div className="rounded-xl border border-line bg-surface p-pad shadow-sm">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={L.defaultMode} name="defaultGovernanceMode">
            <select
              data-testid="default-governance-mode"
              className="h-control w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink"
              value={form.defaultGovernanceMode}
              onChange={(e) => set("defaultGovernanceMode", e.target.value as GovernanceMode)}
            >
              {GOVERNANCE_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {mode === "PRINCE2"
                    ? governanceMessages.mode.prince2
                    : governanceMessages.mode.standard}
                </option>
              ))}
            </select>
          </Field>
          <Field label={L.documentPrefix} name="documentPrefix">
            <Input
              value={form.documentPrefix}
              maxLength={DOCUMENT_PREFIX_MAX}
              onChange={(e) => set("documentPrefix", e.target.value)}
            />
          </Field>
          <Field label={L.documentNumberPattern} name="documentNumberPattern">
            <Input
              value={form.documentNumberPattern}
              maxLength={DOCUMENT_PATTERN_MAX}
              onChange={(e) => set("documentNumberPattern", e.target.value)}
            />
          </Field>
          <Field label={L.documentLinkBase} name="documentLinkBase">
            <Input
              value={form.documentLinkBase}
              maxLength={DOCUMENT_LINK_BASE_MAX}
              onChange={(e) => set("documentLinkBase", e.target.value)}
            />
          </Field>
          <Field label={L.reportFooterNotice} name="reportFooterNotice">
            <Input
              value={form.reportFooterNotice}
              maxLength={FOOTER_NOTICE_MAX}
              onChange={(e) => set("reportFooterNotice", e.target.value)}
            />
          </Field>
        </div>
        <p className="mt-2 text-xs text-ink-muted">{L.documentNumberPatternHelp}</p>
        <p className="mt-1 text-xs text-ink-muted">{L.documentNumberPatternHint}</p>
        <p className="mt-1 text-xs text-ink-muted">{L.documentLinkBaseHelp}</p>
        <div className="mt-4">
          <Switch
            label={L.includeOverviewAdvice}
            checked={form.includeOverviewAdviceByDefault}
            onChange={(e) => set("includeOverviewAdviceByDefault", e.target.checked)}
          />
          <p className="text-xs text-ink-muted">{L.includeOverviewAdviceHelp}</p>
        </div>
        <div className="mt-5 flex items-center gap-3">
          <Button type="button" pending={pending} onClick={save}>
            {L.save}
          </Button>
          {note ? <span className="text-xs text-ink-muted">{note}</span> : null}
        </div>
      </div>

      <div className="rounded-xl border border-line bg-surface p-pad shadow-sm">
        <h2 className="text-heading font-semibold tracking-tight text-ink">{L.presetTitle}</h2>
        <p className="mt-1 max-w-2xl text-xs text-ink-muted">{L.presetIntro}</p>
        <p className="mt-1 max-w-2xl text-xs text-ink-muted">{L.presetKeeps}</p>
        <div className="mt-4">
          <Button
            type="button"
            variant="secondary"
            pending={presetPending}
            onClick={applyPresets}
            data-testid="apply-prince2-presets"
          >
            {L.presetApply}
          </Button>
        </div>
      </div>
    </div>
  );
}
