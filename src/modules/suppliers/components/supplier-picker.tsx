"use client";

import { AddingCombobox, type AddDialogProps } from "@/components/ui/form/adding-combobox";
import type { ComboboxOption } from "@/components/ui/form/combobox";
import { Field } from "@/components/ui/form/field";
import { Input } from "@/components/ui/form/inputs";
import { QuickAddDialog } from "@/components/ui/form/quick-add-dialog";
import { suppliers as suppliersMessages } from "@/lib/messages/projects";
import { createSupplierAction } from "../actions";

const S = suppliersMessages;

/**
 * Pick one of the project's suppliers. With `canAdd` the list starts with "Add a supplier", which
 * opens a short form on the typed name and picks the supplier once saved.
 */
export function SupplierPicker({
  projectId,
  options,
  value,
  emptyLabel,
  canAdd,
  onChange,
}: {
  projectId: number;
  options: readonly ComboboxOption[];
  /** The picked supplier's id, or "" for none. */
  value: string;
  /** What no choice means here; shown while the box is empty. */
  emptyLabel: string;
  /** The viewer may create suppliers (suppliers:create); the action checks it again. */
  canAdd: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <AddingCombobox
      name="supplierId"
      options={[...options]}
      defaultValue={value}
      placeholder={emptyLabel}
      onSelect={(option) => onChange(option?.value ?? "")}
      add={
        canAdd
          ? {
              label: S.addNew,
              dialog: (props) => <NewSupplierDialog projectId={projectId} {...props} />,
            }
          : undefined
      }
    />
  );
}

function NewSupplierDialog({
  projectId,
  name,
  onCreated,
  onClose,
}: AddDialogProps & { projectId: number }) {
  return (
    <QuickAddDialog
      title={S.newSupplier}
      testId="supplier"
      save={(text) =>
        createSupplierAction({
          projectId: String(projectId),
          supplierName: text("supplierName"),
          contactPerson: text("contactPerson"),
          emailAddress: text("emailAddress"),
        })
      }
      savedText={(supplier) => S.added(supplier.SupplierName)}
      onSaved={(supplier) =>
        onCreated({ value: String(supplier.SupplierId), label: supplier.SupplierName })
      }
      onClose={onClose}
    >
      {(errors) => (
        <>
          <Field label={S.supplierName} name="supplierName" errors={errors.supplierName}>
            <Input name="supplierName" required maxLength={255} defaultValue={name} />
          </Field>
          <Field label={S.contactPerson} name="contactPerson" errors={errors.contactPerson}>
            <Input name="contactPerson" maxLength={255} />
          </Field>
          <Field label={S.emailAddress} name="emailAddress" errors={errors.emailAddress}>
            <Input name="emailAddress" type="email" maxLength={255} />
          </Field>
        </>
      )}
    </QuickAddDialog>
  );
}
