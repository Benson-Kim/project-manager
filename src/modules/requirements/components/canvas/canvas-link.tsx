import { buttonClass } from "@/components/ui/button-styles";
import Link from "next/link";
import { messages } from "@/lib/messages";

/** The way in from the register, the deliverables list and WBS and Gantt. */
export function CanvasLink({ projectId }: { projectId: number }) {
  return (
    <Link
      href={`/projects/${projectId}/deliverables/canvas`}
      data-testid="canvas-link"
      className={buttonClass("secondary")}
    >
      {messages.requirements.canvas.link}
    </Link>
  );
}
