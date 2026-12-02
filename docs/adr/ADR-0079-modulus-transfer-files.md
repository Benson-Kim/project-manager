# ADR-0079: Modulus Files — One Envelope for Export and Import

- Status: Proposed
- Date: 2026-12-01
- Modules: new `transfer`; every module that registers an exporter (`requirements`, `key-deliverables`
  (WBS/Gantt), `bpmn`, `boards`, `checklists`, `financials`, …); `electron` (file association)

## 1. Context

The client asked for export and import per feature: "think about maybe the Gantt or the WBS or the
requirements or the BPMN — think of all of them as features that you have to export, import, export. So
you'd create your own extension." His examples were `WBSModulus.app`, `GanttModulus.app`, a dashboard and
requirements. The working picture is: one person exports their WBS, sends the file, the next person
imports it, adds to it, and sends it back.

The reason he gave matters more than the feature. He has been told before that "if I knew this in
advance, I would have printed the architecture differently", and he is asking for the shape of the thing
now so that a later collaboration or SaaS step is not a rewrite. Two planned items depend on the same
machinery: two people working on one project, and a hosted version.

Three facts about this codebase set the constraints:

- Every row id is a per-database `INT IDENTITY`. Two installations have a project 7 and they are not the
  same project, so an id may never cross a file boundary.
- Every write goes through a stored procedure, which carries the project access check
  (`usp_Project_AssertAccess`), the audit row and the row version. Inline SQL is forbidden and guarded by
  a test.
- The desktop install is per-user on a low-RAM Windows PC. A file arriving by email is ordinary input
  from outside: it is not trusted because the application that wrote it was also Modulus.

## 2. Decision

### 2.1 One envelope, one extension

One envelope for every module, not a format per module. A Modulus file is a single UTF-8 JSON document
with the extension **`.modulus`**, named for a person — `WBS — Riverside Bridge.modulus`. The envelope
says which module it holds; the application decides what to do with it. Registering one extension is one
desktop association, and a file opened by the wrong module gives a plain message instead of a parse
error.

```json
{
  "modulus": 1,
  "module": "requirements",
  "schemaVersion": 1,
  "app": "1.0.28",
  "exportedAtUtc": "2026-12-01T18:04:11Z",
  "source": { "projectName": "Riverside Bridge" },
  "payload": { "...": "owned by the module" },
  "checksum": "sha256:…"
}
```

- `modulus` is the **envelope** version and changes almost never.
- `schemaVersion` is the **payload** version and belongs to the module; modules move independently.
- `checksum` is SHA-256 over the canonical serialisation of `payload`. It proves the file is not
  truncated or corrupted in transit. **It is not authenticity** — anyone can recompute it after editing
  the file — and nothing downstream may treat a matching checksum as a reason to trust the contents.
- `source` carries a display name only, for the import screen to say where the file came from. It never
  selects the target.

### 2.2 Identity survives the round trip: a stable export key

Every exportable row gains `ExportUid UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID()`, written once and never
changed. Inside a payload, every reference between rows — parent, predecessor, owner, the row a cell
belongs to — is by `ExportUid`. **No integer id ever appears in a file.**

A round trip then matches rows: export, they edit, they send it back, and the rows we already have are
recognised as the same rows.

Alternatives considered:

- **Natural keys** (WBS code plus title). Free, but a rename breaks the match and silently duplicates the
  row on re-import.
- **`(installId, rowId)` pairs.** Works for two databases; breaks when the same file reaches a third,
  which is exactly the SaaS case.

### 2.3 What an import does: add and update, never delete

The person chooses the mode on the import screen; the default is the one that cannot lose anything.

| Mode | What it does |
|---|---|
| **New** (default) | Creates a new project, diagram or board from the file. Nothing existing is touched. |
| **Merge into this one** | A row whose `ExportUid` is already here is updated; a row that is not is added. |

A row that exists here and is **absent from the file is left alone**. Delete-by-absence is how someone
loses a month's work to one stale file, so there is no "replace" mode in this version.

Conflicts are resolved per row, in favour of what is already here: if a row was changed on this side
after the file's `exportedAtUtc`, it is **kept as it is and reported**, not overwritten. The import ends
with a summary the person reads before anything is committed — "28 added, 31 updated, 4 kept because they
changed here since the file was made" — and the whole import is one transaction, so cancelling leaves
nothing behind.

### 2.4 Version skew

- Envelope version **newer** than this build understands → refuse, name the version, say to update
  Modulus. An old build must never guess at a new envelope.
- Payload `schemaVersion` **newer** than the module understands → refuse that import with the same
  message.
- Payload `schemaVersion` **older** → each module keeps a forward chain (`v1 → v2 → v3`) applied on read.
  A module's importer only ever sees the current shape; it may not branch on the version itself.
- Members we do not know inside a payload we do know are **dropped**, not carried through. Preserving
  them means writing data no validator ever looked at.

### 2.5 The trust boundary

An imported file is untrusted input that reaches the database. It is validated like any other input, not
trusted because it came from Modulus.

1. **Parsed before it is believed.** Envelope first, then the module's own strict schema (`strictObject`,
   unknown members rejected), with caps on string lengths and array counts. Nothing reaches a proc until
   it has passed.
2. **Size is bounded.** A cap on the file (32 MB) and on rows per payload, checked before parsing. The
   client's PC has little RAM; an import must fail with a message rather than by exhausting it.
3. **Import is not a back door around the write path.** Rows are written through each module's existing
   stored procedures — no bulk insert, no new SQL path. Every imported row therefore gets the same access
   check, the same audit entry and the same row-version discipline as a row typed in by hand. This is the
   rule the rest of the design hangs on.
4. **The importer has no more authority than the person.** It runs as the signed-in user with their
   project access level. A file cannot carry users, roles, permissions, licence state or application
   settings, and those are never exported.
5. **Rich text is sanitised** on the way in, through the same sanitiser the editor uses for pasted
   content. Web links and local folder links are data: they are stored, never resolved or opened during
   an import.
6. **The file never chooses its target.** The person picks the project on the import screen.
7. **Checksum mismatch refuses the file**, and a match grants nothing.

### 2.6 Where the code lives

A new `src/modules/transfer` owns the envelope, the version gate, the checksum, the validation frame, the
transaction and the import report. Each module registers an exporter/importer pair in a registry; a module
that has not registered one is simply not exportable. `transfer` never learns a module's shape, and a
module never learns the envelope's.

```mermaid
graph TD
    UI["Export / Import screen"] --> T["transfer: envelope, version gate, checksum, report"]
    T --> R["Module registry"]
    R --> M1["requirements exporter/importer"]
    R --> M2["WBS / Gantt"]
    R --> M3["BPMN, boards, checklists"]
    M1 --> P["Existing stored procedures: access check, audit, row version"]
    M2 --> P
    M3 --> P
    P --> DB[("SQL Server")]
```

### 2.7 The desktop half, afterwards

`.modulus` is associated with the app per user, matching the per-user install. Opening a file hands its
path to the running instance, which opens the import review screen; the path goes through the existing
local-path guard. This is small, and it is done **after** the format is accepted, not before.

### 2.8 Order

WBS and requirements first — both are his own examples and both are tabular, so they exercise parent and
child references and added columns. Then Gantt (the same rows with dates), then BPMN, which is already one
JSON document and is therefore the cheapest. The dashboard comes last: it is a view over other modules, so
a dashboard file on its own carries almost nothing, and what it should carry is a question for the client.

## 3. Consequences

**Positive**

- The envelope is the same thing two people working on one project and a hosted version both need. Sync
  becomes an import with a narrower merge rule, not a second system. This is what the client asked for
  when he asked for the architecture to assume it now.
- Export is a safety net as well as a feature: a person can keep their own copy of their work.
- Writing through the existing procs means the import path cannot drift away from the typed-in path.

**Negative, and accepted**

- `ExportUid` is a migration across every exportable table, and a column that must be added to each new
  exportable table afterwards. A test will assert that a registered exportable entity has one.
- Merge is per row, not per field: two people editing different fields of the same row still collide, and
  this version keeps ours and says so. Per-field merge needs a change log, which belongs with the
  two-people-on-one-project work.
- No signatures. A file can be edited between export and import, and we would not know. The mitigations
  are validation, the proc write path and the person choosing the target — not a trust claim about the
  file.
- A cross-module link (a cross-link, a sticky note's other end) is exported only when both ends are inside
  the payload; a dangling end is dropped and named in the report.
- Writing row by row through procs is slower than a bulk path. For the sizes a single project reaches this
  is the right trade; if it ever is not, the answer is a batching proc, not a second write path.

## 4. Open questions for the client

1. Which features matter first — he named WBS, Gantt, requirements, BPMN and the dashboard, and they are
   not equally useful.
2. Does an export carry its attached pictures and files? This version carries data only; files roughly
   double the work and make the file large enough to bounce off an email system.
3. Is "send it back and it merges" the real workflow, or is it "send it back and I look at it first"? The
   answer decides how much the import screen has to show before it commits.
