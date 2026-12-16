"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Input, Select, Textarea } from "@/components/ui/form/inputs";
import { notifySaved } from "@/lib/cross-window";
import { actions as actionsMessages, errors as errorsMessages } from "@/lib/messages/common";
import { governance as governanceMessages } from "@/lib/messages/governance";
import { setProjectGovernanceModeAction } from "../actions";
import { GOVERNANCE_MODES, PROJECT_CODE_MAX, type GovernanceMode } from "../schemas/settings";

const L = governanceMessages;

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
  const serverForm = {
    governanceMode: mode,
    projectCode: projectCode ?? "",
    tailoringNotes: tailoringNotes ?? "",
  };
  const [form, setForm] = useState(serverForm);
  const [fromServer, setFromServer] = useState({ ...serverForm, rowVer });
  const [version, setVersion] = useState(rowVer);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();

  const dirty =
    form.governanceMode !== fromServer.governanceMode ||
    form.projectCode !== fromServer.projectCode ||
    form.tailoringNotes !== fromServer.tailoringNotes;

  if (
    fromServer.governanceMode !== serverForm.governanceMode ||
    fromServer.projectCode !== serverForm.projectCode ||
    fromServer.tailoringNotes !== serverForm.tailoringNotes ||
    fromServer.rowVer !== rowVer
  ) {
    setFromServer({ ...serverForm, rowVer });
    setVersion((current) => Math.max(current, rowVer));
    if (!dirty) setForm(serverForm);
  }

  function save() {
    setError(null);
    setSaved(false);
    start(async () => {
      try {
        const trimmedCode = form.projectCode.trim();
        const trimmedNotes = form.tailoringNotes.trim();
        const result = await setProjectGovernanceModeAction({
          projectId,
          governanceMode: form.governanceMode,
          projectCode: trimmedCode === "" ? null : trimmedCode,
          tailoringNotes: trimmedNotes === "" ? null : form.tailoringNotes,
          rowVer: version,
        });
        if (result.ok) {
          const nextForm = {
            governanceMode: result.data.governanceMode,
            projectCode: result.data.projectCode ?? "",
            tailoringNotes: result.data.tailoringNotes ?? "",
          };
          setFromServer({ ...nextForm, rowVer: result.data.rowVer });
          setForm(nextForm);
          setVersion(result.data.rowVer);
          setSaved(true);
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
            {actionsMessages.save}
          </Button>
          {saved ? <span className="text-xs text-ink-muted">{L.mode.saved}</span> : null}
        </div>
      </div>
    </section>
  );
}
