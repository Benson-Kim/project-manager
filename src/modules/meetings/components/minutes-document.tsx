import { Fragment, type ReactNode } from "react";
import { previewText } from "@/components/ui/data-view/datasheet";
import { formatDate } from "@/lib/format";
import { messages } from "@/lib/messages";
import { sectionTitle } from "../minutes-sections";
import type { MeetingWorkspace, WorkspaceActionItem } from "../schemas/meeting";
import { meetingTimes } from "../schemas/meeting-display";
import {
  allActionNodes,
  buildMinutes,
  carriedOverActions,
  itemName,
  type ActionNode,
  type CarriedOver,
} from "../schemas/minutes";
import {
  fillTokens,
  isFieldShown,
  type LayoutFieldKey,
  type LayoutSection,
  type LayoutSectionKey,
  type MinutesLayout,
  type TokenValues,
} from "../schemas/print-layout";
import { minutesLook, type MinutesLook } from "./minutes-look";

const M = messages.meetings;

/** Which stored rich text a block is, so a caller can hand over a view it rendered already. */
export type RichRef =
  | { kind: "point"; id: number }
  | { kind: "section"; id: number }
  | { kind: "meeting"; field: "Objective" | "Description" | "Conclusion" };

/** Renders stored rich text through the sanitised path; the document itself never does. */
export type RichRenderer = (ref: RichRef, html: string, className?: string) => ReactNode;

export interface MinutesDocumentProps {
  workspace: MeetingWorkspace;
  layout: MinutesLayout;
  projectName: string;
  /** "YYYY-MM-DD", for what is overdue in the carried-over list. */
  today: string;
  rich: RichRenderer;
  /**
   * Wraps each section as printed, or puts something in its place. The print layout uses it to
   * open a section for editing where it stands; printing leaves every section as it is.
   */
  renderSection?: (key: LayoutSectionKey, printed: ReactNode) => ReactNode;
}

type Shown = (field: LayoutFieldKey) => boolean;

function Details({ items }: { items: Array<[string, string | null]> }) {
  const filled = items.filter(([, value]) => value);
  if (filled.length === 0) return null;
  return (
    <dl className="grid grid-cols-1 gap-x-8 gap-y-2 sm:grid-cols-2 print:grid-cols-2">
      {filled.map(([label, value]) => (
        <div key={label} className="flex flex-col">
          <dt className="text-ink-muted">{label}</dt>
          <dd className="wrap-anywhere">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function People({
  title,
  people,
  testId,
  look,
}: {
  title: string;
  people: string[];
  testId: string;
  look: MinutesLook;
}) {
  return (
    <section className="flex flex-col gap-1" data-testid={testId}>
      <h2 className={`${look.heading} font-semibold`}>{title}</h2>
      {people.length === 0 ? (
        <p className="text-ink-muted">{M.noneRecorded}</p>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {people.map((label, index) => (
            <li key={`${index}-${label}`} className="wrap-anywhere">
              {label}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** A section's printed heading; numbered, when the look asks for it, by the stylesheet. */
function SectionHeading({ text, look }: { text: string; look: MinutesLook }) {
  return (
    <h2 className={`${look.heading} font-semibold wrap-anywhere`} data-minutes-heading="">
      {text}
    </h2>
  );
}

function GroupHeading({ text, look }: { text: string | null; look: MinutesLook }) {
  return text ? <SectionHeading text={text} look={look} /> : null;
}

function ActionHead({ shown }: { shown: Shown }) {
  return (
    <thead>
      <tr className="border-b border-line text-left">
        <th scope="col" className="py-1 pr-3 font-medium">
          {M.action}
        </th>
        {shown("personResponsible") ? (
          <th scope="col" className="py-1 pr-3 font-medium">
            {M.personResponsible}
          </th>
        ) : null}
        {shown("dueDate") ? (
          <th scope="col" className="py-1 pr-3 font-medium whitespace-nowrap">
            {M.dueDate}
          </th>
        ) : null}
        {shown("status") ? (
          <th scope="col" className="py-1 font-medium whitespace-nowrap">
            {M.status}
          </th>
        ) : null}
      </tr>
    </thead>
  );
}

const doneText = (action: WorkspaceActionItem) =>
  action.Status === "completed" ? "text-ink-muted line-through" : "";

function ActionCells({ action, shown }: { action: WorkspaceActionItem; shown: Shown }) {
  return (
    <>
      <td className={`py-1 pr-3 wrap-anywhere ${doneText(action)}`}>{action.Action}</td>
      {shown("personResponsible") ? (
        <td className="py-1 pr-3 wrap-anywhere">{action.AssigneeName}</td>
      ) : null}
      {shown("dueDate") ? (
        <td className="py-1 pr-3 whitespace-nowrap tabular-nums">{formatDate(action.DueDate)}</td>
      ) : null}
      {shown("status") ? (
        <td className="py-1 whitespace-nowrap">{M.actionStatus[action.Status]}</td>
      ) : null}
    </>
  );
}

/** One action's details as a list line: who, when and where it stands, each only when shown. */
function ActionDetails({
  person,
  due,
  status,
  shown,
}: {
  person: string | null;
  due: string | null;
  status: string | null;
  shown: Shown;
}) {
  const details = [
    shown("personResponsible") && person ? `${M.personResponsible}: ${person}` : null,
    shown("dueDate") && due ? `${M.dueDate}: ${due}` : null,
    shown("status") && status ? status : null,
  ].filter((detail): detail is string => detail !== null);
  if (details.length === 0) return null;
  return <span className="block text-ink-muted wrap-anywhere">{details.join(" · ")}</span>;
}

/** The actions of one parent as a list, each with its follow-ups listed under it. */
function ActionsList({
  actions,
  name,
  shown,
}: {
  actions: ActionNode[];
  name: string;
  shown: Shown;
}) {
  return (
    <ul className="flex flex-col gap-2" data-testid="print-actions" aria-label={M.actionsOf(name)}>
      {actions.map((node) => (
        <li key={node.action.MeetingActionItemId} className="flex flex-col gap-1">
          <span className={`wrap-anywhere ${doneText(node.action)}`}>{node.action.Action}</span>
          <ActionDetails
            person={node.action.AssigneeName}
            due={formatDate(node.action.DueDate)}
            status={M.actionStatus[node.action.Status]}
            shown={shown}
          />
          {shown("followUps") && node.followUps.length > 0 ? (
            <ul className="flex flex-col gap-1 pl-4 text-ink-muted">
              {node.followUps.map((followUp) => (
                <li
                  key={followUp.MeetingActionFollowUpId}
                  data-testid="print-follow-up"
                  className="flex flex-col"
                >
                  <span className="wrap-anywhere">
                    <span className="pr-1">{M.followUp}:</span>
                    {followUp.FollowUp}
                  </span>
                  <ActionDetails
                    person={followUp.AssigneeName}
                    due={formatDate(followUp.DueDate)}
                    status={formatDate(followUp.FollowUpDate)}
                    shown={shown}
                  />
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * The actions of one parent, each followed by its follow-ups indented under it, so the printed
 * minutes show the same one-to-many the workspace edits. A table, or a list when the look asks.
 */
function Actions({
  actions,
  name,
  shown,
  look,
}: {
  actions: ActionNode[];
  name: string;
  shown: Shown;
  look: MinutesLook;
}) {
  if (actions.length === 0) return null;
  if (look.actionItems === "list")
    return <ActionsList actions={actions} name={name} shown={shown} />;
  return (
    <table className="w-full border-collapse" data-testid="print-actions">
      <caption className="sr-only">{M.actionsOf(name)}</caption>
      <ActionHead shown={shown} />
      <tbody>
        {actions.map((node) => (
          <Fragment key={node.action.MeetingActionItemId}>
            <tr className="border-b border-line align-top">
              <ActionCells action={node.action} shown={shown} />
            </tr>
            {shown("followUps")
              ? node.followUps.map((followUp) => (
                  <tr
                    key={followUp.MeetingActionFollowUpId}
                    data-testid="print-follow-up"
                    className="border-b border-line align-top text-ink-muted"
                  >
                    <td className="py-1 pr-3 pl-4 wrap-anywhere">
                      <span className="pr-1">{M.followUp}:</span>
                      {followUp.FollowUp}
                    </td>
                    {shown("personResponsible") ? (
                      <td className="py-1 pr-3 wrap-anywhere">{followUp.AssigneeName}</td>
                    ) : null}
                    {shown("dueDate") ? (
                      <td className="py-1 pr-3 whitespace-nowrap tabular-nums">
                        {formatDate(followUp.DueDate)}
                      </td>
                    ) : null}
                    {shown("status") ? (
                      <td className="py-1 whitespace-nowrap tabular-nums">
                        {formatDate(followUp.FollowUpDate)}
                      </td>
                    ) : null}
                  </tr>
                ))
              : null}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}

/** The unfinished actions this meeting inherits from the project's earlier ones. */
function CarriedOverTable({
  rows,
  title,
  shown,
  look,
}: {
  rows: CarriedOver[];
  title: string;
  shown: Shown;
  look: MinutesLook;
}) {
  const from = (action: CarriedOver["action"]) =>
    M.carriedFrom(action.FromSubject ?? messages.app.untitled);
  return (
    <section className="flex flex-col gap-1" data-testid="print-carried-over">
      <SectionHeading text={title} look={look} />
      {look.actionItems === "list" ? (
        <ul className="flex flex-col gap-2">
          {rows.map(({ action }) => (
            <li key={action.MeetingActionItemId} className="flex flex-col gap-1">
              <span className="wrap-anywhere">{action.Action}</span>
              <span className="block text-ink-muted">{from(action)}</span>
              <ActionDetails
                person={action.AssigneeName}
                due={formatDate(action.DueDate)}
                status={M.actionStatus[action.Status]}
                shown={shown}
              />
            </li>
          ))}
        </ul>
      ) : (
        <table className="w-full border-collapse">
          <ActionHead shown={shown} />
          <tbody>
            {rows.map(({ action }) => (
              <tr key={action.MeetingActionItemId} className="border-b border-line align-top">
                <td className="py-1 pr-3 wrap-anywhere">
                  {action.Action}
                  <span className="block text-ink-muted">{from(action)}</span>
                </td>
                {shown("personResponsible") ? (
                  <td className="py-1 pr-3 wrap-anywhere">{action.AssigneeName}</td>
                ) : null}
                {shown("dueDate") ? (
                  <td className="py-1 pr-3 whitespace-nowrap tabular-nums">
                    {formatDate(action.DueDate)}
                  </td>
                ) : null}
                {shown("status") ? (
                  <td className="py-1 whitespace-nowrap">{M.actionStatus[action.Status]}</td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

interface SectionContext {
  workspace: MeetingWorkspace;
  today: string;
  rich: RichRenderer;
  shown: Shown;
  title: string;
  look: MinutesLook;
}

type SectionRenderer = (section: LayoutSection, context: SectionContext) => ReactNode;

/**
 * The heading a section prints under when its layout gives none: the title the meeting gave a
 * built-in section, or its standard name. The present-and-apologies block and the added sections
 * have no heading of their own.
 */
export function defaultSectionHeading(
  key: LayoutSectionKey,
  sections: MeetingWorkspace["sections"],
): string | null {
  switch (key) {
    case "Agenda":
      return sectionTitle(sections, "Agenda", M.agenda);
    case "Summary":
      return sectionTitle(sections, "Summary", M.notes);
    case "Conclusion":
      return sectionTitle(sections, "Conclusion", M.conclusion);
    case "CarryOver":
      return sectionTitle(sections, "CarryOver", M.carriedOver);
    case "ActionItems":
      return M.actionItems;
    default:
      return null;
  }
}

/** The heading a section prints under: the layout's own, else its default. */
const headingOf = (section: LayoutSection, workspace: MeetingWorkspace) =>
  section.heading || defaultSectionHeading(section.key, workspace.sections) || "";

const SECTIONS: Record<LayoutSectionKey, SectionRenderer> = {
  Attendance: (section, { workspace, shown, look }) => {
    const present = workspace.participants.filter((p) => !p.IsApology).map((p) => p.Label);
    const apologies = workspace.participants.filter((p) => p.IsApology).map((p) => p.Label);
    if (!shown("present") && !shown("apologies")) return null;
    return (
      <>
        <GroupHeading text={section.heading} look={look} />
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 print:grid-cols-2">
          {shown("present") ? (
            <People title={M.present} people={present} testId="print-present" look={look} />
          ) : null}
          {shown("apologies") ? (
            <People title={M.apologies} people={apologies} testId="print-apologies" look={look} />
          ) : null}
        </div>
      </>
    );
  },
  Agenda: (section, { workspace, rich, shown, look }) => {
    const agenda = buildMinutes(workspace);
    return (
      <section className="flex flex-col gap-3" data-testid="print-agenda">
        <SectionHeading text={headingOf(section, workspace)} look={look} />
        {agenda.length === 0 ? (
          <p className="text-ink-muted">{M.noAgenda}</p>
        ) : (
          <ol className="flex flex-col gap-5">
            {agenda.map((node, index) => {
              const position = index + 1;
              const name = itemName(node.item.AgendaItem, M.agendaItem);
              return (
                <li
                  key={node.item.MeetingAgendaItemId}
                  data-testid="print-agenda-item"
                  className="flex flex-col gap-3"
                >
                  <h3 className={`flex gap-2 ${look.heading} font-semibold wrap-anywhere`}>
                    <span className="tabular-nums">{position}.</span>{" "}
                    <span>{node.item.AgendaItem}</span>
                  </h3>
                  {node.points.length > 0 ? (
                    <ol className="flex flex-col gap-3 pl-6">
                      {node.points.map((child, pointIndex) => (
                        <li
                          key={child.point.MeetingDiscussionPointId}
                          data-testid="print-discussion-point"
                          className="flex flex-col gap-2"
                        >
                          <div className="flex gap-2">
                            <span className="shrink-0 text-ink-muted tabular-nums">
                              {`${position}.${pointIndex + 1}`}
                            </span>{" "}
                            {child.point.DiscussionPoint
                              ? rich(
                                  { kind: "point", id: child.point.MeetingDiscussionPointId },
                                  child.point.DiscussionPoint,
                                  "min-w-0 flex-1",
                                )
                              : null}
                          </div>
                          <Actions
                            actions={child.actions}
                            name={itemName(
                              previewText(child.point.DiscussionPoint),
                              M.discussionPoint,
                            )}
                            shown={shown}
                            look={look}
                          />
                        </li>
                      ))}
                    </ol>
                  ) : null}
                  <div className="pl-6">
                    <Actions actions={node.actions} name={name} shown={shown} look={look} />
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    );
  },
  Summary: (section, { workspace, rich, shown, look }) => {
    const { Objective, Description } = workspace.meeting;
    const objective = shown("objective") ? Objective : null;
    const description = shown("description") ? Description : null;
    if (!objective && !description) return null;
    return (
      <section className="flex flex-col gap-3" data-testid="print-summary">
        <SectionHeading text={headingOf(section, workspace)} look={look} />
        {objective ? (
          <section className="flex flex-col gap-1">
            <h3 className="font-semibold">{M.objective}</h3>
            {rich({ kind: "meeting", field: "Objective" }, objective)}
          </section>
        ) : null}
        {description ? (
          <section className="flex flex-col gap-1">
            <h3 className="font-semibold">{M.description}</h3>
            {rich({ kind: "meeting", field: "Description" }, description)}
          </section>
        ) : null}
      </section>
    );
  },
  AddedSections: (section, { workspace, rich, look }) => {
    const added = workspace.sections.filter((s) => s.SectionKey === null);
    if (added.length === 0) return null;
    return (
      <>
        <GroupHeading text={section.heading} look={look} />
        {added.map((s) => (
          <section
            key={s.MeetingMinutesSectionId}
            className="flex flex-col gap-1"
            data-testid="print-custom-section"
          >
            <SectionHeading text={s.Title} look={look} />
            {s.Body ? rich({ kind: "section", id: s.MeetingMinutesSectionId }, s.Body) : null}
          </section>
        ))}
      </>
    );
  },
  Conclusion: (section, { workspace, rich, shown, look }) => {
    const { Conclusion, DateReceived } = workspace.meeting;
    const received = shown("dateReceived") ? formatDate(DateReceived) : null;
    if (!Conclusion && !received) return null;
    return (
      <>
        {Conclusion ? (
          <section className="flex flex-col gap-1" data-testid="print-conclusion">
            <SectionHeading text={headingOf(section, workspace)} look={look} />
            {rich({ kind: "meeting", field: "Conclusion" }, Conclusion)}
          </section>
        ) : null}
        <Details items={[[M.dateReceived, received]]} />
      </>
    );
  },
  CarryOver: (section, { workspace, today, shown, look }) => {
    const rows = carriedOverActions(workspace.carriedOver, today);
    if (rows.length === 0) return null;
    return (
      <CarriedOverTable
        rows={rows}
        title={headingOf(section, workspace)}
        shown={shown}
        look={look}
      />
    );
  },
  ActionItems: (section, { workspace, shown, title, look }) => {
    const raised = allActionNodes(workspace);
    return (
      <section className="flex flex-col gap-3" data-testid="print-action-items">
        <SectionHeading text={headingOf(section, workspace)} look={look} />
        {raised.length === 0 ? (
          <p className="text-ink-muted">{M.noActionItems}</p>
        ) : (
          <Actions actions={raised} name={title} shown={shown} look={look} />
        )}
      </section>
    );
  },
};

export function tokenValues(workspace: MeetingWorkspace, projectName: string): TokenValues {
  return {
    meetingTitle: workspace.meeting.Subject ?? messages.app.untitled,
    meetingDate: formatDate(workspace.meeting.StartDate),
    projectName,
  };
}

const LOGO_SRC = "/brand/modulus-logo-on-light.png";

/**
 * The minutes as they print, laid out by a layout: the header, the sections in the layout's
 * order with the ones it hides left out, and the footer, in the layout's look. One renderer for
 * the print page and the editor's print layout, so what the editor shows is what the printer
 * gets. Every piece of text a user typed into the layout is rendered as text, and the look only
 * ever picks class names from fixed maps; stored rich text goes through `rich`.
 */
export function MinutesDocument({
  workspace,
  layout,
  projectName,
  today,
  rich,
  renderSection = (_key, printed) => printed,
}: MinutesDocumentProps) {
  const { meeting } = workspace;
  const shown: Shown = (field) => isFieldShown(layout, field);
  const look = minutesLook(layout);
  const tokens = tokenValues(workspace, projectName);
  const title = tokens.meetingTitle;
  const heading = fillTokens(layout.header.title, tokens) || title;
  const footer = fillTokens(layout.footer.text, tokens);
  const chair = workspace.participants.find((p) => p.IsChair)?.Label ?? null;
  const context: SectionContext = { workspace, today, rich, shown, title, look };
  const sections = layout.sections
    .filter((section) => section.visible)
    .map((section) => ({
      key: section.key,
      node: renderSection(section.key, SECTIONS[section.key](section, context)),
    }))
    .filter(({ node }) => node !== null && node !== undefined && node !== false);

  return (
    <div
      className={`flex flex-col gap-6 ${look.root}`}
      data-testid="printed-minutes"
      data-minutes-document=""
      data-paper=""
      data-page-size={layout.page.size}
      data-orientation={layout.page.orientation}
    >
      <div className="flex flex-col gap-6" data-minutes-body="">
        <div className={look.headerRow} data-testid="print-header">
          <div className={look.headerText}>
            <p className="text-ink-muted">{M.minutesOf}</p>
            <h1 className={`${look.title} font-semibold wrap-anywhere`}>{heading}</h1>
          </div>
          {layout.header.showLogo ? (
            // eslint-disable-next-line @next/next/no-img-element -- a fixed brand file that must print without the image optimiser
            <img
              src={LOGO_SRC}
              alt={messages.app.name}
              data-testid="print-logo"
              className="h-10 w-auto shrink-0 object-contain"
            />
          ) : null}
        </div>

        {layout.header.showMeta ? (
          <Details
            items={[
              [M.startDate, shown("startDate") ? formatDate(meeting.StartDate) : null],
              [M.time, shown("time") ? meetingTimes(meeting.StartTime, meeting.EndTime) : null],
              [M.location, shown("location") ? meeting.Location : null],
              [M.chairedBy, shown("chairedBy") ? chair : null],
              [M.nextMeeting, shown("nextMeeting") ? formatDate(meeting.NextMeeting) : null],
            ]}
          />
        ) : null}

        {sections.map(({ key, node }, index) => (
          <div
            key={key}
            data-minutes-section={key}
            className={index === 0 ? look.section : look.sectionAfterFirst}
          >
            {node}
          </div>
        ))}
      </div>

      {footer ? (
        <div
          data-minutes-footer=""
          data-testid="print-footer"
          className={`border-t border-line pt-2 ${look.small} text-ink-muted wrap-anywhere`}
        >
          {footer}
        </div>
      ) : null}
    </div>
  );
}
