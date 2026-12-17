"use client";

import { PackageRequirementsButton } from "@/components/boards/package-requirements";
import { SearchInput } from "@/components/ui/data-view/search-input";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { Select } from "@/components/ui/form/inputs";
import { MenuLink } from "@/components/ui/menu";
import { Toolbar } from "@/components/ui/toolbar";
import { requirements as requirementsMessages } from "@/lib/messages/wbs";
import { REQUIREMENT_TYPES, typeLabel } from "../schemas/requirement-types";

/**
 * Requirements toolbar: search + type filter, then the view switch and ⋮ (passed as children by
 * DataView's renderToolbar). The filter also sets the type a new row starts with. The route
 * scopes the project.
 */
export function RequirementsToolbar({
  projectId,
  canPackage,
  children,
}: {
  projectId: number;
  canPackage: boolean;
  children?: React.ReactNode;
}) {
  const { searchParams, update } = useListUrlState();

  return (
    <Toolbar>
      <SearchInput testId="requirements-search" />
      <label className="shrink-0">
        <span className="sr-only">{requirementsMessages.type}</span>
        <Select
          name="type"
          data-testid="filter-type"
          value={searchParams.get("type") ?? ""}
          onChange={(e) => update({ type: e.target.value || null })}
          className="w-auto max-w-40"
        >
          <option value="">{requirementsMessages.allTypes}</option>
          {REQUIREMENT_TYPES.map((type) => (
            <option key={type} value={type}>
              {requirementsMessages.typeWithCode(typeLabel(type), type)}
            </option>
          ))}
        </Select>
      </label>
      {canPackage ? <PackageRequirementsButton projectId={projectId} /> : null}
      {children}
    </Toolbar>
  );
}

/**
 * The register's two exports, for ⋮. The type filter narrows what they contain, so what downloads
 * is what the register is showing.
 */
export function RequirementsExportItems({ projectId }: { projectId: number }) {
  const { searchParams } = useListUrlState();
  const type = searchParams.get("type");
  const query = type ? `?type=${encodeURIComponent(type)}` : "";
  const base = `/projects/${projectId}/requirements`;
  return (
    <>
      <MenuLink href={`${base}/export${query}`} download testId="export-requirements-csv">
        {requirementsMessages.exportCsv}
      </MenuLink>
      <MenuLink href={`${base}/pdf${query}`} download testId="export-requirements-pdf">
        {requirementsMessages.exportPdf}
      </MenuLink>
    </>
  );
}
