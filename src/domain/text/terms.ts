const MAX_TERMS = 8;
const MIN_TERM_CHARS = 2;
const MAX_TERM_CHARS = 30;
const MAX_INPUT_CHARS = 2000;

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'not', 'no', 'of', 'to', 'in', 'on', 'at', 'for', 'with', 'without',
  'after', 'before', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'it', 'its', 'this', 'that',
  'these', 'those', 'when', 'while', 'from', 'by', 'as', 'if', 'but', 'so', 'we', 'our', 'us', 'you',
  'your', 'my', 'me', 'i', 'they', 'their', 'can', 'cannot', 'cant', 'could', 'will', 'would', 'has',
  'have', 'had', 'do', 'does', 'did', 'into', 'please', 'also', 'than', 'then', 'there',
  'all', 'any', 'some', 'now', 'just', 'get', 'gets', 'getting', 'got',
]);

/** Lowercase, keep only [a-z0-9 -], collapse spaces, trim hyphens and spaces. */
function normalise(s: string): string {
  return s
    .slice(0, MAX_INPUT_CHARS)
    .toLowerCase()
    .replace(/[^a-z0-9 -]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s-]+|[\s-]+$/g, '');
}

/** Drops stop words at both ends of a phrase ("or project x" becomes "project x"). */
function trimStopWords(phrase: string): string {
  const words = phrase.split(' ').filter((w) => w !== '');
  while (words.length > 0 && STOP_WORDS.has(words[0])) words.shift();
  while (words.length > 0 && STOP_WORDS.has(words[words.length - 1])) words.pop();
  return words.join(' ');
}

function acceptable(term: string): boolean {
  return term.length >= MIN_TERM_CHARS && term.length <= MAX_TERM_CHARS && /[a-z0-9]/.test(term);
}

/**
 * Search terms for the candidate search: bug-summary words first, then the agent's comma-separated
 * words or phrases. Output matches /^[a-z0-9][a-z0-9 -]*$/, so quotes, backslashes and JQL
 * operator characters cannot appear.
 */
export function extractSearchTerms(bugSummary: string, agentTerms: string | undefined): string[] {
  const out: string[] = [];
  const add = (term: string): void => {
    if (out.length < MAX_TERMS && acceptable(term) && !out.includes(term)) out.push(term);
  };
  if (typeof bugSummary === 'string') {
    for (const word of normalise(bugSummary).split(' ')) {
      const w = word.replace(/^-+|-+$/g, '');
      if (!STOP_WORDS.has(w)) add(w);
    }
  }
  if (typeof agentTerms === 'string') {
    for (const phrase of agentTerms.slice(0, MAX_INPUT_CHARS).split(',')) {
      add(trimStopWords(normalise(phrase)));
    }
  }
  return out;
}
