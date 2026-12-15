import { describe, expect, it } from "vitest";
import { rowAllows } from "../actor-access";
import { allowsWithOverrides, type PermissionOverride } from "../rbac";

const overrides: PermissionOverride[] = [
  { module: "parking-lot", verb: "create", allowed: false },
  { module: "parking-lot", verb: "delete", allowed: true },
];

describe("per-person permission overrides (ADR-0024)", () => {
  it("an override decides for a member, both ways", () => {
    expect(allowsWithOverrides("Contributor", overrides, "parking-lot:create")).toBe(false);
    expect(allowsWithOverrides("Contributor", overrides, "parking-lot:delete")).toBe(true);
  });

  it("without an override the level decides; other sections are untouched", () => {
    expect(allowsWithOverrides("Contributor", overrides, "parking-lot:update")).toBe(true);
    expect(allowsWithOverrides("Contributor", overrides, "keywords:delete")).toBe(false);
    expect(allowsWithOverrides("Viewer", [], "keywords:create")).toBe(false);
  });

  it("a non-member (no level) gains nothing from an override", () => {
    expect(allowsWithOverrides(null, overrides, "parking-lot:delete")).toBe(false);
  });

  it("the datasheet row gate reads the row's grants and revokes", () => {
    const canAdd = rowAllows("parking-lot:create");
    const canDelete = rowAllows("parking-lot:delete");
    const row = {
      ActorAccess: "Contributor" as const,
      ActorGrants: "delete",
      ActorRevokes: "create",
    };
    expect(canAdd(row)).toBe(false);
    expect(canDelete(row)).toBe(true);
    expect(rowAllows("parking-lot:update")(row)).toBe(true);
    expect(canDelete({ ActorAccess: "Contributor" })).toBe(false);
    expect(canDelete({ ActorAccess: null, ActorGrants: "delete" })).toBe(false);
  });

  it("denying read revokes every verb even when write overrides or grants exist", () => {
    const deniedRead: PermissionOverride[] = [
      { module: "financials", verb: "read", allowed: false },
      { module: "financials", verb: "create", allowed: true },
      { module: "financials", verb: "update", allowed: true },
      { module: "financials", verb: "delete", allowed: true },
    ];
    expect(allowsWithOverrides("Manager", deniedRead, "financials:read")).toBe(false);
    expect(allowsWithOverrides("Manager", deniedRead, "financials:create")).toBe(false);
    expect(allowsWithOverrides("Manager", deniedRead, "financials:update")).toBe(false);
    expect(allowsWithOverrides("Manager", deniedRead, "financials:delete")).toBe(false);
    expect(allowsWithOverrides("Manager", deniedRead, "notes:read")).toBe(true);

    const rowDenied = {
      ActorAccess: "Manager" as const,
      ActorGrants: "create,update,delete",
      ActorRevokes: "read",
    };
    expect(rowAllows("financials:read")(rowDenied)).toBe(false);
    expect(rowAllows("financials:create")(rowDenied)).toBe(false);
    expect(rowAllows("financials:update")(rowDenied)).toBe(false);
    expect(rowAllows("financials:delete")(rowDenied)).toBe(false);
  });

  it("an explicit read allow never elevates access above the membership level", () => {
    const readAllowOnly: PermissionOverride[] = [
      { module: "financials", verb: "read", allowed: true },
    ];
    expect(allowsWithOverrides(null, readAllowOnly, "financials:read")).toBe(false);
    expect(rowAllows("financials:read")({ ActorAccess: null, ActorGrants: "read" })).toBe(false);
  });
});
