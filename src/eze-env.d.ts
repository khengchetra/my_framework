declare module "*.eze" {
  import type { EzeComponent } from "./eze.js";
  const component: EzeComponent;
  export default component;
}

declare const h: (
  type: string | ((props?: Record<string, unknown>) => unknown),
  props: Record<string, unknown> | null,
  ...children: unknown[]
) => { type: unknown; props: Record<string, unknown>; children: unknown[] };

declare const Fragment: (props: { children?: unknown }) => unknown;

declare namespace JSX {
  interface Element {
    type: unknown;
    props: Record<string, unknown>;
    children: unknown[];
  }
  interface IntrinsicElements {
    [elem: string]: Record<string, unknown>;
  }
  interface ElementChildrenAttribute {
    children: unknown;
  }
}
