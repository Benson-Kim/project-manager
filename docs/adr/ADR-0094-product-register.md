# ADR-0094 — The product register describes the plan's deliverables

Status: Proposed · 2026-12-15 · Session: PMO product design
Builds on ADR-0021 (per-project access levels), ADR-0024 (per-person overrides), ADR-0083 (the
person spine) and the governance registers (quality, benefits, follow-on actions) with their
transfer file.

## Context

A PRINCE2 project describes each product before it is built: what it is, who owns it, how its
quality is checked, who approves it and what it must meet to be accepted. The client asked for a
product register with a "New product description" form and four tiles above it (total products,
share approved, products in quality review, specialist against management products).

Products already exist in the app. The work breakdown's top-level items are work packages, and the
items under them are the products the checkpoint and highlight reports list. The quality register
already checks those same items. A second, separate list of products would drift from the plan
the reports, the Gantt chart and the quality register read.

## Decision

1. **A product description belongs to one deliverable of the plan.** `app.ProductDescription`
   (migration 147) holds the description and points at `app.KeyDeliverable`. A deliverable has at
   most one live description (a unique index filtered on live rows). The product's title is the
   deliverable's name and is not copied; its work package is the deliverable's top-level ancestor
   and is worked out when read. Removing the deliverable hides its description with it, and
   restoring it brings the description back.
2. **The description holds what the plan does not**: the product type (Specialist, Management or
   Quality), the delivery stage, the owner, the quality method, the approver, the target date, the
   status (Planned, In development, In quality review, Approved) and the acceptance criteria. Owner
   and approver are a person from the directory or a typed name, never both (the person spine
   rule), so "Project Board" can approve. The type and the status are database CHECKs.
3. **Same access as the quality register.** Reading needs Viewer and `governance:read`; creating,
   changing and removing need Manager and `governance:create`, `governance:update` and
   `governance:delete`. Every id the caller sends (deliverable, stage, person) is checked against
   the project under the project lock. Every write is audited, a change checks the row version
   and a stale save is refused as a conflict, and removal is soft.
4. **The register is paged in SQL.** `usp_ProductDescription_List` filters, searches, sorts (from
   a whitelist) and pages in the database. The tiles come from `usp_ProductDescription_Summary`,
   counted over the whole project in SQL, so they stay right on any page and with any filter.
5. **The rest of governance reads it.** The quality register shows each product's description
   status; checkpoint and highlight drafts take a product's status and target date from its
   description when it has one, and fall back to the plan otherwise; the governance transfer file
   (schema version 4) carries the descriptions by their deliverable's key. People are not carried:
   a directory person exists only in the database they were added to, so the receiving side keeps
   its own owner and approver, as it does for benefit owners. A description whose product the
   receiving project does not have, or whose product already has another description there, is
   dropped and named in the import report: the description already there stands.

## Alternatives considered

- **A separate product list.** Matches the client's mock-up word for word (a typed product title),
  but every report, the Gantt chart and the quality register would read a different list, and the
  two would disagree as soon as one was renamed. Rejected.
- **Columns on `app.KeyDeliverable`.** No join, but every WBS item, work packages included, would
  carry nine product columns, and the WBS procs, the import and the copy-project path would all
  have to carry them. Rejected.
- **Tile counts on every list row.** One round trip, but the counts would vanish on an empty page
  and change meaning with the filters. A second small query is clearer.

## Consequences

- A product must exist in the work breakdown before it can be described. The form picks the work
  package, then one of its products; a new product is added on the WBS first.
- Renaming a deliverable renames its product everywhere at once.
- A new product type or status is one CHECK change, one list in the schemas and one label.
- Merging two people moves product owners and approvers with them.
- A deleted description is a soft delete with no recycle-bin entry, as for quality records: the
  product can simply be described again. Copying a project does not copy its descriptions, as it
  copies no other governance register.
- Owning a product is not assigned work: offboarding a person does not list or hand over the
  products they own. The merge covers duplicates; a leaver's products are reassigned by hand.
