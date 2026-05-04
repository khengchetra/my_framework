export type EzeChild =
  | EzeNode
  | string
  | number
  | boolean
  | null
  | undefined
  | EzeChild[];

export interface EzeNode {
  type: string | EzeComponent;
  props: Record<string, unknown>;
  children: EzeChild[];
}

export type EzeComponent = (
  props?: Record<string, unknown>,
) => EzeChild | Promise<EzeChild>;

const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

export function h(
  type: string | EzeComponent,
  props: Record<string, unknown> | null,
  ...children: EzeChild[]
): EzeNode {
  return {
    type,
    props: props ?? {},
    children,
  };
}

export function Fragment(props: { children?: EzeChild }): EzeChild {
  return props.children;
}

export async function renderToHtml(node: EzeChild): Promise<string> {
  if (Array.isArray(node)) {
    const parts = await Promise.all(node.map((child) => renderToHtml(child)));
    return parts.join("");
  }
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") {
    return escapeHtml(String(node));
  }
  if (typeof node.type === "function") {
    return renderToHtml(await node.type({ ...node.props, children: node.children }));
  }

  const attrs = renderAttrs(node.props);
  const children = await renderToHtml(node.children);
  if (VOID_TAGS.has(node.type)) return `<${node.type}${attrs}>`;
  return `<${node.type}${attrs}>${children}</${node.type}>`;
}

function renderAttrs(props: Record<string, unknown>): string {
  const attrs: string[] = [];
  for (const [rawName, value] of Object.entries(props)) {
    if (rawName === "children" || value == null || value === false) continue;
    const name = rawName === "className" ? "class" : rawName;
    if (value === true) {
      attrs.push(name);
      continue;
    }
    attrs.push(`${name}="${escapeAttr(String(value))}"`);
  }
  return attrs.length > 0 ? " " + attrs.join(" ") : "";
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeAttr(value: string): string {
  return escapeHtml(value).replace(/"/g, "&quot;");
}
