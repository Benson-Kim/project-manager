"use client";

import { Button } from "@/components/ui/button";
import { ConflictRecoveryButton } from "@/components/ui/conflict-dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Sheet } from "@/components/ui/dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { DatePicker, Input } from "@/components/ui/form/inputs";
import { ListSelect } from "@/components/ui/form/list-select";
import { SectionHeading } from "@/components/ui/form/section-heading";
import { StoredDates } from "@/components/ui/form/stored-dates";
import { useSheetFormActions } from "@/components/ui/form/use-sheet-form-actions";
import { useZodForm } from "@/components/ui/form/use-zod-form";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { actions, confirmDelete as confirmDeleteMessages, feedback } from "@/lib/messages/common";
import { suppliers } from "@/lib/messages/projects";
import { toDateInput } from "@/lib/format";
import { PersonPicker } from "@/modules/people/components/person-picker";
import { createSupplierAction, deleteSupplierAction, updateSupplierAction } from "../actions";
import type { SupplierRow } from "../schemas/supplier";
import { supplierFormSchema, updateSupplierFormSchema } from "../schemas/supplier-form";

/**
 * Supplier detail/edit sheet: edit is the default
 * content, URL-synced via ?id= (numeric id or "new"); closing clears the
 * param and returns focus to the opener row. Project scope comes from the
 * route — projectId travels as a hidden field.
 */
export function SupplierSheet({
  supplier,
  isNew,
  projectId,
  canEdit,
  canDelete,
  attachments,
}: {
  supplier: SupplierRow | null;
  isNew: boolean;
  projectId: number;
  canEdit: boolean;
  canDelete: boolean;
  /** The saved record's files, loaded by the page. */
  attachments?: React.ReactNode;
}) {
  const { update } = useListUrlState();
  const schema = supplier ? updateSupplierFormSchema : supplierFormSchema;
  const form = useZodForm(schema);

  const close = () => update({ id: null });

  const recordKey = supplier ? supplier.SupplierId : isNew ? "new" : "closed";
  const serverKey = supplier
    ? `${supplier.SupplierId}:${supplier.RowVer}`
    : isNew
      ? "new"
      : "closed";

  const {
    pending,
    summary,
    conflict,
    recovery,
    confirmDelete,
    setConfirmDelete,
    onSubmit,
    onDelete,
    markDirty,
    showUnsaved,
    setShowUnsaved,
    requestClose,
    discardAndNavigate,
    formKey,
    shownRowVer,
  } = useSheetFormActions({
    isEdit: supplier !== null,
    onSuccess: close,
    form,
    recordKey,
    serverKey,
    rowVer: supplier?.RowVer ?? 0,
    createAction: createSupplierAction,
    copy: {
      name: supplier?.SupplierName ?? suppliers.newSupplier,
      identity: ["supplierId", "rowVer"],
    },
    updateAction: updateSupplierAction,
    deleteAction: ({ supplierId, rowVer }: { supplierId: number; rowVer: number }) =>
      deleteSupplierAction({ supplierId, rowVer }),
  });

  const open = isNew || supplier !== null;

  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!next) requestClose();
        }}
        title={supplier ? supplier.SupplierName : suppliers.newSupplier}
      >
        <form
          key={formKey}
          noValidate
          onChange={canEdit ? markDirty : undefined}
          onBlur={canEdit ? form.onBlur : undefined}
          onSubmit={onSubmit}
          data-testid="supplier-form"
          className="flex flex-col gap-5"
        >
          <ErrorSummary message={summary} />
          <ConflictRecoveryButton conflict={conflict} recovery={recovery} />
          <input type="hidden" name="projectId" value={supplier?.ProjectId ?? projectId} />
          {supplier ? (
            <>
              <input type="hidden" name="supplierId" value={supplier.SupplierId} />
              <input type="hidden" name="rowVer" value={shownRowVer} />
              <StoredDates
                dates={{
                  contractStartDate: supplier.ContractStartDate,
                  contractEndDate: supplier.ContractEndDate,
                }}
              />
            </>
          ) : null}

          <fieldset disabled={!canEdit} className="flex flex-col gap-5">
            <section aria-labelledby="supplier-details-heading" className="flex flex-col gap-4">
              <SectionHeading id="supplier-details-heading">
                {suppliers.detailsSection}
              </SectionHeading>
              <Field
                label={suppliers.supplierName}
                name="supplierName"
                errors={form.errors.supplierName}
              >
                <Input name="supplierName" defaultValue={supplier?.SupplierName ?? ""} />
              </Field>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field
                  label={suppliers.contactPerson}
                  name="contactPerson"
                  errors={form.errors.contactPerson}
                >
                  <PersonPicker
                    personIdName="contactPersonId"
                    textName="contactPerson"
                    defaultPersonId={supplier?.ContactPersonId}
                    defaultPersonName={supplier?.ContactPerson}
                    defaultText={supplier?.ContactPerson}
                    keepName
                  />
                </Field>
                <Field
                  label={suppliers.emailAddress}
                  name="emailAddress"
                  errors={form.errors.emailAddress}
                >
                  <Input
                    name="emailAddress"
                    inputMode="email"
                    spellCheck={false}
                    defaultValue={supplier?.EmailAddress ?? ""}
                  />
                </Field>
              </div>
            </section>

            <section aria-labelledby="supplier-contract-heading" className="flex flex-col gap-4">
              <SectionHeading id="supplier-contract-heading">
                {suppliers.contractSection}
              </SectionHeading>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field
                  label={suppliers.contractStartDate}
                  name="contractStartDate"
                  errors={form.errors.contractStartDate}
                >
                  <DatePicker
                    name="contractStartDate"
                    defaultValue={toDateInput(supplier?.ContractStartDate)}
                  />
                </Field>
                <Field
                  label={suppliers.contractEndDate}
                  name="contractEndDate"
                  errors={form.errors.contractEndDate}
                >
                  <DatePicker
                    name="contractEndDate"
                    defaultValue={toDateInput(supplier?.ContractEndDate)}
                  />
                </Field>
              </div>
              <Field label={suppliers.rating} name="rating" errors={form.errors.rating}>
                <ListSelect
                  list="supplier.rating"
                  current={supplier?.Rating}
                  name="rating"
                  defaultValue={supplier?.Rating ?? ""}
                >
                  <option value="">{suppliers.none}</option>
                </ListSelect>
              </Field>
            </section>

            <section aria-labelledby="supplier-address-heading" className="flex flex-col gap-4">
              <SectionHeading id="supplier-address-heading">
                {suppliers.addressSection}
              </SectionHeading>
              <Field label={suppliers.address} name="address" errors={form.errors.address}>
                <Input name="address" defaultValue={supplier?.Address ?? ""} />
              </Field>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label={suppliers.city} name="city" errors={form.errors.city}>
                  <Input name="city" defaultValue={supplier?.City ?? ""} />
                </Field>
                <Field
                  label={suppliers.provinceOrState}
                  name="provinceOrState"
                  errors={form.errors.provinceOrState}
                >
                  <Input name="provinceOrState" defaultValue={supplier?.ProvinceOrState ?? ""} />
                </Field>
                <Field label={suppliers.country} name="country" errors={form.errors.country}>
                  <Input name="country" defaultValue={supplier?.Country ?? ""} />
                </Field>
                <Field
                  label={suppliers.postalCode}
                  name="postalCode"
                  errors={form.errors.postalCode}
                >
                  <Input
                    name="postalCode"
                    spellCheck={false}
                    defaultValue={supplier?.PostalCode ?? ""}
                  />
                </Field>
              </div>
            </section>
            {supplier ? attachments : null}
          </fieldset>

          <div className="flex flex-wrap items-center gap-2 py-2">
            {canEdit ? (
              <Button type="submit" pending={pending} data-testid="supplier-save">
                {actions.save}
              </Button>
            ) : null}
            <Button type="button" variant="secondary" onClick={requestClose}>
              {actions.cancel}
            </Button>
            {supplier && canDelete ? (
              <Button
                type="button"
                variant="danger"
                data-testid="supplier-delete"
                onClick={() => setConfirmDelete(true)}
              >
                {actions.delete}
              </Button>
            ) : null}
          </div>
        </form>

        {supplier ? (
          <ConfirmDialog
            open={confirmDelete}
            onOpenChange={setConfirmDelete}
            title={confirmDeleteMessages.title(suppliers.entity, supplier.SupplierName)}
            body={confirmDeleteMessages.body}
            confirmLabel={actions.delete}
            onConfirm={() =>
              supplier && onDelete({ supplierId: supplier.SupplierId, rowVer: shownRowVer })
            }
            pending={pending}
          />
        ) : null}
      </Sheet>
      <ConfirmDialog
        open={showUnsaved}
        onOpenChange={setShowUnsaved}
        title={feedback.unsavedChangesTitle}
        body={feedback.unsavedChangesBody}
        confirmLabel={feedback.discard}
        onConfirm={discardAndNavigate}
        pending={false}
      />
    </>
  );
}
