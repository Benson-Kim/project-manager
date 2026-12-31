# ADR-0102 — A project with nothing to measure is not rated

- **Status:** Accepted
- **Date:** 2026-12-31
- **Amends:** the computed health rule of `dbo.ufn_Project_HealthMetrics`
- **Migration:** none (procedures only)

## Context

Health was Green whenever no Red or Amber rule matched, so a new, empty project read as healthy.

## Decision

1. **`ComputedHealthRag` is NULL when there is nothing to measure.** Red and Amber are unchanged.
   Green needs at least one of: a live item that is not Cancelled, a live risk or issue, a final
   status pack or highlight report, or a money figure: a charter estimate or recurring cost, a
   budget, recurring fee, planned amount, invoice, purchase order or forecast.
2. **Money figures count in any currency.** Their presence is looked for row by row, so amounts in
   different currencies are still never added.
3. **Only what the reader may see counts.** A reader who sees none of it is answered exactly as for
   an empty project.
4. **The screens say "Not rated yet"** and the colour can be pressed to say why. Not rated sorts
   after Green and is in no colour filter or count.
5. **A status report is never Green by default.** Starting one on a project that is not rated, for
   the report's readers, asks the author to choose the overall status. The author may choose it for
   any report.
6. **An earlier report does not set a new report's status.** The default comes from the project's
   own records (`RegisterHealthRag`), so one Red or Amber report cannot repeat itself once its cause
   is gone. The project's health still counts the latest final report.

## Consequences

- No schema or data change. An older app on an upgraded database shows "Not set".
- A project whose only records are meeting actions, draft reports or cancelled items is not rated.
