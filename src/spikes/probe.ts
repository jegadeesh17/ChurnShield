/**
 * Temporary developer probes for platform spikes. Returns only status codes,
 * field names and counts, never raw customer text. Removed before M1 ends.
 */
export async function runProbe(name: string, issueKey: string): Promise<string> {
  switch (name) {
    case 'ping':
      return 'ok';
    default:
      return `unknown probe (issue ${issueKey})`;
  }
}
