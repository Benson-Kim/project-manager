import type { SvgElement } from "@/lib/markup/drawing";

/** An attribute's name as React takes it on an SVG element: `stroke-width` as `strokeWidth`. */
const reactName = (name: string) =>
  name.startsWith("aria-") || name.startsWith("data-")
    ? name
    : name.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase());

/** A drawing's picture as elements (drawingSvg builds it from the checked marks alone). */
export function SvgTree({ node }: { node: SvgElement }) {
  const Tag = node.tag;
  const props: Record<string, string> = {};
  for (const [name, value] of Object.entries(node.attrs))
    if (name !== "xmlns") props[reactName(name)] = value;
  return (
    <Tag {...props}>
      {node.children.map((child, i) =>
        typeof child === "string" ? child : <SvgTree key={i} node={child} />,
      )}
    </Tag>
  );
}
