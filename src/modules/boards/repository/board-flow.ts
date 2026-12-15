import { execProcSets } from "@/lib/db";
import {
  boardMetricsInput,
  parseBoardMetrics,
  type BoardMetrics,
  type BoardMetricsInput,
} from "../schemas/board-flow";

/**
 * The board's flow figures in one read: usp_Board_GetMetrics returns four result sets (times,
 * weeks, ageing cards, burndown). Read only; the proc asks Viewer on the board with boards:read.
 */
export async function getBoardMetrics(
  input: BoardMetricsInput,
  actorUserId: number,
): Promise<BoardMetrics> {
  const parsed = boardMetricsInput.parse(input);
  const sets = await execProcSets("usp_Board_GetMetrics", {
    ActorUserId: actorUserId,
    BoardId: parsed.boardId,
    From: parsed.from,
    To: parsed.to,
  });
  return parseBoardMetrics(sets);
}
