"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Switch } from "@/components/ui/form/inputs";
import { Panel } from "@/components/ui/panel";
import { useToast } from "@/components/ui/toast";
import { notifySaved } from "@/lib/cross-window";
import { projectTemplates as projectTemplatesMessages } from "@/lib/messages/projects";
import { setProjectTemplateAction } from "../actions";

const T = projectTemplatesMessages;

/**
 * "Use as template" on the project overview, for the project's Manager or an Admin (the page
 * mounts it only for them). It saves on its own, so the charter form keeps whatever is typed in it
 * and takes the new version on the refresh.
 */
export function ProjectTemplatePanel({
  projectId,
  isTemplate,
  rowVer,
}: {
  projectId: number;
  isTemplate: boolean;
  rowVer: number;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function toggle(next: boolean) {
    setError(null);
    startTransition(async () => {
      const result = await setProjectTemplateAction({ projectId, isTemplate: next, rowVer });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      toast({ variant: "success", title: next ? T.nowTemplate : T.noLongerTemplate });
      router.refresh();
      notifySaved();
    });
  }

  return (
    <Panel id="project-template" title={T.panelTitle} testId="project-template">
      <Switch
        label={T.toggle}
        checked={isTemplate}
        disabled={pending}
        onChange={(event) => toggle(event.target.checked)}
        data-testid="project-template-toggle"
      />
      <p className="text-sm text-ink-muted">{T.toggleHint}</p>
      {isTemplate ? (
        <Link
          href={`/projects/new/template?from=${projectId}`}
          className="mt-2 inline-flex min-h-control items-center text-sm font-medium text-accent"
        >
          {T.startFromThis}
        </Link>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      ) : null}
    </Panel>
  );
}
