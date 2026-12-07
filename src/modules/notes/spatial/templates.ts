import type { PageFontFamily, PageFontSize } from "../schemas/page-layout";

/**
 * The page templates the Insert menu offers (ADR-0084). A template is a title, a typeface and a
 * first block of writing. The pictures on a page are the ones its author puts there.
 */

export interface PageTemplate {
  id: string;
  name: string;
  description: string;
  title: string;
  fontFamily: PageFontFamily;
  fontSize: PageFontSize;
  html: string;
}

export const PAGE_TEMPLATES: PageTemplate[] = [
  {
    id: "tpl-arch",
    name: "Architecture Brief",
    description: "Executive objective, visual hero, and numbered deliverables.",
    title: "Spatial Architecture Brief",
    fontFamily: "font-sans",
    fontSize: "15px",
    html:
      "<h2>1. System Objective</h2><p>Outline the primary architectural shift, target latency budgets, and capital constraints.</p>" +
      "<ol><li>Deploy regional telemetry collectors across Sector A &amp; B.</li><li>Verify sub-15ms failover with zero packet loss.</li></ol>" +
      "<blockquote>All edge nodes must degrade gracefully during upstream maintenance windows.</blockquote>",
  },
  {
    id: "tpl-rfc",
    name: "Engineering RFC",
    description: "Problem framing, tradeoff analysis, and reviewer sign-off.",
    title: "RFC-042 · Failover Protocol",
    fontFamily: "font-serif",
    fontSize: "16px",
    html:
      "<h2>Problem Statement</h2><p>Current telemetry streams experience brief buffering spikes when primary uplinks switch over. We propose an <code>active-active</code> mesh layer.</p>" +
      "<ul><li><strong>Pros:</strong> Sub-15ms failover, linear horizontal scaling.</li><li><strong>Cons:</strong> +8% edge memory overhead.</li></ul>",
  },
  {
    id: "tpl-retro",
    name: "Sprint Retrospective",
    description: "Highlights, friction points, and numbered action owners.",
    title: "Sprint 14 Retrospective",
    fontFamily: "font-sans",
    fontSize: "15px",
    html:
      "<h2>Highlights</h2><ul><li>Zero regressions in financial template tax calculations.</li><li>Picture pairing shipped ahead of schedule.</li></ul>" +
      "<h2>Action Items</h2><ol><li>Finalise compliance rules by Friday.</li><li>Run print-layout checks across multi-page notes.</li></ol>",
  },
  {
    id: "tpl-memo",
    name: "Executive Memo",
    description: "Concise decision framing, financial impact, and next steps.",
    title: "Executive Decision Memo",
    fontFamily: "font-display",
    fontSize: "15px",
    html:
      "<h2>Decision Requested</h2><p>Approve <strong>$145,000</strong> capital allocation for Phase 2 acoustic pavilion sensor arrays.</p>" +
      "<blockquote>Recommended Option B delivers a 38% reduction in conduit installation labor.</blockquote>",
  },
];
