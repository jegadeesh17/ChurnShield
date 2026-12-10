import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

/** Stand-ins for the Forge UI Kit components: each renders a plain element named after the component. */
const host =
  (tag: string) =>
  ({ children, ...props }: { children?: React.ReactNode } & Record<string, unknown>) =>
    React.createElement(tag, props, children);

let rendered: React.ReactElement | null = null;

export const forgeReactStub = {
  default: {
    render: (element: React.ReactElement) => {
      rendered = element;
    },
  },
  Button: host('button'),
  CodeBlock: host('codeblock'),
  Heading: host('heading'),
  Inline: host('group'),
  Label: host('label'),
  SectionMessage: host('notice'),
  Select: host('select'),
  Spinner: host('spinner'),
  Stack: host('group'),
  Text: host('text'),
};

/** The element a page file passed to `ForgeReconciler.render` when it was imported. */
export function renderedPage(): React.ReactElement {
  if (rendered === null) throw new Error('The page did not call ForgeReconciler.render');
  return rendered;
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Renders an element and lets the effects and promises it starts settle. */
export async function mount(element: React.ReactElement): Promise<ReactTestRenderer> {
  let renderer: ReactTestRenderer | undefined;
  await act(async () => {
    renderer = create(element);
  });
  await settle();
  return renderer as ReactTestRenderer;
}

/** Lets pending promises and state updates finish. */
export async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

export function textOf(node: ReactTestInstance | string): string {
  if (typeof node === 'string') return node;
  return node.children.map(textOf).join('');
}

export const byTag = (renderer: ReactTestRenderer, tag: string): ReactTestInstance[] =>
  renderer.root.findAll((n) => n.type === tag);

export const textsOf = (renderer: ReactTestRenderer): string[] => byTag(renderer, 'text').map(textOf);

export const buttonLabelled = (renderer: ReactTestRenderer, label: string): ReactTestInstance | undefined =>
  byTag(renderer, 'button').find((b) => textOf(b) === label);

/** Presses a button the way a click would, inside act so the state updates are applied. */
export async function press(button: ReactTestInstance | undefined): Promise<void> {
  if (!button) throw new Error('No such button');
  await act(async () => {
    (button.props.onClick as () => void)();
  });
  await settle();
}
