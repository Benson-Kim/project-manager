"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Input, Select, Textarea } from "@/components/ui/form/inputs";
import { messages } from "@/lib/messages";
import { setProjectGovernanceModeAction } from "../actions";
import { GOVERNANCE_MODES, PROJECT_CODE_MAX, type GovernanceMode } from "../schemas/settings";

const L = messages.governance;

/**
 * The project's own governance choice: the mode it runs under, its short code for document
 * numbers, and how the method was tailored here. Only a project manager sees it — the proc asks
 * for Manager level again, and a workspace Admin holds that everywhere.
 */
export function GovernanceModeCard({
  projectId,
  mode,
  projectCode,
  tailoringNotes,
  rowVer,
}: {
  projectId: number;
  mode: GovernanceMode;
  projectCode: string | null;
  tailoringNotes: string | null;
  rowVer: number;
}) {
  const [form, setForm] = useState({
    governanceMode: mode,
    projectCode: projectCode ?? "",
    tailoringNotes: tailoringNotes ?? "",
  });
  const [version, setVersion] = useState(rowVer);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();

  function save() {
    setError(null);
    setSaved(false);
    start(async () => {
      try {
        const result = await setProjectGovernanceModeAction({
          projectId,
          governanceMode: form.governanceMode,
          projectCode: form.projectCode.trim() === "" ? null : form.projectCode.trim(),
          tailoringNotes: form.tailoringNotes.trim() === "" ? null : form.tailoringNotes,
          rowVer: version,
        });
        if (result.ok) {
          setVersion(result.data.rowVer);
          setSaved(true);
        } else {
          setError(result.error.message);
        }
      } catch {
        setError(messages.errors.INTERNAL);
      }
    });
  }

  return (
    <section
      data-testid="governance-mode-card"
      className="rounded-2xl border border-line bg-surface p-5 shadow-sm"
    >
      <h2 className="text-sm font-semibold tracking-tight text-ink">{L.mode.label}</h2>
      <p className="mt-1 text-xs text-ink-muted">{L.mode.help}</p>
      <ErrorSummary message={error} />
      <div className="mt-4 flex flex-col gap-4">
        <Field label={L.mode.label} name="governanceMode">
          <Select
            value={form.governanceMode}
            onChange={(e) =>
              setForm((f) => ({ ...f, governanceMode: e.target.value as GovernanceMode }))
            }
          >
            {GOVERNANCE_MODES.map((option) => (
              <option key={option} value={option}>
                {option === "PRINCE2" ? L.mode.prince2 : L.mode.standard}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={L.projectCode} name="projectCode">
          <Input
            value={form.projectCode}
            maxLength={PROJECT_CODE_MAX}
            onChange={(e) => setForm((f) => ({ ...f, projectCode: e.target.value }))}
          />
        </Field>
        <Field label={L.tailoringNotes} name="tailoringNotes">
          <Textarea
            value={form.tailoringNotes}
            rows={3}
            onChange={(e) => setForm((f) => ({ ...f, tailoringNotes: e.target.value }))}
          />
        </Field>
        <div className="flex items-center gap-3">
          <Button type="button" pending={pending} onClick={save}>
            {messages.actions.save}
          </Button>
          {saved ? <span className="text-xs text-ink-muted">{L.mode.saved}</span> : null}
        </div>
      </div>
    </section>
  );
}
