export type EzeComponent = () => Node;

export function createRoot(container: Element | null) {
  if (!container) {
    throw new Error("Root element not found.");
  }

  return {
    render(component: EzeComponent) {
      container.replaceChildren(component());
    },
  };
}

export function h(
  tag: keyof HTMLElementTagNameMap,
  props: Record<string, unknown> = {},
  ...children: Array<Node | string>
) {
  const element = document.createElement(tag);

  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === "className") {
      element.className = String(value);
    } else if (key.startsWith("on") && typeof value === "function") {
      element.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    } else {
      element.setAttribute(key, String(value));
    }
  }

  for (const child of children) {
    element.append(child);
  }

  return element;
}

export function Fragment(...children: Array<Node | string>) {
  const fragment = document.createDocumentFragment();
  fragment.append(...children);
  return fragment;
}
