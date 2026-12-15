"use client";

import { useMemo, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import { Combobox, type ComboboxOption } from "@/components/ui/form/combobox";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Input } from "@/components/ui/form/inputs";
import { OwnEvents } from "@/components/ui/form/own-events";
import { useToast } from "@/components/ui/toast";
import { notifySaved } from "@/lib/cross-window";
import { messages } from "@/lib/messages";
import { createSupplierAction } from "../actions";

const S = messages.suppliers;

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
  const [added, setAdded] = useState<readonly ComboboxOption[]>([]);
  const [typed, setTyped] = useState<string | null>(null);
  // The box keeps its own choice; a new key starts it again on a newly added supplier.
  const [generation, setGeneration] = useState(0);
  const choices = useMemo(() => {
    const known = new Set(options.map((o) => o.value));
    return [...options, ...added.filter((o) => !known.has(o.value))];
  }, [options, added]);

  return (
    <>
      <Combobox
        key={generation}
        name="supplierId"
        options={choices}
        defaultValue={value}
        placeholder={emptyLabel}
        onSelect={(option) => onChange(option?.value ?? "")}
        addNew={canAdd ? { label: S.addNew, onChoose: setTyped } : undefined}
      />
      {typed === null ? null : (
        <OwnEvents>
          <NewSupplierDialog
            projectId={projectId}
            name={typed}
            onClose={() => setTyped(null)}
            onCreated={(option) => {
              setAdded((all) => [...all, option]);
              setGeneration((g) => g + 1);
              onChange(option.value);
              setTyped(null);
            }}
          />
        </OwnEvents>
      )}
    </>
  );
}

function NewSupplierDialog({
  projectId,
  name,
  onCreated,
  onClose,
}: {
  projectId: number;
  name: string;
  onCreated: (option: ComboboxOption) => void;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const [pending, start] = useTransition();
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [error, setError] = useState<string | null>(null);

  const submit = (form: HTMLFormElement) => {
    const data = new FormData(form);
    const text = (field: string) => String(data.get(field) ?? "");
    start(async () => {
      const result = await createSupplierAction({
        projectId: String(projectId),
        supplierName: text("supplierName"),
        contactPerson: text("contactPerson"),
        emailAddress: text("emailAddress"),
      });
      if (!result.ok) {
        setErrors(result.error.fieldErrors ?? {});
        setError(result.error.message);
        return;
      }
      toast({ variant: "success", title: S.added(result.data.SupplierName) });
      notifySaved();
      onCreated({ value: String(result.data.SupplierId), label: result.data.SupplierName });
    });
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
      title={S.newSupplier}
    >
      <form
        noValidate
        className="flex flex-col gap-4"
        data-testid="supplier-quick-form"
        onSubmit={(event) => {
          event.preventDefault();
          submit(event.currentTarget);
        }}
      >
        <ErrorSummary message={error} />
        <Field label={S.supplierName} name="supplierName" errors={errors.supplierName}>
          <Input name="supplierName" required maxLength={255} defaultValue={name} />
        </Field>
        <Field label={S.contactPerson} name="contactPerson" errors={errors.contactPerson}>
          <Input name="contactPerson" maxLength={255} />
        </Field>
        <Field label={S.emailAddress} name="emailAddress" errors={errors.emailAddress}>
          <Input name="emailAddress" type="email" maxLength={255} />
        </Field>
        <DialogActions onCancel={pending ? undefined : onClose}>
          <Button type="submit" pending={pending} data-testid="supplier-quick-save">
            {messages.actions.save}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
