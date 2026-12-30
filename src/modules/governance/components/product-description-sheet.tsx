"use client";

import {
  DeliverableCombobox,
  type AddedDeliverable,
} from "@/components/ui/form/deliverable-combobox";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useSingleSave } from "@/components/ui/form/use-single-save";
import { useAnnouncer } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Sheet } from "@/components/ui/dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Input, Select, Textarea } from "@/components/ui/form/inputs";
import { useUnsavedChangesGuard } from "@/components/ui/form/use-unsaved-changes-guard";
import { useZodForm } from "@/components/ui/form/use-zod-form";
import { useToast } from "@/components/ui/toast";
import { notifySaved } from "@/lib/cross-window";
import { formatDate } from "@/lib/format";
import {
  actions as actionsMessages,
  errors as errorsMessages,
  feedback as feedbackMessages,
} from "@/lib/messages/common";
import { governance as governanceMessages } from "@/lib/messages/governance";
import { PersonPicker } from "@/modules/people/components/person-picker";
import {
  createProductDescriptionAction,
  deleteProductDescriptionAction,
  updateProductDescriptionAction,
} from "../actions";
import {
  productChoices,
  withAddedProducts,
  workPackagesWithChoices,
  type ProductCatalog,
  type ProductChoice,
} from "../domain/product-register";
import {
  ACCEPTANCE_CRITERIA_MAX,
  PRODUCT_QUALITY_METHOD_MAX,
  PRODUCT_STATUSES,
  PRODUCT_TYPES,
  createProductDescriptionInput,
  updateProductDescriptionInput,
  type ProductDescription,
} from "../schemas/product-description";
import type { PickerOption } from "./picker-option";

const L = governanceMessages.products;

/**
 * The "New product description" sheet, and the same sheet for an existing one. The product is
 * picked from the plan: a work package first, then one of its products that has no description
 * yet. Picking a product fills the target date from the plan until the date is typed over.
 */
export function ProductDescriptionSheet({
  projectId,
  item,
  open,
  catalog: planned,
  described,
  stages,
  canEdit,
  canDelete,
  onClose,
}: {
  projectId: number;
  /** The description being edited; null for a new one. */
  item: ProductDescription | null;
  open: boolean;
  catalog: ProductCatalog;
  /** Products that already have a description, so a new one cannot be added twice. */
  described: ReadonlySet<number>;
  stages: PickerOption[];
  canEdit: boolean;
  canDelete: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const form = useZodForm(item ? updateProductDescriptionInput : createProductDescriptionInput);
  const [summary, setSummary] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, startTransition] = useSingleSave(() => {
    setConfirmDelete(false);
    setSummary(errorsMessages.notReached);
  });
  const [showUnsaved, setShowUnsaved] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const { markClean } = useUnsavedChangesGuard(isDirty);

  // Products added from this sheet, until the page's own plan holds them.
  const [added, setAdded] = useState<readonly ProductChoice[]>([]);
  const catalog = useMemo(() => withAddedProducts(planned, added), [planned, added]);
  const keep = item?.keyDeliverableId ?? null;
  const packages = useMemo(
    () => workPackagesWithChoices(catalog, described, keep),
    [catalog, described, keep],
  );
  const startingPackage =
    catalog.products.find((product) => product.id === keep)?.workPackageId ??
    packages[0]?.id ??
    null;
  const [workPackageId, setWorkPackageId] = useState<number | null>(startingPackage);
  const products = useMemo(
    () => productChoices(catalog, workPackageId, described, keep),
    [catalog, workPackageId, described, keep],
  );
  const [productId, setProductId] = useState<string>(
    keep !== null ? String(keep) : products[0] ? String(products[0].id) : "",
  );
  const plannedOf = (id: string) =>
    catalog.products.find((product) => String(product.id) === id)?.plannedDate ?? "";
  // The saved or typed date; until there is one, the plan's own date for the picked product.
  const [ownDate, setOwnDate] = useState(item ? formatDate(item.targetDate) : null);
  const targetDate = ownDate ?? plannedOf(productId);

  const addProduct = ({ id, label, end }: AddedDeliverable) =>
    setAdded((all) => [
      ...all,
      { id, label, workPackageId: workPackageId ?? id, plannedDate: end || null },
    ]);

  const pickWorkPackage = (value: string) => {
    const next = value === "" ? null : Number(value);
    setWorkPackageId(next);
    const first = productChoices(catalog, next, described, keep)[0];
    setProductId(first ? String(first.id) : "");
  };

  const close = () => {
    markClean();
    setIsDirty(false);
    setShowUnsaved(false);
    onClose();
  };

  const requestClose = () => {
    if (isDirty) setShowUnsaved(true);
    else close();
  };

  const done = (message: string) => {
    toast({ variant: "success", title: message });
    announce(message);
    close();
    router.refresh();
    notifySaved();
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formEl = event.currentTarget;
    if (!form.validate(formEl)) {
      setSummary(errorsMessages.summaryTitle);
      return;
    }
    setSummary(null);
    const data = new FormData(formEl);
    startTransition(async () => {
      const result = item
        ? await updateProductDescriptionAction(data)
        : await createProductDescriptionAction(data);
      if (result.ok) done(item ? feedbackMessages.saved : feedbackMessages.created);
      else {
        form.applyResult(result);
        setSummary(result.error.message);
        announce(result.error.message);
      }
    });
  };

  const onDelete = () => {
    if (!item) return;
    startTransition(async () => {
      const result = await deleteProductDescriptionAction({
        productDescriptionId: item.productDescriptionId,
        rowVer: item.rowVer,
      });
      setConfirmDelete(false);
      if (result.ok) done(feedbackMessages.deleted);
      else setSummary(result.error.message);
    });
  };

  const nothingToDescribe = !item && catalog.products.every((p) => described.has(p.id));

  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!next) requestClose();
        }}
        title={item ? L.editItem : L.newItem}
        wide
      >
        <form
          noValidate
          onBlur={canEdit ? form.onBlur : undefined}
          onSubmit={onSubmit}
          data-testid="product-description-form"
          className="flex flex-col gap-5"
        >
          <p className="text-sm text-ink-muted" data-testid="product-sheet-intro">
            {item ? item.productName : L.newItemIntro}
          </p>
          <ErrorSummary message={summary} />
          {item ? (
            <>
              <input type="hidden" name="productDescriptionId" value={item.productDescriptionId} />
              <input type="hidden" name="rowVer" value={item.rowVer} />
            </>
          ) : (
            <input type="hidden" name="projectId" value={projectId} />
          )}

          {nothingToDescribe ? (
            <p className="text-sm text-ink-muted" data-testid="product-nothing-to-describe">
              {catalog.products.length === 0 ? L.noProducts : L.allDescribed}
            </p>
          ) : null}

          <fieldset
            disabled={!canEdit}
            className="grid gap-4 sm:grid-cols-2"
            onChange={() => setIsDirty(true)}
          >
            <Field label={L.workPackage} name="workPackage">
              <Select
                data-testid="product-work-package"
                value={workPackageId === null ? "" : String(workPackageId)}
                onChange={(e) => pickWorkPackage(e.target.value)}
              >
                {packages.map((wp) => (
                  <option key={wp.id} value={wp.id}>
                    {wp.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={L.product} name="keyDeliverableId" errors={form.errors.keyDeliverableId}>
              <DeliverableCombobox
                key={workPackageId}
                projectId={projectId}
                parentId={workPackageId}
                name="keyDeliverableId"
                defaultValue={productId}
                options={products.map((p) => ({ value: String(p.id), label: p.label }))}
                onAdded={addProduct}
                onSelect={(option) => setProductId(option?.value ?? "")}
              />
            </Field>
            <Field label={L.productType} name="productType" errors={form.errors.productType}>
              <Select
                name="productType"
                data-testid="product-type"
                defaultValue={item?.productType ?? "Specialist"}
              >
                {PRODUCT_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {L.types[type]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={L.stage} name="stageId" errors={form.errors.stageId}>
              <Select
                name="stageId"
                data-testid="product-stage"
                defaultValue={item?.stageId == null ? "" : String(item.stageId)}
              >
                <option value="">{L.noStage}</option>
                {stages.map((stage) => (
                  <option key={stage.id} value={stage.id}>
                    {stage.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={L.owner} name="ownerName" errors={form.errors.ownerName}>
              <PersonPicker
                personIdName="ownerPersonId"
                textName="ownerName"
                defaultPersonId={item?.ownerPersonId}
                defaultPersonName={item?.ownerPersonName}
                defaultText={item?.ownerName}
                onSelect={canEdit ? () => setIsDirty(true) : undefined}
              />
            </Field>
            <Field label={L.qualityMethod} name="qualityMethod" errors={form.errors.qualityMethod}>
              <Input
                name="qualityMethod"
                data-testid="product-quality-method"
                maxLength={PRODUCT_QUALITY_METHOD_MAX}
                placeholder={L.qualityMethodPlaceholder}
                defaultValue={item?.qualityMethod ?? ""}
              />
            </Field>
            <Field label={L.approver} name="approverName" errors={form.errors.approverName}>
              <PersonPicker
                personIdName="approverPersonId"
                textName="approverName"
                defaultPersonId={item?.approverPersonId}
                defaultPersonName={item?.approverPersonName}
                defaultText={item?.approverName}
                onSelect={canEdit ? () => setIsDirty(true) : undefined}
              />
            </Field>
            <Field label={L.targetDate} name="targetDate" errors={form.errors.targetDate}>
              <Input
                type="date"
                name="targetDate"
                data-testid="product-target-date"
                value={targetDate}
                onChange={(e) => {
                  setOwnDate(e.target.value);
                }}
              />
            </Field>
            <Field
              label={item ? L.status : L.initialStatus}
              name="status"
              errors={form.errors.status}
            >
              <Select
                name="status"
                data-testid="product-status"
                defaultValue={item?.status ?? "Planned"}
              >
                {PRODUCT_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {L.statuses[status]}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="sm:col-span-2">
              <Field
                label={L.criteria}
                name="acceptanceCriteria"
                errors={form.errors.acceptanceCriteria}
              >
                <Textarea
                  name="acceptanceCriteria"
                  data-testid="product-criteria"
                  rows={4}
                  maxLength={ACCEPTANCE_CRITERIA_MAX}
                  placeholder={L.criteriaPlaceholder}
                  defaultValue={item?.acceptanceCriteria ?? ""}
                />
              </Field>
            </div>
          </fieldset>

          <div className="flex flex-wrap items-center gap-2">
            {canEdit ? (
              <Button
                type="submit"
                pending={pending}
                disabled={nothingToDescribe}
                data-testid="product-save"
              >
                {item ? actionsMessages.save : L.create}
              </Button>
            ) : null}
            <Button type="button" variant="secondary" onClick={requestClose}>
              {actionsMessages.cancel}
            </Button>
            {item && canDelete ? (
              <Button
                type="button"
                variant="danger"
                data-testid="product-delete"
                onClick={() => setConfirmDelete(true)}
              >
                {actionsMessages.delete}
              </Button>
            ) : null}
          </div>
        </form>

        {item ? (
          <ConfirmDialog
            open={confirmDelete}
            onOpenChange={setConfirmDelete}
            title={L.deleteItem}
            body={L.deleteConfirm(item.productName)}
            confirmLabel={actionsMessages.delete}
            onConfirm={onDelete}
            pending={pending}
          />
        ) : null}
      </Sheet>

      <ConfirmDialog
        open={showUnsaved}
        onOpenChange={setShowUnsaved}
        title={feedbackMessages.unsavedChangesTitle}
        body={feedbackMessages.unsavedChangesBody}
        confirmLabel={feedbackMessages.discard}
        onConfirm={close}
        pending={false}
      />
    </>
  );
}
