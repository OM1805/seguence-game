/** Structured one-line JSON logs. Never log tokens, hands or chat text. */
export function log(event: string, data: Record<string, unknown> = {}): void {
  if (process.env.LOG_SILENT === '1') return;
  process.stdout.write(JSON.stringify({ t: new Date().toISOString(), event, ...data }) + '\n');
}
