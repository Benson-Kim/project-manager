"use client";

import { PageHeader } from "@/components/ui/page-header";
import { Toolbar } from "@/components/ui/toolbar";
import { listEmptyState } from "@/components/ui/states";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Input, Select, Switch, Textarea } from "@/components/ui/form/inputs";
import { useUnsavedChangesGuard } from "@/components/ui/form/use-unsaved-changes-guard";
import { notifySaved } from "@/lib/cross-window";
import { formatDate } from "@/lib/format";
import { dayInZone, resolveTimeZone } from "@/lib/local-time";
import { actions as actionsMessages, errors as errorsMessages } from "@/lib/messages/common";
import { governance as governanceMessages } from "@/lib/messages/governance";
import { useEditRowVer } from "@/lib/use-edit-row-version";
import { createLessonAction, deleteLessonAction, updateLessonAction } from "../actions";
import {
  ACTION_OWNER_MAX,
  LESSON_ACTION_STATUSES,
  LESSON_AUDIENCES,
  LESSON_POLARITIES,
  LOGGED_BY_MAX,
  type Lesson,
  type LessonActionStatus,
  type LessonAudience,
  type LessonPolarity,
} from "../schemas/lesson";
import { PersonPicker } from "@/modules/people/components/person-picker";
import type { PickerOption } from "./picker-option";

const L = governanceMessages.lessons;

const dateValue = (value: Date | null) => (value ? formatDate(value) : "");

const toDate = (value: string) => (value.trim() === "" ? null : new Date(`${value}T00:00:00Z`));

const toId = (value: string) => (value === "" ? null : Number(value));

const idValue = (value: number | null) => (value == null ? "" : String(value));

const defaultToday = () => dayInZone(resolveTimeZone());

function OptionSelect({
  value,
  options,
  emptyLabel,
  onChange,
}: {
  value: string;
  options: PickerOption[];
  emptyLabel: string;
  onChange: (value: string) => void;
}) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{emptyLabel}</option>
      {options.map((option) => (
        <option key={option.id} value={option.id}>
          {option.label}
        </option>
      ))}
    </Select>
  );
}

// ---------------------------------------------------------------------------
// The lesson's own form
// ---------------------------------------------------------------------------

interface LessonFormState {
  dateLogged: string;
  loggedBy: string;
  stageId: string;
  audience: LessonAudience;
  polarity: LessonPolarity;
  eventText: string;
  effectText: string;
  causesTrigger: string;
  earlyWarnings: string;
  identifiedAsRisk: boolean;
  riskIssueId: string;
  recommendations: string;
  actionOwner: string;
  actionOwnerPersonId: string;
  loggedByPersonId: string;
  actionStatus: LessonActionStatus;
}

const emptyLessonForm = (today: string): LessonFormState => ({
  dateLogged: today,
  loggedBy: "",
  stageId: "",
  audience: "Project",
  polarity: "Negative",
  eventText: "",
  effectText: "",
  causesTrigger: "",
  earlyWarnings: "",
  identifiedAsRisk: false,
  riskIssueId: "",
  recommendations: "",
  actionOwner: "",
  actionOwnerPersonId: "",
  loggedByPersonId: "",
  actionStatus: "Open",
});

const lessonFormOf = (lesson: Lesson): LessonFormState => ({
  dateLogged: dateValue(lesson.dateLogged),
  loggedBy: lesson.loggedBy,
  stageId: idValue(lesson.stageId),
  audience: lesson.audience,
  polarity: lesson.polarity,
  eventText: lesson.eventText,
  effectText: lesson.effectText ?? "",
  causesTrigger: lesson.causesTrigger ?? "",
  earlyWarnings: lesson.earlyWarnings ?? "",
  identifiedAsRisk: lesson.identifiedAsRisk,
  riskIssueId: idValue(lesson.riskIssueId),
  recommendations: lesson.recommendations,
  actionOwner: lesson.actionOwner ?? "",
  actionOwnerPersonId: idValue(lesson.actionOwnerPersonId),
  loggedByPersonId: idValue(lesson.loggedByPersonId),
  actionStatus: lesson.actionStatus,
});

function LessonForm({
  initial,
  rowVer = 0,
  stages,
  issues,
  pending,
  onCancel,
  onSubmit,
}: {
  initial: LessonFormState;
  rowVer?: number;
  stages: PickerOption[];
  issues: PickerOption[];
  pending: boolean;
  onCancel: () => void;
  onSubmit: (form: LessonFormState, rowVer: number) => void;
}) {
  const [form, setForm] = useState(initial);
  const openedVer = useEditRowVer(rowVer, initial);
  const set = <K extends keyof LessonFormState>(key: K, value: LessonFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  return (
    <div className="mt-4 grid gap-4 sm:grid-cols-2">
      <Field label={L.dateLogged} name="dateLogged">
        <Input
          type="date"
          value={form.dateLogged}
          onChange={(e) => set("dateLogged", e.target.value)}
        />
      </Field>
      <Field label={L.loggedBy} name="loggedBy">
        <PersonPicker
          personIdName="loggedByPersonId"
          textName="loggedBy"
          keepName
          maxLength={LOGGED_BY_MAX}
          defaultPersonId={Number(form.loggedByPersonId) || null}
          defaultPersonName={form.loggedBy}
          defaultText={form.loggedBy}
          onValue={(loggedBy, loggedByPersonId) =>
            setForm((f) => ({ ...f, loggedBy, loggedByPersonId }))
          }
        />
      </Field>
      <Field label={L.stage} name="stageId">
        <OptionSelect
          value={form.stageId}
          options={stages}
          emptyLabel={L.noStage}
          onChange={(value) => set("stageId", value)}
        />
      </Field>
      <Field label={L.audience} name="audience">
        <Select
          value={form.audience}
          onChange={(e) => set("audience", e.target.value as LessonAudience)}
        >
          {LESSON_AUDIENCES.map((audience) => (
            <option key={audience} value={audience}>
              {L.audiences[audience]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={L.polarity} name="polarity">
        <Select
          value={form.polarity}
          onChange={(e) => set("polarity", e.target.value as LessonPolarity)}
        >
          {LESSON_POLARITIES.map((polarity) => (
            <option key={polarity} value={polarity}>
              {L.polarities[polarity]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={L.actionStatus} name="actionStatus">
        <Select
          value={form.actionStatus}
          onChange={(e) => set("actionStatus", e.target.value as LessonActionStatus)}
        >
          {LESSON_ACTION_STATUSES.map((status) => (
            <option key={status} value={status}>
              {L.actionStatuses[status]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={L.actionOwner} name="actionOwner">
        <PersonPicker
          personIdName="actionOwnerPersonId"
          textName="actionOwner"
          keepName
          maxLength={ACTION_OWNER_MAX}
          defaultPersonId={Number(form.actionOwnerPersonId) || null}
          defaultPersonName={form.actionOwner}
          defaultText={form.actionOwner}
          onValue={(actionOwner, actionOwnerPersonId) =>
            setForm((f) => ({ ...f, actionOwner, actionOwnerPersonId }))
          }
        />
      </Field>
      <Field label={L.riskIssue} name="riskIssueId">
        <OptionSelect
          value={form.riskIssueId}
          options={issues}
          emptyLabel={L.noRiskIssue}
          onChange={(value) => set("riskIssueId", value)}
        />
      </Field>
      <div className="sm:col-span-2">
        <Switch
          data-testid="lesson-identified-as-risk"
          label={L.identifiedAsRisk}
          checked={form.identifiedAsRisk}
          onChange={(e) => set("identifiedAsRisk", e.target.checked)}
        />
      </div>
      <div className="sm:col-span-2">
        <Field label={L.event} name="eventText">
          <Textarea
            value={form.eventText}
            rows={3}
            onChange={(e) => set("eventText", e.target.value)}
          />
        </Field>
      </div>
      <div className="sm:col-span-2">
        <Field label={L.effect} name="effectText">
          <Textarea
            value={form.effectText}
            rows={2}
            onChange={(e) => set("effectText", e.target.value)}
          />
        </Field>
      </div>
      <div className="sm:col-span-2">
        <Field label={L.causes} name="causesTrigger">
          <Textarea
            value={form.causesTrigger}
            rows={2}
            onChange={(e) => set("causesTrigger", e.target.value)}
          />
        </Field>
      </div>
      <div className="sm:col-span-2">
        <Field label={L.earlyWarnings} name="earlyWarnings">
          <Textarea
            value={form.earlyWarnings}
            rows={2}
            onChange={(e) => set("earlyWarnings", e.target.value)}
          />
        </Field>
      </div>
      <div className="sm:col-span-2">
        <Field label={L.recommendations} name="recommendations">
          <Textarea
            value={form.recommendations}
            rows={3}
            onChange={(e) => set("recommendations", e.target.value)}
          />
        </Field>
      </div>
      <div className="flex items-center gap-3 sm:col-span-2">
        <Button type="button" pending={pending} onClick={() => onSubmit(form, openedVer)}>
          {actionsMessages.save}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {actionsMessages.cancel}
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The page's view
// ---------------------------------------------------------------------------

/**
 * The lessons log: one card a lesson, newest first as the proc returns them. A lesson records the
 * event, its effect, what caused or triggered it and what warned of it early, and the
 * recommendation that follows, which is then carried from Open through to Embedded or Closed.
 *
 * The three filters narrow the rows already loaded. Audience, polarity and action status are
 * check constraints with no lookup-list key, so there is nothing for a URL-bound list filter to
 * offer; a plain Select over the loaded rows is the whole of it.
 */
export function LessonsLogView({
  projectId,
  lessons: initialLessons,
  stages,
  issues,
  canCreate,
  canEdit,
  canDelete,
  today: viewerToday,
}: {
  projectId: number;
  lessons: Lesson[];
  stages: PickerOption[];
  issues: PickerOption[];
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  /** Viewer's calendar day ("YYYY-MM-DD") from the server. */
  today?: string;
}) {
  const currentDay = viewerToday ?? defaultToday();
  const [lessons, setLessons] = useState(initialLessons);
  const [fromServer, setFromServer] = useState(initialLessons);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [removing, setRemoving] = useState<Lesson | null>(null);
  const [audienceFilter, setAudienceFilter] = useState<"" | LessonAudience>("");
  const [polarityFilter, setPolarityFilter] = useState<"" | LessonPolarity>("");
  const [statusFilter, setStatusFilter] = useState<"" | LessonActionStatus>("");
  const [pending, start] = useTransition();
  const router = useRouter();

  if (fromServer !== initialLessons) {
    setFromServer(initialLessons);
    setLessons(initialLessons);
  }

  useUnsavedChangesGuard(adding || editingId !== null);

  const shown = useMemo(
    () =>
      lessons.filter(
        (row) =>
          (audienceFilter === "" || row.audience === audienceFilter) &&
          (polarityFilter === "" || row.polarity === polarityFilter) &&
          (statusFilter === "" || row.actionStatus === statusFilter),
      ),
    [lessons, audienceFilter, polarityFilter, statusFilter],
  );

  function run(work: () => Promise<void>) {
    setError(null);
    start(async () => {
      try {
        await work();
      } catch {
        setError(errorsMessages.INTERNAL);
      }
    });
  }

  const lessonInput = (form: LessonFormState) => ({
    dateLogged: toDate(form.dateLogged) ?? new Date(`${currentDay}T00:00:00Z`),
    loggedBy: form.loggedBy,
    stageId: toId(form.stageId),
    audience: form.audience,
    polarity: form.polarity,
    eventText: form.eventText,
    effectText: form.effectText,
    causesTrigger: form.causesTrigger,
    earlyWarnings: form.earlyWarnings,
    identifiedAsRisk: form.identifiedAsRisk,
    riskIssueId: toId(form.riskIssueId),
    recommendations: form.recommendations,
    actionOwner: form.actionOwner,
    actionOwnerPersonId: toId(form.actionOwnerPersonId),
    loggedByPersonId: toId(form.loggedByPersonId),
    actionStatus: form.actionStatus,
  });

  useUnsavedChangesGuard(adding || editingId !== null);

  function createRow(form: LessonFormState) {
    run(async () => {
      const result = await createLessonAction({ projectId, ...lessonInput(form) });
      if (!result.ok) return setError(result.error.message);
      setLessons((rows) => [result.data, ...rows]);
      setAdding(false);
      notifySaved();
      router.refresh();
    });
  }

  function saveRow(lesson: Lesson, form: LessonFormState, rowVer: number) {
    run(async () => {
      const result = await updateLessonAction({
        lessonId: lesson.lessonId,
        rowVer,
        ...lessonInput(form),
      });
      if (!result.ok) return setError(result.error.message);
      setLessons((rows) =>
        rows.map((row) => (row.lessonId === lesson.lessonId ? result.data : row)),
      );
      setEditingId(null);
      notifySaved();
      router.refresh();
    });
  }

  function removeRow(lesson: Lesson) {
    run(async () => {
      const result = await deleteLessonAction({
        lessonId: lesson.lessonId,
        rowVer: lesson.rowVer,
      });
      if (!result.ok) return setError(result.error.message);
      setLessons((rows) => rows.filter((row) => row.lessonId !== lesson.lessonId));
      setRemoving(null);
      notifySaved();
      router.refresh();
    });
  }

  return (
    <>
      <PageHeader
        title={L.title}
        action={
          canCreate && !adding ? (
            <Button type="button" variant="secondary" onClick={() => setAdding(true)}>
              {L.newLesson}
            </Button>
          ) : undefined
        }
      />
      <div data-testid="lessons-log" className="flex flex-col gap-3">
        <p className="text-sm text-ink-muted">{L.intro}</p>
        <ErrorSummary message={error} />

        <Toolbar>
          <label>
            <span className="sr-only">{L.filterAudience}</span>
            <Select
              data-testid="lesson-audience-filter"
              className="w-auto"
              value={audienceFilter}
              onChange={(e) => setAudienceFilter(e.target.value as "" | LessonAudience)}
            >
              <option value="">{L.allAudiences}</option>
              {LESSON_AUDIENCES.map((audience) => (
                <option key={audience} value={audience}>
                  {L.audiences[audience]}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <span className="sr-only">{L.filterPolarity}</span>
            <Select
              data-testid="lesson-polarity-filter"
              className="w-auto"
              value={polarityFilter}
              onChange={(e) => setPolarityFilter(e.target.value as "" | LessonPolarity)}
            >
              <option value="">{L.allPolarities}</option>
              {LESSON_POLARITIES.map((polarity) => (
                <option key={polarity} value={polarity}>
                  {L.polarities[polarity]}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <span className="sr-only">{L.filterActionStatus}</span>
            <Select
              data-testid="lesson-status-filter"
              className="w-auto"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as "" | LessonActionStatus)}
            >
              <option value="">{L.allActionStatuses}</option>
              {LESSON_ACTION_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {L.actionStatuses[status]}
                </option>
              ))}
            </Select>
          </label>
        </Toolbar>

        {adding ? (
          <section className="rounded-xl border border-line bg-surface p-pad shadow-sm">
            <h3 className="text-heading font-semibold tracking-tight text-ink">{L.newLesson}</h3>
            <LessonForm
              initial={emptyLessonForm(currentDay)}
              stages={stages}
              issues={issues}
              pending={pending}
              onCancel={() => setAdding(false)}
              onSubmit={createRow}
            />
          </section>
        ) : null}

        {shown.length === 0 && !adding
          ? listEmptyState(Boolean(audienceFilter || polarityFilter || statusFilter), L.empty)
          : null}

        {shown.map((lesson) => (
          <section
            key={lesson.lessonId}
            data-testid="lesson"
            className="rounded-xl border border-line bg-surface p-pad shadow-sm"
          >
            <div className="flex flex-wrap items-center gap-3">
              <h3 className="text-heading font-semibold tracking-tight text-ink">
                {dateValue(lesson.dateLogged)}
              </h3>
              <span className="text-xs text-ink-muted">{L.polarities[lesson.polarity]}</span>
              <span className="text-xs text-ink-muted">{L.audiences[lesson.audience]}</span>
              <span className="text-xs text-ink-muted">
                {L.actionStatuses[lesson.actionStatus]}
              </span>
              <span className="text-xs text-ink-muted">{lesson.stageName ?? L.noStage}</span>
              {canEdit && editingId !== lesson.lessonId ? (
                <Button type="button" variant="ghost" onClick={() => setEditingId(lesson.lessonId)}>
                  {L.editLesson}
                </Button>
              ) : null}
              {canDelete ? (
                <Button type="button" variant="ghost" onClick={() => setRemoving(lesson)}>
                  {L.deleteLesson}
                </Button>
              ) : null}
            </div>

            {editingId === lesson.lessonId ? (
              <LessonForm
                initial={lessonFormOf(lesson)}
                rowVer={lesson.rowVer}
                stages={stages}
                issues={issues}
                pending={pending}
                onCancel={() => setEditingId(null)}
                onSubmit={(form, rowVer) => saveRow(lesson, form, rowVer)}
              />
            ) : (
              <dl className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                <div className="flex gap-2 sm:col-span-2">
                  <dt className="text-ink-muted">{L.event}</dt>
                  <dd className="text-ink">{lesson.eventText}</dd>
                </div>
                <div className="flex gap-2 sm:col-span-2">
                  <dt className="text-ink-muted">{L.recommendations}</dt>
                  <dd className="text-ink">{lesson.recommendations}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-ink-muted">{L.effect}</dt>
                  <dd className="text-ink">{lesson.effectText ?? L.notSet}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-ink-muted">{L.causes}</dt>
                  <dd className="text-ink">{lesson.causesTrigger ?? L.notSet}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-ink-muted">{L.earlyWarnings}</dt>
                  <dd className="text-ink">{lesson.earlyWarnings ?? L.notSet}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-ink-muted">{L.loggedBy}</dt>
                  <dd className="text-ink">{lesson.loggedBy}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-ink-muted">{L.actionOwner}</dt>
                  <dd className="text-ink">{lesson.actionOwner ?? L.noActionOwner}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-ink-muted">{L.identifiedAsRisk}</dt>
                  <dd className="text-ink">
                    {lesson.identifiedAsRisk
                      ? (lesson.riskIssueDescription ?? L.wasRisk)
                      : L.wasNotRisk}
                  </dd>
                </div>
              </dl>
            )}
          </section>
        ))}

        <ConfirmDialog
          open={removing !== null}
          onOpenChange={(open) => (open ? null : setRemoving(null))}
          title={L.deleteLesson}
          body={L.deleteLessonConfirm}
          confirmLabel={actionsMessages.delete}
          pending={pending}
          onConfirm={() => removing && removeRow(removing)}
        />
      </div>
    </>
  );
}
