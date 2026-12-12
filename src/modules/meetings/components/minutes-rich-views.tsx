import { RichTextView } from "@/components/ui/rich-text/rich-text-view";
import type { MeetingWorkspace } from "../schemas/meeting";
import type { MinutesRichViews } from "./minutes-rich";

const view = (html: string | null) => ({ html, node: <RichTextView html={html} /> });

/**
 * Every piece of the minutes' stored rich text rendered through the sanitiser, for a page that
 * shows the minutes in the browser. Server only: the sanitiser never ships to the browser.
 */
export function minutesRichViews(workspace: MeetingWorkspace): MinutesRichViews {
  const { meeting } = workspace;
  return {
    points: Object.fromEntries(
      workspace.discussionPoints.map((point) => [
        point.MeetingDiscussionPointId,
        view(point.DiscussionPoint),
      ]),
    ),
    sections: Object.fromEntries(
      workspace.sections
        .filter((section) => section.SectionKey === null)
        .map((section) => [section.MeetingMinutesSectionId, view(section.Body)]),
    ),
    meeting: Object.fromEntries(
      (["Objective", "Description", "Conclusion"] as const).flatMap((field) => {
        const html = meeting[field];
        return html ? [[field, view(html)]] : [];
      }),
    ),
  };
}
