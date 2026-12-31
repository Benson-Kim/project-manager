import { beforeEach, describe, expect, it, vi } from "vitest";
import { Combobox, type ComboboxProps } from "../form/combobox";

const runtime = vi.hoisted(() => {
  const state = {
    slots: [] as unknown[],
    index: 0,
    dirty: false,
    effects: [] as (() => void)[],
  };
  const slot = <T>(initial: () => T) => {
    const at = state.index++;
    if (!(at in state.slots)) state.slots[at] = initial();
    return { at, value: state.slots[at] as T };
  };
  const changed = (before: unknown[] | undefined, after: unknown[]) =>
    !before || after.some((value, i) => !Object.is(value, before[i]));
  return {
    state,
    hooks: {
      useId: () => "list",
      useRef: <T>(initial: T) => slot(() => ({ current: initial })).value,
      useState: <T>(initial: T) => {
        const { at, value } = slot(() => initial);
        const set = (next: T | ((current: T) => T)) => {
          const current = state.slots[at] as T;
          const resolved = typeof next === "function" ? (next as (c: T) => T)(current) : next;
          if (!Object.is(current, resolved)) state.dirty = true;
          state.slots[at] = resolved;
        };
        return [value, set];
      },
      useMemo: <T>(make: () => T) => make(),
      useCallback: <T>(callback: T) => callback,
      useEffect: (create: () => void | (() => void), deps: unknown[]) => {
        const { value } = slot(() => ({}) as { deps?: unknown[]; cleanup?: () => void });
        if (!changed(value.deps, deps)) return;
        value.deps = deps;
        state.effects.push(() => {
          value.cleanup?.();
          value.cleanup = create() || undefined;
        });
      },
    },
  };
});

vi.mock("react", async (actual) => ({ ...(await actual<object>()), ...runtime.hooks }));
vi.mock("../popover-placement", () => ({ usePopoverPlacement: () => undefined }));
vi.mock("../form/field", () => ({ useFieldAria: () => ({}) }));
vi.mock("../form/close-after-blur", () => ({
  closeAfterBlur: (_field: unknown, close: () => void) => close(),
}));

type Props = {
  [key: string]: unknown;
  role?: string;
  name?: string;
  value?: unknown;
  children?: unknown;
  ref: { current: unknown };
  onChange: (event: unknown) => void;
  onKeyDown: (event: unknown) => void;
  onBlur: (event: unknown) => void;
  onMouseDown: (event: unknown) => void;
};
type Node = { type: unknown; props: Props };

function find(node: unknown, matches: (element: Node) => boolean): Node[] {
  if (Array.isArray(node)) return node.flatMap((child) => find(child, matches));
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as Node;
  return [...(matches(element) ? [element] : []), ...find(element.props.children, matches)];
}

function mount(props: Partial<ComboboxProps>) {
  const holds = new Set<(event: unknown) => void>();
  const form = {
    addEventListener: (_: string, listener: (event: unknown) => void) => holds.add(listener),
    removeEventListener: (_: string, listener: (event: unknown) => void) => holds.delete(listener),
  };
  let tree: unknown;
  const render = () => {
    do {
      runtime.state.index = 0;
      runtime.state.dirty = false;
      tree = Combobox({ options: [], ...props });
    } while (runtime.state.dirty);
    const input = find(tree, (e) => e.props.role === "combobox")[0]!;
    input.props.ref.current = { form, focus: () => undefined };
    runtime.state.effects.splice(0).forEach((run) => run());
  };
  const input = () => find(tree, (e) => e.props.role === "combobox")[0]!;
  const act = (run: () => void) => {
    run();
    render();
  };
  const event = (extra: object = {}) => ({
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    stopImmediatePropagation: vi.fn(),
    ...extra,
  });
  render();
  return {
    type: (value: string) => act(() => input().props.onChange({ target: { value } })),
    key: (key: string) => {
      const pressed = event({ key });
      act(() => input().props.onKeyDown(pressed));
      return pressed;
    },
    blur: () => act(() => input().props.onBlur({ currentTarget: {} })),
    click: (label: string) =>
      act(() =>
        find(
          tree,
          (e) => e.props.role === "option" && e.props.children === label,
        )[0]!.props.onMouseDown(event()),
      ),
    submit: () => {
      const submitted = event();
      act(() => holds.forEach((listener) => listener(submitted)));
      return submitted;
    },
    text: () => input().props.value as string,
    open: () => input().props["aria-expanded"] as boolean,
    hidden: (name: string) => find(tree, (e) => e.props.name === name)[0]!.props.value as string,
  };
}

const people = [
  { value: "1", label: "Annabel Lee", name: "Annabel Lee" },
  { value: "2", label: "Sam Roe (1)", name: "Sam Roe" },
  { value: "3", label: "Sam Roe (2)", name: "Sam Roe" },
];
const box = (extra: Partial<ComboboxProps> = {}) => {
  const onCommit = vi.fn();
  const view = mount({
    options: people,
    name: "personId",
    freeTextName: "person",
    keepTyped: true,
    ambiguousNote: "Two people have that name.",
    onCommit,
    ...extra,
  });
  return { ...view, onCommit };
};

describe("a picker that also takes a typed name", () => {
  beforeEach(() => {
    runtime.state.slots.length = 0;
    runtime.state.effects.length = 0;
  });

  it("keeps on Enter a typed name that only starts an option", () => {
    const view = box();
    view.type("Anna");
    view.key("Enter");
    expect(view.onCommit.mock.calls).toEqual([["Anna", null, "enter"]]);
    expect([view.hidden("personId"), view.hidden("person")]).toEqual(["", "Anna"]);
  });

  it("picks on Enter once the arrows chose an option", () => {
    const view = box();
    view.type("Anna");
    view.key("ArrowDown");
    view.key("ArrowUp");
    view.key("Enter");
    expect(view.onCommit.mock.calls).toEqual([["Annabel Lee", people[0], "pick"]]);
    expect([view.hidden("personId"), view.hidden("person")]).toEqual(["1", ""]);
  });

  it("drops the person's id when their name is typed over", () => {
    const view = box({ defaultValue: "1" });
    expect(view.hidden("personId")).toBe("1");
    view.type("Annabel L");
    expect([view.hidden("personId"), view.hidden("person")]).toEqual(["", "Annabel L"]);
  });

  it("waits for a pick between two people of one name", () => {
    const view = box();
    view.type("sam  roe");
    view.key("Enter");
    view.blur();
    expect(view.onCommit).not.toHaveBeenCalled();
    expect(view.open()).toBe(true);
    const submitted = view.submit();
    expect(submitted.preventDefault).toHaveBeenCalled();
    expect(submitted.stopImmediatePropagation).toHaveBeenCalled();

    view.click("Sam Roe (2)");
    expect(view.onCommit.mock.calls).toEqual([["Sam Roe", people[2], "pick"]]);
    expect(view.submit().preventDefault).not.toHaveBeenCalled();
  });

  it("goes back to what it started with on Escape", () => {
    const onEscape = vi.fn();
    const view = box({ defaultValue: "1", onEscape });
    view.type("Someone else");
    view.key("Escape");
    view.key("Escape");
    expect(view.text()).toBe("Annabel Lee");
    expect(view.hidden("personId")).toBe("1");
    expect(onEscape).toHaveBeenCalledTimes(1);
  });

  it("commits a pick once, though the box is left afterwards", () => {
    const view = box();
    view.type("Annabel");
    view.click("Annabel Lee");
    view.blur();
    expect(view.onCommit).toHaveBeenCalledTimes(1);
  });
});
