import type { PageFontFamily, PageFontSize } from "../schemas/page-layout";

/**
 * Page templates (ADR-0084, ADR-0093). A template is a page title, a typeface and size, and a first
 * block of writing in which placeholders such as `{{today}}` are filled in when it is used. The
 * pictures on a page are the ones its author puts there, so a template carries none.
 *
 * The starters below come with the app. They are neutral outlines: a person duplicates one to make
 * it their own, or hides the ones they never use. Saved templates live in app.NotePageTemplate.
 */

export interface PageTemplate {
  id: string;
  name: string;
  description: string;
  /** Null keeps the page's own title. */
  title: string | null;
  fontFamily: PageFontFamily;
  fontSize: PageFontSize;
  html: string;
}

export const STARTER_KEYS = [
  "meeting-notes",
  "decision-record",
  "project-brief",
  "retrospective",
  "blank-heading",
] as const;

export type StarterKey = (typeof STARTER_KEYS)[number];

export type StarterTemplate = PageTemplate & { id: StarterKey };

const EMPTY_ITEM = "<li><p></p></li>";

export const PAGE_TEMPLATES: readonly StarterTemplate[] = [
  {
    id: "meeting-notes",
    name: "Meeting notes",
    description: "Who came, the agenda, what was discussed and the actions agreed.",
    title: "Meeting notes {{today}}",
    fontFamily: "font-sans",
    fontSize: "15px",
    html:
      "<p><strong>Date:</strong> {{today}} · <strong>Project:</strong> {{projectName}} · <strong>Notes by:</strong> {{author}}</p>" +
      `<h2>Attendees</h2><ul>${EMPTY_ITEM}</ul>` +
      `<h2>Agenda</h2><ol>${EMPTY_ITEM}</ol>` +
      "<h2>Discussion</h2><p></p>" +
      `<h2>Actions</h2><ul>${EMPTY_ITEM}</ul>`,
  },
  {
    id: "decision-record",
    name: "Decision record",
    description: "The context, the options weighed, the decision and what follows from it.",
    title: "Decision record",
    fontFamily: "font-serif",
    fontSize: "17px",
    html:
      "<p><strong>Date:</strong> {{today}} · <strong>Recorded by:</strong> {{author}}</p>" +
      "<h2>Context</h2><p></p>" +
      `<h2>Options considered</h2><ol>${EMPTY_ITEM}</ol>` +
      "<h2>Decision</h2><p></p>" +
      `<h2>Consequences</h2><ul>${EMPTY_ITEM}</ul>`,
  },
  {
    id: "project-brief",
    name: "Project brief",
    description: "Purpose, scope, deliverables, risks and who to contact.",
    title: "{{projectName}} brief",
    fontFamily: "font-display",
    fontSize: "15px",
    html:
      "<p><strong>Prepared by:</strong> {{author}} · <strong>Date:</strong> {{today}}</p>" +
      "<h2>Purpose</h2><p></p>" +
      "<h2>Scope</h2><ul><li><p>In scope:</p></li><li><p>Out of scope:</p></li></ul>" +
      `<h2>Deliverables</h2><ol>${EMPTY_ITEM}</ol>` +
      `<h2>Risks and assumptions</h2><ul>${EMPTY_ITEM}</ul>` +
      "<h2>Contacts</h2><p></p>",
  },
  {
    id: "retrospective",
    name: "Retrospective",
    description: "What went well, what to improve, and the actions that follow.",
    title: "Retrospective {{today}}",
    fontFamily: "font-sans",
    fontSize: "15px",
    html:
      "<p><strong>Notebook:</strong> {{notebookName}} · <strong>Facilitator:</strong> {{author}}</p>" +
      `<h2>What went well</h2><ul>${EMPTY_ITEM}</ul>` +
      `<h2>What to improve</h2><ul>${EMPTY_ITEM}</ul>` +
      `<h2>Actions</h2><ol>${EMPTY_ITEM}</ol>`,
  },
  {
    id: "blank-heading",
    name: "Blank with heading",
    description: "The page's title as a heading, and room to write.",
    title: null,
    fontFamily: "font-sans",
    fontSize: "15px",
    html: "<h2>{{pageTitle}}</h2><p></p>",
  },
];
