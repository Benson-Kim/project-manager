"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/form/field";
import { Input, Select } from "@/components/ui/form/inputs";
import { SaveButton } from "@/components/ui/save-button";
import { PersonPicker } from "@/modules/people/components/person-picker";
import { formatDate } from "@/lib/format";
import { BinIcon, EditIcon } from "@/components/ui/action-icons";
import { governance } from "@/lib/messages/governance";
import { APPROVAL_STATUSES, type ApprovalStatus, type ReportRevision } from "../schemas/report";

const R = governance.reports;

const STATUS_TONES: Record<ApprovalStatus, "green" | "red" | "gray"> = {
  Approved: "green",
  Rejected: "red",
  Pending: "gray",
};

export interface ApprovalRow {
  clientKey: string;
  approverUserId: string;
  personId: string;
  name: string;
  title: string;
  signatureText: string;
  approvalStatus: ApprovalStatus;
  dateOfIssue: string;
}

export interface RecipientRow {
  clientKey: string;
  stakeholderId: string;
  personId: string;
  name: string;
  title: string;
  dateOfIssue: string;
}

/** Whether a row has been given a name, which is what makes it a row worth saving. */
export const namedRow = (row: { name: string }) => row.name.trim() !== "";

export interface ReportCoverPanelsProps {
  canEdit: boolean;
  pending: boolean;
  busyKind: string | null;
  approvals: ApprovalRow[];
  approvalsDirty: boolean;
  editingApprovalKey: string | null;
  canAddApprover: boolean;
  onAddApprover: () => void;
  startEditApproval: (clientKey: string) => void;
  editApproval: (clientKey: string, patch: Partial<ApprovalRow>) => void;
  removeApproval: (clientKey: string) => void;
  closeApproval: () => void;
  saveApprovals: () => void;
  recipients: RecipientRow[];
  recipientsDirty: boolean;
  editingRecipientKey: string | null;
  canAddRecipient: boolean;
  onAddRecipient: () => void;
  startEditRecipient: (clientKey: string) => void;
  editRecipient: (clientKey: string, patch: Partial<RecipientRow>) => void;
  removeRecipient: (clientKey: string) => void;
  closeRecipient: () => void;
  saveDistribution: () => void;
  revisions: ReportRevision[];
}

/** Cover-block panels of a governance report: approvals, distribution list, and revision history. */
export function ReportCoverPanels({
  canEdit,
  pending,
  busyKind,
  approvals,
  approvalsDirty,
  editingApprovalKey,
  canAddApprover,
  onAddApprover,
  startEditApproval,
  editApproval,
  removeApproval,
  closeApproval,
  saveApprovals,
  recipients,
  recipientsDirty,
  editingRecipientKey,
  canAddRecipient,
  onAddRecipient,
  startEditRecipient,
  editRecipient,
  removeRecipient,
  closeRecipient,
  saveDistribution,
  revisions,
}: ReportCoverPanelsProps) {
  return (
    <>
      <Card
        id="report-approvals"
        title={R.approvals}
        testId="report-approvals"
        flush
        action={
          canEdit ? (
            <>
              <Button
                type="button"
                variant="secondary"
                disabled={!canAddApprover}
                onClick={onAddApprover}
              >
                {R.addApprover}
              </Button>
              <SaveButton
                dirty={approvalsDirty}
                pending={pending && busyKind === "approvals"}
                disabled={pending && busyKind !== "approvals"}
                onClick={saveApprovals}
                data-testid="save-approvals"
              >
                {R.saveApprovals}
              </SaveButton>
            </>
          ) : null
        }
      >
        {approvals.length === 0 ? (
          <p className="px-4 py-3 text-xs text-ink-muted">{R.noApprovals}</p>
        ) : (
          <ul className="divide-y divide-line">
            {approvals.map((row) =>
              editingApprovalKey === row.clientKey ? (
                <li key={row.clientKey} className="flex flex-col gap-3 bg-surface-sunken px-4 py-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label={R.approverName} name={`approval-name-${row.clientKey}`}>
                      <PersonPicker
                        personIdName={`approval-person-${row.clientKey}`}
                        textName={`approval-name-${row.clientKey}`}
                        defaultPersonId={Number(row.personId) || null}
                        defaultPersonName={row.name}
                        defaultText={row.name}
                        keepName
                        onValue={(name, personId) =>
                          editApproval(row.clientKey, { name, personId })
                        }
                      />
                    </Field>
                    <Field label={R.approverTitle} name={`approval-title-${row.clientKey}`}>
                      <Input
                        value={row.title}
                        maxLength={255}
                        onChange={(e) => editApproval(row.clientKey, { title: e.target.value })}
                      />
                    </Field>
                    <Field label={R.approvalStatus} name={`approval-status-${row.clientKey}`}>
                      <Select
                        value={row.approvalStatus}
                        onChange={(e) =>
                          editApproval(row.clientKey, {
                            approvalStatus: e.target.value as ApprovalStatus,
                          })
                        }
                      >
                        {APPROVAL_STATUSES.map((status) => (
                          <option key={status} value={status}>
                            {R.statuses[status]}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label={R.dateOfIssue} name={`approval-date-${row.clientKey}`}>
                      <Input
                        type="date"
                        value={row.dateOfIssue}
                        onChange={(e) =>
                          editApproval(row.clientKey, { dateOfIssue: e.target.value })
                        }
                      />
                    </Field>
                  </div>
                  <RowEditEnd
                    name={row.name}
                    onRemove={() => removeApproval(row.clientKey)}
                    onDone={closeApproval}
                  />
                </li>
              ) : (
                <PersonRow
                  key={row.clientKey}
                  name={row.name}
                  title={row.title}
                  date={row.dateOfIssue}
                  status={
                    <Badge
                      value={R.statuses[row.approvalStatus]}
                      tone={STATUS_TONES[row.approvalStatus]}
                    />
                  }
                  canEdit={canEdit}
                  onEdit={() => startEditApproval(row.clientKey)}
                  onRemove={() => removeApproval(row.clientKey)}
                />
              ),
            )}
          </ul>
        )}
      </Card>

      <Card
        id="report-distribution"
        title={R.distribution}
        testId="report-distribution"
        flush
        action={
          canEdit ? (
            <>
              <Button
                type="button"
                variant="secondary"
                disabled={!canAddRecipient}
                onClick={onAddRecipient}
              >
                {R.addRecipient}
              </Button>
              <SaveButton
                dirty={recipientsDirty}
                pending={pending && busyKind === "distribution"}
                disabled={pending && busyKind !== "distribution"}
                onClick={saveDistribution}
                data-testid="save-distribution"
              >
                {R.saveDistribution}
              </SaveButton>
            </>
          ) : null
        }
      >
        {recipients.length === 0 ? (
          <p className="px-4 py-3 text-xs text-ink-muted">{R.noDistribution}</p>
        ) : (
          <ul className="divide-y divide-line">
            {recipients.map((row) =>
              editingRecipientKey === row.clientKey ? (
                <li key={row.clientKey} className="flex flex-col gap-3 bg-surface-sunken px-4 py-3">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field label={R.approverName} name={`recipient-name-${row.clientKey}`}>
                      <PersonPicker
                        personIdName={`recipient-person-${row.clientKey}`}
                        textName={`recipient-name-${row.clientKey}`}
                        defaultPersonId={Number(row.personId) || null}
                        defaultPersonName={row.name}
                        defaultText={row.name}
                        keepName
                        onValue={(name, personId) =>
                          editRecipient(row.clientKey, { name, personId })
                        }
                      />
                    </Field>
                    <Field label={R.approverTitle} name={`recipient-title-${row.clientKey}`}>
                      <Input
                        value={row.title}
                        maxLength={255}
                        onChange={(e) => editRecipient(row.clientKey, { title: e.target.value })}
                      />
                    </Field>
                    <Field label={R.dateOfIssue} name={`recipient-date-${row.clientKey}`}>
                      <Input
                        type="date"
                        value={row.dateOfIssue}
                        onChange={(e) =>
                          editRecipient(row.clientKey, { dateOfIssue: e.target.value })
                        }
                      />
                    </Field>
                  </div>
                  <RowEditEnd
                    name={row.name}
                    onRemove={() => removeRecipient(row.clientKey)}
                    onDone={closeRecipient}
                  />
                </li>
              ) : (
                <PersonRow
                  key={row.clientKey}
                  name={row.name}
                  title={row.title}
                  date={row.dateOfIssue}
                  canEdit={canEdit}
                  onEdit={() => startEditRecipient(row.clientKey)}
                  onRemove={() => removeRecipient(row.clientKey)}
                />
              ),
            )}
          </ul>
        )}
      </Card>

      <Card id="report-revisions" title={R.revisions} flush>
        <ul className="divide-y divide-line">
          {revisions.map((revision) => (
            <li
              key={revision.revisionId}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2"
            >
              <span className="rounded-full bg-surface-sunken px-1.5 text-xs font-medium tabular-nums text-ink">
                {revision.versionLabel}
              </span>
              <span className="min-w-0 flex-1 text-sm text-ink">
                {revision.summaryOfChanges ?? R.notSet}
              </span>
              <span className="text-xs text-ink-muted tabular-nums">
                {revision.revisionDate ? formatDate(revision.revisionDate) : R.notSet}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}

function PersonRow({
  name,
  title,
  date,
  status,
  canEdit,
  onEdit,
  onRemove,
}: {
  name: string;
  title: string;
  date: string;
  status?: React.ReactNode;
  canEdit: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const who = (
    <>
      <span className="truncate text-sm text-ink group-hover/who:text-accent">{name}</span>
      {title ? <span className="truncate text-xs text-ink-muted">{title}</span> : null}
    </>
  );
  return (
    <li className="flex items-center gap-3 px-4 py-2">
      {canEdit ? (
        <button
          type="button"
          onClick={onEdit}
          className="group/who flex min-w-0 flex-1 items-baseline gap-2 rounded-md text-left focus-visible:outline-2 focus-visible:outline-focus"
        >
          {who}
        </button>
      ) : (
        <span className="flex min-w-0 flex-1 items-baseline gap-2">{who}</span>
      )}
      <span className="w-20 shrink-0 text-right text-xs text-ink-muted tabular-nums">
        {date ? formatDate(date) : ""}
      </span>
      {status ? <span className="flex w-20 shrink-0 justify-end">{status}</span> : null}
      {canEdit ? (
        <div className="flex shrink-0 gap-0.5 text-ink-muted">
          <Button
            type="button"
            size="mini"
            variant="ghost"
            aria-label={R.editRow(name)}
            onClick={onEdit}
          >
            <EditIcon />
          </Button>
          <Button
            type="button"
            size="mini"
            variant="ghost"
            aria-label={R.removeRowOf(name)}
            className="hover:text-danger"
            onClick={onRemove}
          >
            <BinIcon />
          </Button>
        </div>
      ) : null}
    </li>
  );
}

function RowEditEnd({
  name,
  onRemove,
  onDone,
}: {
  name: string;
  onRemove: () => void;
  onDone: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <Button
        type="button"
        size="mini"
        variant="ghost"
        className="text-ink-muted hover:text-danger"
        aria-label={name ? R.removeRowOf(name) : undefined}
        onClick={onRemove}
      >
        <BinIcon />
        {R.removeRow}
      </Button>
      <Button type="button" size="mini" variant="secondary" onClick={onDone}>
        {R.done}
      </Button>
    </div>
  );
}
