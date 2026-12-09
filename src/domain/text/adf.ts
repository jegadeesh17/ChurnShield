const MAX_DEPTH = 40;

const BLOCK_NODES = new Set([
  'paragraph', 'heading', 'blockquote', 'codeBlock', 'rule', 'panel', 'bulletList', 'orderedList',
  'listItem', 'table', 'tableRow', 'tableHeader', 'tableCell', 'mediaSingle', 'mediaGroup', 'expand',
  'decisionList', 'decisionItem', 'taskList', 'taskItem',
]);

interface AdfNode {
  type?: unknown;
  text?: unknown;
  content?: unknown;
}

function walk(node: unknown, out: string[], depth: number): void {
  if (depth > MAX_DEPTH || node === null || typeof node !== 'object') return;
  const n = node as AdfNode;
  if (n.type === 'text') {
    if (typeof n.text === 'string') out.push(n.text);
    return;
  }
  if (n.type === 'hardBreak') {
    out.push('\n');
    return;
  }
  if (Array.isArray(n.content)) {
    for (const child of n.content) walk(child, out, depth + 1);
  }
  if (typeof n.type === 'string' && BLOCK_NODES.has(n.type) && out.length > 0 && !out[out.length - 1].endsWith('\n')) out.push('\n');
}

/** Plain text of an Atlassian Document Format value. Never throws; unknown nodes contribute their children's text. */
export function adfToPlainText(adf: unknown): string {
  if (typeof adf === 'string') return adf;
  try {
    const out: string[] = [];
    walk(adf, out, 0);
    return out
      .join('')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  } catch {
    return '';
  }
}
