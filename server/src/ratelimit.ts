/** Token-bucket rate limits, keyed by socket id or IP address. */
export class RateLimiter {
  private buckets = new Map<string, { tokens: number; at: number }>();

  /** Allows `limit` events per `perMs`, refilling smoothly. */
  constructor(private limit: number, private perMs: number) {}

  take(key: string, now = Date.now()): boolean {
    const b = this.buckets.get(key) ?? { tokens: this.limit, at: now };
    b.tokens = Math.min(this.limit, b.tokens + ((now - b.at) * this.limit) / this.perMs);
    b.at = now;
    if (b.tokens < 1) {
      this.buckets.set(key, b);
      return false;
    }
    b.tokens -= 1;
    this.buckets.set(key, b);
    return true;
  }

  /** Drops buckets that have refilled completely, to keep memory bounded. */
  sweep(now = Date.now()): void {
    for (const [k, b] of this.buckets) if (now - b.at >= this.perMs) this.buckets.delete(k);
  }
}
