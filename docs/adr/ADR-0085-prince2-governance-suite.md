# ADR-0085: The PRINCE2 governance suite

- Status: Proposed
- Date: 2026-12-09
- Modules: `governance`, `transfer`, `shell`, `key-deliverables`, `risks-issues`
- Builds on: ADR-0002, ADR-0003, ADR-0008, ADR-0014, ADR-0016, ADR-0021, ADR-0023, ADR-0024, ADR-0065

## 1. Context

A project in the app had a work breakdown, a risk and issue register, decisions, meetings and
financials, but nothing that said which stage a project was in, what it was allowed to vary by
before someone had to be asked, whether a product had passed its check, what the project was for
once it was finished, or what the next project should learn from it. The method the client manages
by names all of those, and names the documents they are reported in: the checkpoint and highlight
reports going up from the work, the exception report and the exception plan when a tolerance is
forecast to be breached, the end-stage and end-project reports at a gate, the lessons report, and
the initiation document the rest hang from.

Two things had to be true of whatever was built. The method is not how every project in the app is
run, so none of it may appear in a project that is not managed that way. And the documents are the
point: a report that cannot leave the app as a file somebody can send is not a report, so the same
document has to come out as Word, as PDF and on paper, saying the same thing in all three.

## 2. Decision

### 2.1 One register per idea, each a table of its own

Migrations `117`-`121` add the registers rather than widening the project row or the existing ones:

- `117` — `app.ProjectStage` (the stages a project is managed in, ordered by `StageNumber` and
  unique within a project) and `app.Tolerance` (the figures a stage or a work package may vary by,
  with a check that one row belongs to one of them and not both). The same migration gives
  `app.KeyDeliverable` its `StageId`, its `NodeKind`, and the three work-package fields, so the
  work breakdown keeps being the one place the work is listed.
- `118` — the issue-control fields on `app.RiskIssue`, all nullable and all additive, so the
  register a project already has gains the method's handling without a second register beside it.
- `119` — `app.QualityRecord`, `app.ProjectBenefit` and `app.FollowOnAction`.
- `120` — `app.Lesson`.
- `121` — `app.GovernanceReport` and its three cover tables, `GovernanceReportRevision`,
  `GovernanceReportApproval` and `GovernanceReportDistribution`, each ordered by its own
  `SortOrder` so the tables keep the order their author put them in.
- `126` — `app.GovernanceReportWorkPackage`: a report covers none, one or many work packages, the
  top-level items of the work breakdown, in the order picked. It replaces the report's single
  `WorkPackageDeliverableId`, which the migration copies across and drops, so a report's work
  packages are kept in one place. A checkpoint or highlight report's first draft lists only the
  picked packages and the products under them; a report that picked none covers the whole
  breakdown. The quality register stays tied to those same work breakdown items, so the work
  packages a draft lists are the ones the quality register is kept against.

Every register carries `ProjectId`, the soft-delete trio, the created and updated pair and a
`RowVer`, so the list procs take the shape ADR-0016 fixed and a concurrent edit is caught the way
it is everywhere else.

### 2.2 Every write is a stored procedure, and every procedure asserts access

ADR-0002 is kept without exception: no register is written from TypeScript. Each verb is a proc in
`db/procs/<register>/`, each proc calls `dbo.usp_Project_AssertAccess` under ADR-0021/0023/0024,
and the guardrail `src/tests/proc-access-levels.test.ts` names every one of them. The two portfolio
reads that cross projects by design — the stage roll-up and the lessons library — are the only
exemptions, each recorded with its reason.

### 2.3 The governance pages are optional, and the project menu says so

The method's five pages (`governance/stages`, `governance/quality`, `governance/benefits`,
`governance/lessons`, `governance/reports`) join the Governance group of the six fixed groups
ADR-0065 set, after the registers already there. Each is marked `requiresPrince2` in
`src/components/shell/project-sections.ts`: the menu is still one list for the whole app, but a
project not managed by the method does not show those five entries. ADR-0065 is amended to say so,
rather than a second menu being introduced beside it.

### 2.4 One document model, three renderers

A report is built once, as a list of blocks — title, heading, paragraph, fields, table, page break
— in `src/modules/governance/exports/report-document.ts`. The Word writer, the PDF writer and the
print page each walk that list. Nothing about a report type is decided inside a renderer. The
alternative, a switch per report type in each of three outputs, is where the three would start
disagreeing about what the document says.

The contents list carries the page each section starts on. The PDF writer lays the document out
twice and prints the numbers from the first pass. The Word file writes each number as a `PAGEREF`
field to the heading's bookmark, seeded with the PDF's number, and its settings part asks Word to
refresh every field on opening, so a section someone pushes onto the next page in Word renumbers
the list. An author can also start any prose section on a fresh page from the editor
(`newPageBefore` on the body), and all three outputs follow it. The browser print view keeps its
links without numbers: no browser in use can print the page a link's target lands on.

### 2.5 The Word writer is ours, on `node:zlib` and nothing else

ADR-0014 keeps the dependency footprint small, and a document library is a large dependency for one
feature. `src/lib/docx/` writes the archive itself: `zip.ts` stores or deflates each entry with a
real CRC-32 and a fixed timestamp, so the same report exports byte-for-byte the same file twice,
and `package.ts` holds every path inside the archive as a constant. The PDF comes out of the
existing `src/lib/pdf.ts`, extended with a heading and a field, not replaced.

### 2.6 A Final report is frozen, and the frozen copy is the whole truth

A draft is built on the server from the registers; the author edits the prose, and the tables stay
the registers' own, so one fact lives in one place. When a report is made Final its body is copied
into `SnapshotJson` and the exports read the snapshot in preference to the body. There is no second
copy of the registers inside the snapshot to drift from them, because the draft builder has already
folded them into the body. Approvals and distribution stay editable after Final: a signature
arrives after a document is issued.

### 2.7 Every governance write is at Manager level

The method's own table would let a contributor draft a checkpoint report. Our permission model
asserts that a proc's level equals the level its module's verb requires, and `governance` is
deliberately outside the modules a contributor may write. Rather than special-case one proc, every
governance write is Manager. If drafting by contributors is wanted, the honest change is to move
`governance` into the contributor-writable modules and raise the gates that must stay at Manager.

### 2.8 A governance file carries keys, not ids

The registers are exportable under the transfer envelope, so migration `122` gives the seven
project-scoped governance tables the `ExportUid` that migration `102` set as the pattern. A file
names a row by that key and by nothing else; the three report cover tables take no key, because
they belong to one report and are written out whole with it. Where a governance row points at
something a governance file does not carry, the reference is resolved against the target project
alone and otherwise nulled, so naming a key cannot pull a row in from another project.
A report's work packages travel as a list of keys, `workPackageUids`, from file version 2; a
version 1 file's single `deliverableUid` is brought forward as a list of one.

## 3. Consequences

- The method's data is additive. A project not managed by it has five fewer menu entries, no rows
  in the new tables, and nothing else different.
- The reports engine has one place to change when a document's wording changes, and three places
  that must keep walking the same blocks when a new block kind is added.
- Writing the archive ourselves means the Word output is ours to keep correct; the unit tests over
  `src/lib/docx/` are what hold it to the format.
- Manager-level writes mean a project manager issues every governance document; a contributor can
  read them and nothing else.
- `requiresPrince2` is declared on the five sections and asserted by the shell's own test, but no
  page or proc reads the flag yet: until something sets a project as managed by the method, the
  gate is a marker rather than a filter.
