import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, relative, resolve, sep } from 'node:path';

export const ROOT = resolve(__dirname, '..', '..');
const SRC = join(ROOT, 'src');

export interface SourceFile {
  /** Repo-relative path with forward slashes, e.g. `src/domain/impact/score.ts`. */
  path: string;
  text: string;
  /** Source text with comments removed. */
  code: string;
  /** Raw import and re-export specifiers, in file order. */
  specifiers: string[];
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (/\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

export function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}

export function importSpecifiers(text: string): string[] {
  const found: string[] = [];
  const patterns = [
    /\b(?:import|export)\s[^;]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) found.push(match[1]);
  }
  return found;
}

export function listSourceFiles(): SourceFile[] {
  return walk(SRC)
    .map((full) => {
      const text = readFileSync(full, 'utf8');
      const code = stripComments(text);
      return {
        path: relative(ROOT, full).split(sep).join('/'),
        text,
        code,
        specifiers: importSpecifiers(code),
      };
    })
    .sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Repo-relative path (no extension) a relative specifier points at, or null for a package.
 */
export function resolveSpecifier(from: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const resolved = normalize(join(dirname(from), specifier));
  return resolved.split(sep).join('/');
}

/** True when `target` (extension-less, repo-relative) is `base` or lives under it. */
export function isUnder(target: string, base: string): boolean {
  const stem = base.replace(/\.tsx?$/, '');
  return target === stem || target.startsWith(`${stem}/`);
}

/** Files that import `target` (a repo-relative file or folder path). */
export function importersOf(files: readonly SourceFile[], target: string): string[] {
  return files
    .filter((file) =>
      file.specifiers.some((spec) => {
        const resolved = resolveSpecifier(file.path, spec);
        return resolved !== null && isUnder(resolved, target);
      }),
    )
    .map((file) => file.path);
}

/** The text of each call `name(...)`, including nested parentheses. */
export function callArguments(code: string, name: string): string[] {
  const calls: string[] = [];
  const opener = new RegExp(`\\b${name}\\s*\\(`, 'g');
  for (const match of code.matchAll(opener)) {
    let depth = 1;
    let i = (match.index ?? 0) + match[0].length;
    const start = i;
    while (i < code.length && depth > 0) {
      if (code[i] === '(') depth += 1;
      else if (code[i] === ')') depth -= 1;
      i += 1;
    }
    calls.push(code.slice(start, i - 1));
  }
  return calls;
}

export interface CatchBlock {
  /** Name of the catch parameter, or null for `catch {` and for a destructured parameter. */
  param: string | null;
  /** Text between the braces of the catch body. */
  body: string;
}

/** Index just past the `}` that closes the `{` at `open`, skipping string literals; -1 when unbalanced. */
function closingBrace(code: string, open: number): number {
  let depth = 0;
  for (let i = open; i < code.length; i += 1) {
    const ch = code[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      i += 1;
      while (i < code.length && code[i] !== ch) i += code[i] === '\\' ? 2 : 1;
    } else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

/** Every `catch` block in comment-free source, in file order. A promise `.catch(handler)` is not a block. */
export function catchBlocks(code: string): CatchBlock[] {
  const blocks: CatchBlock[] = [];
  for (const match of code.matchAll(/(?<![.\w$])catch\s*(?:\(([^)]*)\))?\s*\{/g)) {
    const open = (match.index ?? 0) + match[0].length - 1;
    const end = closingBrace(code, open);
    const declared = match[1]?.trim().match(/^[A-Za-z_$][\w$]*/)?.[0] ?? null;
    blocks.push({ param: declared, body: end === -1 ? code.slice(open + 1) : code.slice(open + 1, end - 1) });
  }
  return blocks;
}
