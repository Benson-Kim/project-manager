import { AppError } from "@/lib/errors";
import { transfer } from "@/lib/messages/governance";

const REFUSALS = transfer.refusals;

export type RefusalReason = keyof typeof REFUSALS;

/** A file the importer will not read; the message says why, in words a person can act on. */
export class TransferRefusal extends AppError {
  readonly reason: RefusalReason;

  constructor(reason: RefusalReason, detail?: number) {
    const text = REFUSALS[reason];
    super("VALIDATION", typeof text === "function" ? text(detail ?? 0) : text);
    this.name = "TransferRefusal";
    this.reason = reason;
  }
}

export function isTransferRefusal(err: unknown): err is TransferRefusal {
  return err instanceof TransferRefusal;
}
