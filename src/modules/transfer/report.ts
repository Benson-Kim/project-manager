export const MAX_REPORT_ITEMS = 50;
const MAX_LABEL = 80;

/** One row the report names: the file's own key and a short text a person recognises it by. */
export interface ReportItem {
  uid: string;
  label: string;
}

export interface ReportGroup {
  total: number;
  items: ReportItem[];
}

/**
 * What an import will do, or did. Counts are exact; the named rows are the first few of each kind,
 * so a file of thousands cannot turn the summary into a wall.
 */
export interface TransferReport {
  added: number;
  updated: number;
  unchanged: number;
  keptLocal: ReportGroup;
  keptDeleted: ReportGroup;
  dropped: ReportGroup;
}

const group = (): ReportGroup => ({ total: 0, items: [] });

const shorten = (text: string): string => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > MAX_LABEL ? `${flat.slice(0, MAX_LABEL - 1)}…` : flat;
};

export class ReportBuilder {
  private readonly report: TransferReport = {
    added: 0,
    updated: 0,
    unchanged: 0,
    keptLocal: group(),
    keptDeleted: group(),
    dropped: group(),
  };

  added(): void {
    this.report.added += 1;
  }

  updated(): void {
    this.report.updated += 1;
  }

  unchanged(): void {
    this.report.unchanged += 1;
  }

  /** A row changed here after the file was made: it stays as it is. */
  keptLocal(item: ReportItem): void {
    this.name(this.report.keptLocal, item);
  }

  /** A row deleted here: the file does not bring it back. */
  keptDeleted(item: ReportItem): void {
    this.name(this.report.keptDeleted, item);
  }

  /** Something in the file that could not be carried over, with the row it hung from. */
  dropped(item: ReportItem): void {
    this.name(this.report.dropped, item);
  }

  build(): TransferReport {
    return structuredClone(this.report);
  }

  private name(target: ReportGroup, item: ReportItem): void {
    target.total += 1;
    if (target.items.length < MAX_REPORT_ITEMS) {
      target.items.push({ uid: item.uid, label: shorten(item.label) });
    }
  }
}
