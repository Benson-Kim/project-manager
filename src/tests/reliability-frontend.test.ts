import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionResult } from "@/lib/action";

const hookRuntime = vi.hoisted(() => {
  interface HookBucket {
    hooks: unknown[];
    effects: { deps?: unknown[]; create: () => void | (() => void); cleanup?: () => void }[];
    idx: number;
  }

  const buckets = new Map<string, HookBucket>();
  const contextDefaults = new Map<object, unknown>();
  const contextValues = new Map<object, unknown[]>();
  let currentPath = "root";
  let didStateUpdateInRender = false;
  let isRendering = false;
  let rerenderQueued = false;
  let idCounter = 0;
  let rerenderHook: (() => void) | null = null;

  const currentBucket = (): HookBucket => {
    let bucket = buckets.get(currentPath);
    if (!bucket) {
      bucket = { hooks: [], effects: [], idx: 0 };
      buckets.set(currentPath, bucket);
    }
    return bucket;
  };

  const depsChanged = (prev?: unknown[], next?: unknown[]) => {
    if (!prev || !next) return true;
    if (prev.length !== next.length) return true;
    return next.some((v, i) => !Object.is(v, prev[i]));
  };

  const scheduleRerender = () => {
    if (isRendering) {
      didStateUpdateInRender = true;
      return;
    }
    if (rerenderHook && !rerenderQueued) {
      rerenderQueued = true;
      queueMicrotask(() => {
        rerenderQueued = false;
        rerenderHook?.();
      });
    }
  };

  return {
    resetAll() {
      for (const bucket of buckets.values()) {
        for (const eff of bucket.effects) eff.cleanup?.();
      }
      buckets.clear();
      contextValues.clear();
      currentPath = "root";
      didStateUpdateInRender = false;
      isRendering = false;
      rerenderQueued = false;
      idCounter = 0;
      rerenderHook = null;
    },
    setRendering(rendering: boolean) {
      isRendering = rendering;
    },
    setPath(path: string) {
      currentPath = path;
      const bucket = currentBucket();
      bucket.idx = 0;
    },
    clearRenderFlag() {
      didStateUpdateInRender = false;
    },
    consumeRenderFlag() {
      const flag = didStateUpdateInRender;
      didStateUpdateInRender = false;
      return flag;
    },
    setRerenderCallback(cb: (() => void) | null) {
      rerenderHook = cb;
    },
    flushEffects(paths?: Iterable<string>) {
      const targets = paths ? [...paths] : [...buckets.keys()];
      for (const path of targets) {
        const bucket = buckets.get(path);
        if (!bucket) continue;
        for (const eff of bucket.effects) {
          eff.cleanup?.();
          const cleanup = eff.create();
          eff.cleanup = typeof cleanup === "function" ? cleanup : undefined;
        }
        bucket.effects = [];
      }
    },
    createContext<T>(defaultValue: T) {
      const ctx = {
        $$typeof: Symbol.for("react.context"),
        _currentValue: defaultValue,
        Provider: ({ value, children }: { value: T; children?: unknown }) => ({
          $$typeof: Symbol.for("react.transitional.element"),
          type: "__mock_context_provider__",
          key: null,
          props: { ctx, value, children },
        }),
      };
      contextDefaults.set(ctx, defaultValue);
      return ctx;
    },
    pushContext(ctx: object, value: unknown) {
      const stack = contextValues.get(ctx) ?? [];
      stack.push(value);
      contextValues.set(ctx, stack);
    },
    popContext(ctx: object) {
      contextValues.get(ctx)?.pop();
    },
    useContext<T>(ctx: object): T {
      const stack = contextValues.get(ctx);
      if (stack && stack.length > 0) return stack[stack.length - 1] as T;
      return contextDefaults.get(ctx) as T;
    },
    useState<S>(initial: S | (() => S)): [S, (next: S | ((prev: S) => S)) => void] {
      const bucket = currentBucket();
      const slot = bucket.idx++;
      if (!(slot in bucket.hooks)) {
        bucket.hooks[slot] = typeof initial === "function" ? (initial as () => S)() : initial;
      }
      const setState = (next: S | ((prev: S) => S)) => {
        const prev = bucket.hooks[slot] as S;
        const resolved = typeof next === "function" ? (next as (p: S) => S)(prev) : next;
        if (!Object.is(prev, resolved)) {
          bucket.hooks[slot] = resolved;
          scheduleRerender();
        }
      };
      return [bucket.hooks[slot] as S, setState];
    },
    useRef<T>(initial: T) {
      const bucket = currentBucket();
      const slot = bucket.idx++;
      if (!(slot in bucket.hooks)) {
        bucket.hooks[slot] = { current: initial };
      }
      return bucket.hooks[slot] as { current: T };
    },
    useCallback<T extends (...args: never[]) => unknown>(fn: T, deps?: unknown[]): T {
      const bucket = currentBucket();
      const slot = bucket.idx++;
      const prev = bucket.hooks[slot] as { fn: T; deps?: unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        bucket.hooks[slot] = { fn, deps };
      }
      return (bucket.hooks[slot] as { fn: T }).fn;
    },
    useMemo<T>(factory: () => T, deps?: unknown[]): T {
      const bucket = currentBucket();
      const slot = bucket.idx++;
      const prev = bucket.hooks[slot] as { val: T; deps?: unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        bucket.hooks[slot] = { val: factory(), deps };
      }
      return (bucket.hooks[slot] as { val: T }).val;
    },
    useEffect(create: () => void | (() => void), deps?: unknown[]) {
      const bucket = currentBucket();
      const slot = bucket.idx++;
      const prev = bucket.hooks[slot] as
        { deps?: unknown[]; cleanup?: () => void; initialized: boolean } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        bucket.hooks[slot] = { deps, cleanup: prev?.cleanup, initialized: true };
        bucket.effects.push({
          deps,
          cleanup: prev?.cleanup,
          create: () => {
            const c = create();
            const entry = bucket.hooks[slot] as { cleanup?: () => void };
            entry.cleanup = typeof c === "function" ? c : undefined;
            return c;
          },
        });
      }
    },
    useTransition(): [boolean, (cb: () => void | Promise<void>) => void] {
      const [pending, setPending] = hookRuntime.useState(false);
      const start = (cb: () => void | Promise<void>) => {
        setPending(true);
        Promise.resolve(cb()).finally(() => setPending(false));
      };
      return [pending, start];
    },
    useId(): string {
      const bucket = currentBucket();
      const slot = bucket.idx++;
      if (!(slot in bucket.hooks)) {
        bucket.hooks[slot] = `mock-id-${++idCounter}`;
      }
      return bucket.hooks[slot] as string;
    },
  };
});

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    createContext: hookRuntime.createContext,
    useContext: hookRuntime.useContext,
    useState: hookRuntime.useState,
    useRef: hookRuntime.useRef,
    useCallback: hookRuntime.useCallback,
    useMemo: hookRuntime.useMemo,
    useEffect: hookRuntime.useEffect,
    useLayoutEffect: hookRuntime.useEffect,
    useTransition: hookRuntime.useTransition,
    useId: hookRuntime.useId,
  };
});

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  toast: vi.fn(),
  announce: vi.fn(),
  notifySaved: vi.fn(),
  saveWhiteboardAction: vi.fn(),
  saveDiagramAction: vi.fn(),
  setCanvasLanesAction: vi.fn(),
  updateLineAction: vi.fn(),
  deleteLineAction: vi.fn(),
  setLineStageAction: vi.fn(),
  updateTransactionAction: vi.fn(),
  deleteTransactionAction: vi.fn(),
  createRiskIssueAction: vi.fn(),
  updateRiskIssueAction: vi.fn(),
  deleteRiskIssueAction: vi.fn(),
  linkRiskIssueDecisionAction: vi.fn(),
  guardCalls: [] as boolean[],
  guardCleanCalls: [] as number[],
  currentGuardId: 0,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: mocks.refresh,
    push: mocks.push,
    replace: mocks.replace,
  }),
  usePathname: () => "/projects/1",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ toast: mocks.toast, clear: () => undefined, clearErrors: () => undefined }),
}));

vi.mock("@/components/ui/announcer", () => ({
  useAnnouncer: () => ({ announce: mocks.announce }),
}));

vi.mock("@/lib/cross-window", () => ({
  notifySaved: mocks.notifySaved,
  onOtherWindowSaved: () => () => undefined,
}));

vi.mock("@/components/ui/form/use-unsaved-changes-guard", () => ({
  useUnsavedChangesGuard: (dirty: boolean) => {
    mocks.guardCalls.push(dirty);
    return {
      markClean: () => {
        mocks.guardCleanCalls.push(++mocks.currentGuardId);
      },
    };
  },
}));

vi.mock("@/components/ui/dialog", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    Sheet: ({
      open,
      onOpenChange,
      children,
    }: {
      open: boolean;
      onOpenChange?: (open: boolean) => void;
      children?: unknown;
    }) =>
      open
        ? actual.createElement(
            "div",
            { "data-testid": "mock-sheet", onOpenChange },
            children as never,
          )
        : null,
    Dialog: ({
      open,
      onOpenChange,
      children,
    }: {
      open: boolean;
      onOpenChange?: (open: boolean) => void;
      children?: unknown;
    }) =>
      open
        ? actual.createElement(
            "div",
            { "data-testid": "mock-dialog", onOpenChange },
            children as never,
          )
        : null,
    AnchoredPanel: ({
      open,
      onEscape,
      onOutside,
      children,
    }: {
      open: boolean;
      onEscape?: () => void;
      onOutside?: (target: HTMLElement | null) => void;
      children?: unknown;
    }) =>
      open
        ? actual.createElement(
            "div",
            { "data-testid": "mock-anchored-panel", onEscape, onOutside },
            children as never,
          )
        : null,
    DialogActions: ({ children }: { children?: unknown }) =>
      actual.createElement("div", { "data-testid": "mock-dialog-actions" }, children as never),
  };
});

vi.mock("@/components/ui/confirm-dialog", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ConfirmDialog: ({
      open,
      title,
      onConfirm,
      onOpenChange,
      confirmLabel,
    }: {
      open: boolean;
      title?: string;
      onConfirm?: () => void;
      onOpenChange?: (open: boolean) => void;
      confirmLabel?: string;
    }) =>
      open
        ? actual.createElement(
            "div",
            { "data-testid": "mock-confirm-dialog", "data-title": title },
            actual.createElement(
              "button",
              { type: "button", "data-testid": "mock-confirm-btn", onClick: onConfirm },
              confirmLabel ?? "Confirm",
            ),
            actual.createElement(
              "button",
              {
                type: "button",
                "data-testid": "mock-cancel-confirm-btn",
                onClick: () => onOpenChange?.(false),
              },
              "Cancel",
            ),
          )
        : null,
  };
});

vi.mock("@/components/ui/rich-text/rich-text-editor", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    RichTextEditor: ({ name, defaultValue }: { name?: string; defaultValue?: string }) =>
      actual.createElement("textarea", { name, defaultValue }),
  };
});

vi.mock("@/components/ui/form/list-select", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ListSelect: ({ name, defaultValue }: { name?: string; defaultValue?: string }) =>
      actual.createElement("select", { name, defaultValue }),
  };
});

vi.mock("@/modules/people/components/person-picker", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    PersonPicker: ({
      personIdName,
      defaultText,
    }: {
      personIdName?: string;
      defaultText?: string | null;
    }) => actual.createElement("input", { name: personIdName, defaultValue: defaultText ?? "" }),
  };
});

vi.mock("@/modules/financials/components/label-combobox", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    LabelCombobox: ({
      name,
      value,
      onChange,
    }: {
      name?: string;
      value?: string;
      onChange?: (next: string) => void;
    }) =>
      actual.createElement("input", {
        name,
        value: value ?? "",
        onChange: (e: { target: { value: string } }) => onChange?.(e.target.value),
      }),
  };
});

vi.mock("@/components/undo/page-history", () => ({
  usePageHistory: () => ({
    book: { push: vi.fn(), clear: vi.fn() },
    record: vi.fn(),
  }),
}));

vi.mock("@/modules/whiteboard/actions", () => ({
  saveWhiteboardAction: mocks.saveWhiteboardAction,
}));

vi.mock("@/modules/bpmn/actions", () => ({
  saveDiagramAction: mocks.saveDiagramAction,
}));

vi.mock("@/modules/suppliers/actions", () => ({ createSupplierAction: vi.fn() }));

vi.mock("@/modules/key-deliverables/actions", () => ({ addWbsItemAction: vi.fn() }));

vi.mock("@/modules/requirements/actions", () => ({
  setCanvasLanesAction: mocks.setCanvasLanesAction,
}));

vi.mock("@/modules/financials/actions", () => ({
  updateLineAction: mocks.updateLineAction,
  deleteLineAction: mocks.deleteLineAction,
  setLineStageAction: mocks.setLineStageAction,
  updateTransactionAction: mocks.updateTransactionAction,
  deleteTransactionAction: mocks.deleteTransactionAction,
}));

vi.mock("@/modules/risks-issues/actions", () => ({
  createRiskIssueAction: mocks.createRiskIssueAction,
  updateRiskIssueAction: mocks.updateRiskIssueAction,
  deleteRiskIssueAction: mocks.deleteRiskIssueAction,
  linkRiskIssueDecisionAction: mocks.linkRiskIssueDecisionAction,
}));

import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { messages } from "@/lib/messages";
import { useDrawingSave } from "@/components/shell/use-drawing-save";
import { NotePopover } from "@/components/ui/note-popover";
import { useDiagramSave } from "@/modules/bpmn/components/use-diagram-save";
import { RecordSaves, changedElsewhere } from "@/modules/cross-links/components/record-saves";
import type { PageNoteItem } from "@/modules/cross-links/schemas/page-note";
import { LineSheet } from "@/modules/financials/components/line-sheet";
import type { LineDto, SheetDto, TransactionDto } from "@/modules/financials/schemas/financial";
import { TransactionSheet } from "@/modules/financials/components/transaction-sheet";
import { usePageDraft } from "@/modules/notes/components/notebook/use-page-layout";
import type { NoteTabRow } from "@/modules/notes/schemas/note";
import { laneBands } from "@/modules/requirements/canvas/lane-bands";
import { computeLanes } from "@/modules/requirements/canvas/swimlanes";
import { useCanvasUndo } from "@/modules/requirements/components/canvas/use-canvas-undo";
import { useSwimLanes } from "@/modules/requirements/components/canvas/use-swim-lanes";
import type { CanvasItem, CanvasLink } from "@/modules/requirements/schemas/canvas";
import { RiskIssueSheet } from "@/modules/risks-issues/components/risk-issue-sheet";
import type { RiskIssueRow } from "@/modules/risks-issues/schemas/risk-issue";
import { useWhiteboardSave } from "@/modules/whiteboard/components/use-whiteboard-save";

interface RenderedNode {
  type: unknown;
  key: string | null;
  props: Record<string, unknown>;
  children: RenderedNode[];
}

function expandElement(node: ReactNode, path: string, usedPaths: Set<string>): RenderedNode[] {
  if (node === null || node === undefined || typeof node === "boolean") return [];
  if (typeof node === "string" || typeof node === "number") {
    return [{ type: "#text", key: null, props: { nodeValue: String(node) }, children: [] }];
  }
  if (Array.isArray(node)) {
    const out: RenderedNode[] = [];
    node.forEach((child, idx) => {
      out.push(...expandElement(child, `${path}.${idx}`, usedPaths));
    });
    return out;
  }
  if (!isValidElement(node)) return [];

  const el = node as ReactElement<Record<string, unknown>>;
  if (el.type === "__mock_context_provider__") {
    const ctx = el.props.ctx as object;
    hookRuntime.pushContext(ctx, el.props.value);
    try {
      return expandElement(el.props.children as ReactNode, `${path}.ctx`, usedPaths);
    } finally {
      hookRuntime.popContext(ctx);
    }
  }

  if (typeof el.type === "symbol") {
    return expandElement(el.props.children as ReactNode, `${path}.frag`, usedPaths);
  }

  if (typeof el.type === "function" || (typeof el.type === "object" && el.type !== null)) {
    const fnOrWrapper = el.type as
      | ((props: Record<string, unknown>) => ReactNode)
      | {
          $$typeof?: symbol;
          render?: (props: Record<string, unknown>, ref: null) => ReactNode;
          type?: unknown;
        };
    const compPath = el.key !== null ? `${path}:k(${String(el.key)})` : path;
    usedPaths.add(compPath);
    let rendered: ReactNode = null;
    if (typeof fnOrWrapper === "function") {
      hookRuntime.setPath(compPath);
      rendered = fnOrWrapper(el.props);
    } else if (typeof fnOrWrapper.render === "function") {
      hookRuntime.setPath(compPath);
      rendered = fnOrWrapper.render(el.props, null);
    } else if (typeof fnOrWrapper.type === "function") {
      hookRuntime.setPath(compPath);
      rendered = (fnOrWrapper.type as (p: Record<string, unknown>) => ReactNode)(el.props);
    }
    return expandElement(rendered, compPath, usedPaths);
  }

  const children = expandElement(el.props.children as ReactNode, path, usedPaths);
  return [{ type: el.type, key: el.key ?? null, props: el.props, children }];
}

function mountHook<T>(renderHook: () => T) {
  let latest!: T;
  let renderingNow = false;
  const renderOnce = () => {
    if (renderingNow) return;
    renderingNow = true;
    hookRuntime.setRendering(true);
    try {
      for (let pass = 0; pass < 10; pass++) {
        hookRuntime.setPath("hook-root");
        hookRuntime.clearRenderFlag();
        latest = renderHook();
        if (!hookRuntime.consumeRenderFlag()) break;
      }
    } finally {
      hookRuntime.setRendering(false);
      renderingNow = false;
    }
    hookRuntime.flushEffects(["hook-root"]);
  };
  hookRuntime.setRerenderCallback(renderOnce);
  renderOnce();
  return {
    get current() {
      return latest;
    },
    rerender: () => {
      renderOnce();
    },
    flush: async () => {
      await Promise.resolve();
      await Promise.resolve();
      renderOnce();
    },
  };
}

function mountComponent<P extends Record<string, unknown>>(
  Comp: (props: P) => ReactNode,
  initialProps: P,
) {
  let props = initialProps;
  let tree: RenderedNode[] = [];
  let renderingNow = false;
  const renderTree = () => {
    if (renderingNow) return;
    renderingNow = true;
    const used = new Set<string>();
    hookRuntime.setRendering(true);
    try {
      for (let pass = 0; pass < 10; pass++) {
        hookRuntime.clearRenderFlag();
        used.clear();
        tree = expandElement(createElement(Comp, props), "comp-root", used);
        if (!hookRuntime.consumeRenderFlag()) break;
      }
    } finally {
      hookRuntime.setRendering(false);
      renderingNow = false;
    }
    hookRuntime.flushEffects(used);
  };
  hookRuntime.setRerenderCallback(renderTree);
  renderTree();

  const walk = (nodes: RenderedNode[], predicate: (n: RenderedNode) => boolean): RenderedNode[] => {
    const found: RenderedNode[] = [];
    for (const n of nodes) {
      if (predicate(n)) found.push(n);
      found.push(...walk(n.children, predicate));
    }
    return found;
  };

  return {
    get tree() {
      return tree;
    },
    rerender(nextProps: P) {
      props = nextProps;
      renderTree();
    },
    async flush() {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      renderTree();
    },
    findAll(predicate: (n: RenderedNode) => boolean) {
      return walk(tree, predicate);
    },
    find(predicate: (n: RenderedNode) => boolean) {
      const hit = walk(tree, predicate)[0];
      if (!hit) throw new Error("Node not found in rendered tree");
      return hit;
    },
    findByTestId(id: string) {
      return this.find((n) => n.props["data-testid"] === id);
    },
    findFieldInput(fieldName: string) {
      const field = this.find((n) => n.props["data-field"] === fieldName);
      const hit = walk([field], (n) => n.type === "input")[0];
      if (!hit) throw new Error(`Input not found in field ${fieldName}`);
      return hit;
    },
    text(node: RenderedNode): string {
      if (node.type === "#text") return String(node.props.nodeValue ?? "");
      return node.children.map((c) => this.text(c)).join("");
    },
  };
}

function setupDomGlobals() {
  const g = globalThis as Record<string, unknown>;
  g.window = {
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(() => true),
    innerWidth: 1280,
    innerHeight: 900,
    location: { protocol: "https:" },
  };
  g.document = {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    querySelectorAll: () => [],
    forms: [],
    activeElement: null,
  };
}

function makeSheet(): SheetDto {
  return {
    financial: {
      id: 1,
      projectId: 1,
      title: "Budget",
      templateName: null,
      projectNumber: null,
      acquisition: null,
      glGrandLivre: null,
      budgetEnvelope: null,
      budget: "10000.00",
      budgetIncludesTax: false,
      spendBy: null,
      recurrentFees: null,
      contractTimeframe: null,
      firstFiscalYear: 2026,
      horizonYears: 2,
      startMonth: 1,
      escalationRate: "0",
      flagThresholdRate: "0.9",
      costCategories: ["Software"],
      fundingSources: ["Capex"],
      currency: "$",
      rowVer: 1,
    },
    profiles: [{ id: 10, name: "Standard", rate: "0.1", steps: [] }],
    lines: [],
    transactions: [],
    documents: [],
    documentFiles: {},
    suppliers: [],
    stages: [],
  };
}

function makeLine(overrides: Partial<LineDto> = {}): LineDto {
  return {
    id: 11,
    section: "capital",
    description: "Initial line",
    costCategory: null,
    fundingSource: null,
    supplier: null,
    glAccount: null,
    taxProfileId: 10,
    isRecurrent: false,
    comments: null,
    supplierId: null,
    keyDeliverableId: null,
    wbsBudget: null,
    amounts: { 2026: "500.00", 2027: "0.00" },
    stageId: null,
    rowVer: 1,
    ...overrides,
  };
}

function makeTransaction(overrides: Partial<TransactionDto> = {}): TransactionDto {
  return {
    id: 21,
    lineId: 11,
    fiscalYear: 2026,
    date: "2026-04-01",
    reference: "INV-1",
    description: "Initial tx",
    amount: "200.00",
    taxRate: "0.1",
    kind: "actual",
    commitmentId: null,
    purchaseOrderRef: null,
    supplierId: null,
    isForecast: false,
    rowVer: 1,
    ...overrides,
  };
}

function makeRiskIssue(overrides: Partial<RiskIssueRow> = {}): RiskIssueRow {
  return {
    RiskIssueId: 31,
    ProjectId: 1,
    Description: "Risk one",
    Category: "Issue",
    DateIdentified: new Date("2026-03-01T00:00:00Z"),
    Status: "Open",
    Priority: "High",
    Impact: "Medium",
    Probability: "Medium",
    MitigationPlan: null,
    Owner: null,
    OwnerPersonId: null,
    OwnerPersonName: null,
    DueDate: null,
    VisibilityScope: "Shared",
    IssueType: null,
    RaisedBy: null,
    ReportAuthor: null,
    Severity: null,
    ImpactAnalysis: null,
    Recommendation: null,
    AffectedDeliverableId: null,
    DecisionId: 5,
    DecisionSummary: "Initial decision",
    DecisionDate: null,
    ApprovedBy: null,
    ClosureDate: null,
    FormalReportRequired: false,
    CreatedAtUtc: new Date("2026-03-01T00:00:00Z"),
    UpdatedAtUtc: null,
    RowVer: 2,
    ...overrides,
  };
}

describe("frontend reliability & fault-injection regressions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hookRuntime.resetAll();
    mocks.guardCalls.length = 0;
    mocks.guardCleanCalls.length = 0;
    mocks.currentGuardId = 0;
    setupDomGlobals();
  });

  describe("AUD-REL-C4: useDrawingSave / useWhiteboardSave / useDiagramSave", () => {
    it("resets inFlight on rejection and never lets stale queued v2 overwrite newer save(v3)", async () => {
      type Drawing = { v: string };
      let rejectFirst!: (err: Error) => void;
      const write = vi
        .fn<(d: Drawing, rv: number) => Promise<ActionResult<{ RowVer: number }>>>()
        .mockImplementationOnce(
          () =>
            new Promise((_, reject) => {
              rejectFirst = reject;
            }),
        )
        .mockResolvedValueOnce({ ok: true, data: { RowVer: 9 } });

      let snapshot: Drawing = { v: "v0" };
      const h = mountHook(() =>
        useDrawingSave<Drawing>({
          drawing: snapshot,
          initialRowVer: 1,
          maxLength: 1000,
          enabled: true,
          write,
        }),
      );

      // v1 goes in-flight; v2 queues behind v1
      const p1 = h.current.saveNow({ v: "v1" });
      await Promise.resolve();
      await h.current.saveNow({ v: "v2" });
      expect(write).toHaveBeenCalledTimes(1);

      // v1 rejects; inFlight must reset and stale queued v2 must be dropped
      rejectFirst(new Error("network drop"));
      await p1;
      await h.flush();
      expect(h.current.status).toBe("failed");

      // Subsequent save(v3) must succeed cleanly with v3 (never overwritten by stale v2!)
      snapshot = { v: "v3" };
      h.rerender();
      await h.flush();
      await h.current.saveNow({ v: "v3" });
      await h.flush();
      expect(write).toHaveBeenCalledTimes(2);
      expect(write).toHaveBeenLastCalledWith({ v: "v3" }, 1);
      expect(h.current.rowVer()).toBe(9);
      expect(h.current.status).toBe("saved");
    });

    it("delegates useWhiteboardSave and useDiagramSave cleanly through useDrawingSave", async () => {
      mocks.saveWhiteboardAction.mockResolvedValue({ ok: true, data: { RowVer: 4 } });
      mocks.saveDiagramAction.mockResolvedValue({ ok: true, data: { RowVer: 7 } });

      const stored = vi.fn();
      const problem = vi.fn();
      const empty = { elements: [], appState: {}, files: {} } as never;
      const wb = mountHook(() => useWhiteboardSave(10, 2, empty, true, stored, problem));
      await wb.current.saveNow({ elements: [{ id: "a" }], appState: {}, files: {} } as never);
      expect(mocks.saveWhiteboardAction).toHaveBeenCalledWith(
        expect.objectContaining({ whiteboardId: 10, rowVer: 2 }),
      );
      expect(wb.current.rowVer()).toBe(4);
      expect(stored).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ elements: [{ id: "a" }] }),
      );
      expect(problem).not.toHaveBeenCalled();

      hookRuntime.resetAll();
      const diag = mountHook(() => useDiagramSave(20, 3, { nodes: [], edges: [] } as never, true));
      await diag.current.saveNow({ nodes: [{ id: "n1" }], edges: [] } as never);
      expect(mocks.saveDiagramAction).toHaveBeenCalledWith(
        expect.objectContaining({ diagramId: 20, rowVer: 3 }),
      );
      expect(diag.current.rowVer()).toBe(7);
    });
  });

  describe("AUD-REL-C5: Conflict -> Reload state synchronization", () => {
    it("resets LineSheet draft fields, rowVer, and form key when Reload is clicked after 409 CONFLICT", async () => {
      mocks.updateLineAction
        .mockResolvedValueOnce({
          ok: false,
          error: { code: "CONFLICT", message: "Changed elsewhere" },
        })
        .mockResolvedValueOnce({
          ok: true,
          data: { id: 11, rowVer: 3 },
        });
      const sheet = makeSheet();
      const line1 = makeLine({ rowVer: 1, description: "Initial line" });
      const view = mountComponent(LineSheet, {
        sheet,
        line: line1,
        open: true,
        onOpenChange: vi.fn(),
        canEdit: true,
        canAddSupplier: false,
        canDelete: true,
        inUse: false,
      });

      const descInput = view.findFieldInput("description");
      (descInput.props.onChange as (e: { target: { value: string } }) => void)({
        target: { value: "My stale edit" },
      });
      await view.flush();
      expect(view.findFieldInput("description").props.value).toBe("My stale edit");

      const form = view.find((n) => n.type === "form");
      (form.props.onSubmit as (e: { preventDefault: () => void }) => void)({
        preventDefault: () => undefined,
      });
      await view.flush();
      expect(mocks.updateLineAction).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ rowVer: 1, description: "My stale edit" }),
      );

      const reloadBtn = view.find(
        (n) => n.type === "button" && view.text(n) === messages.financials.reload,
      );
      (reloadBtn.props.onClick as () => void)();
      await view.flush();
      expect(mocks.refresh).toHaveBeenCalledTimes(1);

      // Server refresh delivers rowVer 2 + other user's description
      view.rerender({
        sheet,
        line: makeLine({ rowVer: 2, description: "Other user line" }),
        open: true,
        onOpenChange: vi.fn(),
        canEdit: true,
        canAddSupplier: false,
        canDelete: true,
        inUse: false,
      });
      await view.flush();

      expect(view.findFieldInput("description").props.value).toBe("Other user line");
      (
        view.find((n) => n.type === "form").props.onSubmit as (e: {
          preventDefault: () => void;
        }) => void
      )({
        preventDefault: () => undefined,
      });
      await view.flush();
      expect(mocks.updateLineAction).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ rowVer: 2, description: "Other user line" }),
      );
    });

    it("resets TransactionSheet draft fields and rowVer when Reload is clicked after 409 CONFLICT", async () => {
      mocks.updateTransactionAction
        .mockResolvedValueOnce({
          ok: false,
          error: { code: "CONFLICT", message: "Changed elsewhere" },
        })
        .mockResolvedValueOnce({
          ok: true,
          data: { id: 21, rowVer: 3 },
        });
      const sheet = makeSheet();
      const tx1 = makeTransaction({ rowVer: 1, description: "Initial tx" });
      const view = mountComponent(TransactionSheet, {
        sheet,
        transaction: tx1,
        open: true,
        onOpenChange: vi.fn(),
        canEdit: true,
        canAddSupplier: false,
        canDelete: true,
      });

      const descInput = view.findFieldInput("description");
      (descInput.props.onChange as (e: { target: { value: string } }) => void)({
        target: { value: "Dirty tx edit" },
      });
      await view.flush();

      const form = view.find((n) => n.type === "form");
      (form.props.onSubmit as (e: { preventDefault: () => void }) => void)({
        preventDefault: () => undefined,
      });
      await view.flush();
      expect(mocks.updateTransactionAction).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ rowVer: 1, description: "Dirty tx edit" }),
      );

      const reloadBtn = view.find(
        (n) => n.type === "button" && view.text(n) === messages.financials.reload,
      );
      (reloadBtn.props.onClick as () => void)();
      await view.flush();

      view.rerender({
        sheet,
        transaction: makeTransaction({ rowVer: 2, description: "Refreshed tx" }),
        open: true,
        onOpenChange: vi.fn(),
        canEdit: true,
        canAddSupplier: false,
        canDelete: true,
      });
      await view.flush();

      expect(view.findFieldInput("description").props.value).toBe("Refreshed tx");
      (
        view.find((n) => n.type === "form").props.onSubmit as (e: {
          preventDefault: () => void;
        }) => void
      )({
        preventDefault: () => undefined,
      });
      await view.flush();
      expect(mocks.updateTransactionAction).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ rowVer: 2, description: "Refreshed tx" }),
      );
    });
  });

  describe("AUD-REL-H4: RiskIssueSheet + BoardDecisionPanel single unsaved guard", () => {
    it("registers only one useUnsavedChangesGuard and lets a single Discard close without trapping", async () => {
      const view = mountComponent(RiskIssueSheet, {
        item: makeRiskIssue(),
        isNew: false,
        projectId: 1,
        canEdit: true,
        canDelete: true,
        decisions: [
          { id: 5, label: "D-5" },
          { id: 6, label: "D-6" },
        ],
      });

      // Exactly 1 guard call per render (RiskIssueSheet only; NOT BoardDecisionPanel!)
      expect(mocks.guardCalls).toEqual([false]);
      mocks.guardCalls.length = 0;

      // Dirty the embedded BoardDecisionPanel form
      const decisionForm = view.findByTestId("board-decision-form");
      const summaryInput = view.find(
        (n) => n.type === "textarea" && n.props.name === "decisionSummary",
      );
      (summaryInput.props.onChange as (e: { target: { value: string } }) => void)({
        target: { value: "Edited decision summary" },
      });
      (decisionForm.props.onChange as (() => void) | undefined)?.();
      await view.flush();

      // Still only RiskIssueSheet owns useUnsavedChangesGuard, and latest guard call is true
      expect(mocks.guardCalls.at(-1)).toBe(true);
      mocks.guardCalls.length = 0;
      view.rerender({
        item: makeRiskIssue(),
        isNew: false,
        projectId: 1,
        canEdit: true,
        canDelete: true,
        decisions: [
          { id: 5, label: "D-5" },
          { id: 6, label: "D-6" },
        ],
      });
      // One render cycle = strictly 1 useUnsavedChangesGuard call (NOT 2!)
      expect(mocks.guardCalls).toEqual([true]);

      // Request sheet close -> single unsaved prompt opens
      const sheet = view.findByTestId("mock-sheet");
      (sheet.props.onOpenChange as (open: boolean) => void)(false);
      await view.flush();

      const confirmBtn = view.findByTestId("mock-confirm-btn");
      (confirmBtn.props.onClick as () => void)();
      await view.flush();

      expect(mocks.guardCleanCalls.length).toBeGreaterThanOrEqual(1);
      expect(mocks.replace).toHaveBeenCalled();
    });
  });

  describe("a form save that meets a double click or a lost connection", () => {
    const submitTwice = (form: { props: Record<string, unknown> }, element: object) => {
      const submit = form.props.onSubmit as (e: object) => void;
      const event = { preventDefault: () => undefined, currentTarget: element };
      submit(event);
      submit(event);
    };

    it("sends one save for two clicks, keeps the form on failure and can save again", async () => {
      mocks.updateRiskIssueAction.mockRejectedValue(new TypeError("Failed to fetch"));
      const view = mountComponent(RiskIssueSheet, {
        item: makeRiskIssue(),
        isNew: false,
        projectId: 1,
        canEdit: true,
        canDelete: true,
        decisions: [],
      });
      const form = () => view.find((n) => n.type === "form" && "onSubmit" in n.props);
      class SentForm extends Map<string, string> {
        constructor() {
          super([
            ["riskIssueId", "1"],
            ["projectId", "1"],
            ["rowVer", "1"],
            ["category", "Risk"],
            ["description", "Late"],
          ]);
        }
      }
      vi.stubGlobal("FormData", SentForm);
      submitTwice(form(), {});
      await view.flush();
      expect(mocks.updateRiskIssueAction).toHaveBeenCalledTimes(1);
      expect(mocks.replace).not.toHaveBeenCalled();
      submitTwice(form(), {});
      await view.flush();
      expect(mocks.updateRiskIssueAction).toHaveBeenCalledTimes(2);
      vi.unstubAllGlobals();
    });
  });

  describe("AUD-REL-H10 / AUD-REL-L4: usePageDraft & NotePopover", () => {
    it("keeps draft dirty when mid-flight edit occurs before markSaved(rowVer, savedRev)", async () => {
      const page: NoteTabRow = {
        NoteTabId: 1,
        NoteId: 1,
        NoteSectionId: null,
        ProjectId: 1,
        Title: "Page 1",
        Content: null,
        LayoutJson: null,
        StatusKey: "draft",
        SortOrder: 1,
        CreatedAtUtc: new Date("2026-03-01T00:00:00Z"),
        UpdatedAtUtc: null,
        RowVer: 3,
      };
      const h = mountHook(() => usePageDraft(page));

      h.current.setTitle("First");
      await h.flush();
      const rev1 = h.current.draft.rev;
      expect(h.current.draft.dirty).toBe(true);

      // Concurrent edit while save #1 is in-flight
      h.current.setStatus("approved");
      await h.flush();
      const rev2 = h.current.draft.rev;
      expect(rev2).toBeGreaterThan(rev1);

      // Save #1 finishes: rowVer advances, but dirty stays true because rev2 > rev1!
      h.current.markSaved(4, rev1);
      await h.flush();
      expect(h.current.draft.rowVer).toBe(4);
      expect(h.current.draft.dirty).toBe(true);

      // Save #2 finishes at latest rev -> dirty clears
      h.current.markSaved(5, rev2);
      await h.flush();
      expect(h.current.draft.rowVer).toBe(5);
      expect(h.current.draft.dirty).toBe(false);
    });

    it("retains saved text in NotePopover after close even before parent value prop refreshes", async () => {
      const onSave = vi.fn().mockResolvedValue(true);
      const view = mountComponent(NotePopover, {
        label: "Plan note",
        value: "Original",
        maxLength: 500,
        onSave,
        testId: "plan-note",
        children: "Note",
      });

      const trigger = view.findByTestId("plan-note");
      expect(trigger).toBeTruthy();
      const hookRectEl = {
        getBoundingClientRect: () => ({
          left: 20,
          top: 20,
          bottom: 50,
          right: 80,
          width: 60,
          height: 30,
        }),
      };
      const btnRef = trigger.props.ref as { current: unknown };
      btnRef.current = hookRectEl;

      (trigger.props.onClick as () => void)();
      await view.flush();

      const textarea = view.find((n) => n.type === "textarea");
      expect(textarea.props.value).toBe("Original");
      (textarea.props.onChange as (e: { target: { value: string } }) => void)({
        target: { value: "Saved text" },
      });
      await view.flush();

      // Close popover via trigger toggle -> triggers flush() & sets position=null while value prop is still "Original"
      (view.findByTestId("plan-note").props.onClick as () => void)();
      await view.flush();
      expect(onSave).toHaveBeenCalledWith("Saved text");

      // Re-open while parent prop `value` is STILL "Original"
      (view.findByTestId("plan-note").props.onClick as () => void)();
      await view.flush();
      expect(view.find((n) => n.type === "textarea").props.value).toBe("Saved text");
    });
  });

  describe("AUD-REL-H8: useSwimLanes atomic moveCards & undo cleanup", () => {
    const reqItem = (id: number, x: number, y: number): CanvasItem => ({
      Kind: "Requirement",
      ItemId: id,
      Ref: `REQ-${id}`,
      Type: "FR",
      Title: `Req ${id}`,
      Summary: null,
      Status: null,
      ParentId: null,
      OnCanvas: true,
      X: x,
      Y: y,
      IsCollapsed: false,
    });
    const items: CanvasItem[] = [reqItem(1, 100, 40), reqItem(2, 100, 300), reqItem(3, 350, 300)];
    const links: CanvasLink[] = [
      {
        UpstreamKind: "Requirement",
        UpstreamId: 2,
        DownstreamId: 3,
        LinkStatus: "Active",
        RowVer: 1,
      },
    ];
    const initialLanes = computeLanes(items, links);
    const bands = laneBands(initialLanes, items);
    const laneWith2 = initialLanes.assignment["Requirement:2"]!;
    const targetBand = bands.find((b) => b.cluster === laneWith2)!;
    const dropY = targetBand.top + 10;

    it("rolls back lanes and nodes.move AND forgets Undo step when setCanvasLanesAction fails", async () => {
      mocks.setCanvasLanesAction.mockResolvedValueOnce({
        ok: false,
        error: { code: "CONFLICT", message: "Stale" },
      });
      const nodeMove = vi.fn().mockResolvedValue(true);
      const placeAll = vi.fn().mockResolvedValue(true);

      const h = mountHook(() => {
        const undo = useCanvasUndo();
        const swim = useSwimLanes(1, 5, initialLanes, items, links, undo.remember, {
          move: nodeMove,
          placeAll,
        });
        return { undo, swim };
      });

      const handled = h.current.swim.moveCards([{ id: "Requirement:1", x: 120, y: dropY }]);
      expect(handled).toBe(true);
      await h.flush();
      await new Promise((r) => setTimeout(r, 0));
      await h.flush();

      // Lanes & position rolled back and Undo stack was forgotten!
      expect(h.current.swim.lanes?.assignment["Requirement:1"]).toBe("unlinked");
      expect(nodeMove).toHaveBeenCalledWith([{ id: "Requirement:1", x: 100, y: 40 }], false);
      expect(h.current.undo.canUndo(() => true)).toBe(false);
    });

    it("aborts lane persistence and drops Undo step when nodes.move resolves false", async () => {
      const nodeMove = vi.fn().mockResolvedValueOnce(false);
      const placeAll = vi.fn().mockResolvedValue(true);

      const h = mountHook(() => {
        const undo = useCanvasUndo();
        const swim = useSwimLanes(1, 5, initialLanes, items, links, undo.remember, {
          move: nodeMove,
          placeAll,
        });
        return { undo, swim };
      });

      h.current.swim.moveCards([{ id: "Requirement:1", x: 120, y: dropY }]);
      await h.flush();
      await new Promise((r) => setTimeout(r, 0));
      await h.flush();

      expect(mocks.setCanvasLanesAction).not.toHaveBeenCalled();
      expect(h.current.swim.lanes?.assignment["Requirement:1"]).toBe("unlinked");
      expect(h.current.undo.canUndo(() => true)).toBe(false);
    });

    it("drops Undo step via forget when leave or rename fails", async () => {
      mocks.setCanvasLanesAction.mockResolvedValue({
        ok: false,
        error: { code: "INTERNAL", message: "Fail" },
      });
      const h = mountHook(() => {
        const undo = useCanvasUndo();
        const swim = useSwimLanes(1, 5, initialLanes, items, links, undo.remember, {
          move: vi.fn(),
          placeAll: vi.fn(),
        });
        return { undo, swim };
      });

      const laneNameBefore = initialLanes.lanes[0]!.name;
      h.current.swim.rename(initialLanes.lanes[0]!.id, "Renamed");
      await h.flush();
      await new Promise((r) => setTimeout(r, 0));
      await h.flush();
      expect(h.current.swim.lanes?.lanes[0]?.name).toBe(laneNameBefore);
      expect(h.current.undo.canUndo(() => true)).toBe(false);

      h.current.swim.leave();
      await h.flush();
      await new Promise((r) => setTimeout(r, 0));
      await h.flush();
      expect(h.current.swim.lanes).not.toBeNull();
      expect(h.current.undo.canUndo(() => true)).toBe(false);
    });
  });

  describe("AUD-REL-H7: RecordSaves race safety", () => {
    it("marks removed synchronously and auto-merges non-clashing CONFLICT partial updates", async () => {
      const baseNote: PageNoteItem = {
        pageNoteId: 1,
        moduleKey: "requirements",
        projectId: 1,
        entityId: null,
        subEntityId: null,
        anchorKind: "page",
        anchorKey: null,
        anchorLabel: "Requirements",
        body: "Old",
        color: "yellow",
        posX: 10,
        posY: 20,
        isHidden: false,
        href: "/projects/1/requirements",
        createdBy: 1,
        createdAtUtc: "2026-03-01T00:00:00Z",
        updatedAtUtc: "2026-03-01T00:00:00Z",
        rowVer: 1,
      };
      const saves = new RecordSaves<PageNoteItem>((n) => n.pageNoteId);

      // Non-clashing posX save encounters server rowVer 2 (color changed elsewhere) -> retries on top
      const send = vi
        .fn()
        .mockResolvedValueOnce({ ok: false, error: { code: "CONFLICT", message: "Stale" } })
        .mockResolvedValueOnce({
          ok: true,
          data: { ...baseNote, color: "sky", posX: 150, rowVer: 3 },
        });
      const res = await saves.change(baseNote, {
        send,
        reread: async () => ({ ok: true, data: { ...baseNote, color: "sky", rowVer: 2 } }),
        clashes: (base, fresh) => changedElsewhere(base, fresh, { posX: 150 }),
      });
      expect(res.ok).toBe(true);
      expect(send).toHaveBeenNthCalledWith(2, expect.objectContaining({ color: "sky", rowVer: 2 }));

      // Synchronous removed flag prevents queued hide after empty-text delete
      const delPromise = saves.remove(baseNote, {
        send: async () => ({ ok: true, data: undefined }),
        reread: async () => ({ ok: true, data: baseNote }),
        clashes: () => false,
      });
      expect(saves.removedRecord(baseNote)).toBe(true);
      await delPromise;
      expect(saves.removedRecord(baseNote)).toBe(true);
    });
  });
});
