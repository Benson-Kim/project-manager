"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useAnnouncer } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Select } from "@/components/ui/form/inputs";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/toast";
import { notifySaved } from "@/lib/cross-window";
import { errors as errorsMessages } from "@/lib/messages/common";
import {
  assignments as assignmentsMessages,
  people as peopleMessages,
} from "@/lib/messages/projects";
import { assignedEntity } from "@/modules/assignments/schemas/assignment";
import { offboardPersonAction, previewOffboardAction } from "../actions";
import { offboardProjects, reassignmentPlan, type OffboardProject } from "../offboard";
import type { Person } from "../schemas/person";

const P = peopleMessages;
const E = assignmentsMessages.entities;

const entityLabel = (name: string) => {
  const entity = assignedEntity(name);
  return entity ? E[entity] : assignmentsMessages.otherRecord;
};

/**
 * Offboarding in two steps. First what the person still holds, project by project, with who takes
 * each project's open work (or nobody) and whether their sign-in is turned off too. Then a
 * confirmation that says what will happen. The proc does all of it in one transaction.
 */
export function OffboardWizard({
  person,
  people,
  onClose,
}: {
  person: Person;
  people: readonly Person[];
  onClose: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const [pending, start] = useTransition();
  const [projects, setProjects] = useState<OffboardProject[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picks, setPicks] = useState<ReadonlyMap<number, number | null>>(new Map());
  const [deactivate, setDeactivate] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const replacements = useMemo(
    () => people.filter((p) => p.isActive && p.personId !== person.personId),
    [people, person.personId],
  );

  useEffect(() => {
    let live = true;
    void previewOffboardAction({ personId: person.personId })
      .then((result) => {
        if (!live) return;
        if (result.ok) setProjects(offboardProjects(result.data));
        else setError(result.error.message);
      })
      .catch(() => {
        if (live) setError(errorsMessages.INTERNAL);
      });
    return () => {
      live = false;
    };
  }, [person.personId]);

  const pick = (projectId: number, value: string) =>
    setPicks((current) => new Map(current).set(projectId, value === "" ? null : Number(value)));

  const offboard = () => {
    if (!projects) return;
    setError(null);
    start(async () => {
      try {
        const result = await offboardPersonAction({
          personId: person.personId,
          reassignments: reassignmentPlan(projects, picks),
          deactivateUser: deactivate,
          rowVer: person.rowVer,
        });
        if (result.ok) {
          toast({ variant: "success", title: P.offboardDone });
          announce(P.offboardDone);
          notifySaved();
          router.refresh();
          onClose();
        } else {
          setConfirming(false);
          setError(result.error.message);
        }
      } catch {
        setConfirming(false);
        setError(errorsMessages.INTERNAL);
      }
    });
  };

  return (
    <Dialog
      open
      wide
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
      title={P.offboardTitle(person.displayName)}
      description={confirming ? P.offboardBody(person.displayName) : P.offboardIntro}
    >
      <div className="flex max-h-[calc(100dvh-10rem)] flex-col gap-4 overflow-y-auto">
        <ErrorSummary message={error} />
        {projects === null && !error ? <Spinner /> : null}
        {projects !== null && projects.length === 0 ? (
          <p className="text-sm text-ink-muted">{P.offboardNothing}</p>
        ) : null}
        {projects?.map((project) => (
          <section
            key={project.projectId}
            className="flex flex-col gap-2 rounded-md border border-line p-3"
            data-testid="offboard-project"
          >
            <h3 className="text-heading font-semibold text-ink">
              {project.projectName}{" "}
              <span className="font-normal text-ink-muted">{P.openItems(project.total)}</span>
            </h3>
            <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-xs text-ink-muted">
              {project.counts.map((count) => (
                <li key={count.entityName}>
                  {P.stakeholderDelete.usage(entityLabel(count.entityName), count.openCount)}
                </li>
              ))}
            </ul>
            {confirming ? (
              <p className="text-sm text-ink">
                {picks.get(project.projectId)
                  ? replacements.find((p) => p.personId === picks.get(project.projectId))
                      ?.displayName
                  : P.leaveUnassigned}
              </p>
            ) : (
              <Field label={P.takesOver(project.projectName)} name={`takes-${project.projectId}`}>
                <Select
                  value={String(picks.get(project.projectId) ?? "")}
                  disabled={pending}
                  data-testid="offboard-replacement"
                  onChange={(event) => pick(project.projectId, event.target.value)}
                >
                  <option value="">{P.leaveUnassigned}</option>
                  {replacements.map((p) => (
                    <option key={p.personId} value={p.personId}>
                      {p.displayName}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </section>
        ))}
        {person.userId !== null ? (
          <label className="flex min-h-control items-center gap-2 text-sm text-ink">
            <input
              type="checkbox"
              checked={deactivate}
              disabled={pending || confirming}
              data-testid="offboard-deactivate"
              onChange={(event) => setDeactivate(event.target.checked)}
            />
            {P.deactivateLogin}
          </label>
        ) : null}
      </div>
      <DialogActions onCancel={pending ? undefined : onClose}>
        {confirming ? (
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={() => setConfirming(false)}
          >
            {P.back}
          </Button>
        ) : null}
        {confirming ? (
          <Button
            type="button"
            variant="destructive"
            pending={pending}
            data-testid="offboard-confirm"
            onClick={offboard}
          >
            {P.offboard}
          </Button>
        ) : (
          <Button
            type="button"
            disabled={projects === null}
            data-testid="offboard-next"
            onClick={() => setConfirming(true)}
          >
            {P.next}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
