import { isIP, isIPv4, SocketAddress } from 'node:net';
import { AuthError } from './service';

const SOURCE_CAPACITY = 24;
const GLOBAL_CAPACITY = 36;
const MAX_CONCURRENT = 2;
const REFILL_PER_SOURCE_MS = 3000;
const REFILL_GLOBAL_MS = 1000;
const SOURCE_IDLE_MS = SOURCE_CAPACITY * REFILL_PER_SOURCE_MS;

type Bucket = { remaining: number; updatedAt: number };

function available(bucket: Bucket | undefined, capacity: number, refillMs: number, now: number) {
 return bucket ? Math.min(capacity, bucket.remaining + (now - bucket.updatedAt) / refillMs) : capacity;
}

export function loginSource(headers: Headers, onRender = process.env.RENDER === 'true') {
 // Render's public ingress sets the Cloudflare client address. Other deployments
 // share a bucket unless they have a trusted ingress integration of their own.
 const address = onRender ? headers.get('cf-connecting-ip')?.trim() : undefined;
 if (!address || address.length > 64 || address.includes('%')) return 'shared';
 const family = isIP(address);
 if (family === 4) return address;
 if (family !== 6) return 'shared';

 const canonical = new SocketAddress({ address, family: 'ipv6' }).address;
 const mapped = canonical.startsWith('::ffff:') ? canonical.slice(7) : '';
 if (isIPv4(mapped)) return mapped;
 const [start, end] = canonical.split('::');
 const prefix = start ? start.split(':') : [];
 if (end !== undefined) {
  const suffix = end ? end.split(':') : [];
  prefix.push(...Array<string>(8 - prefix.length - suffix.length).fill('0'), ...suffix);
 }
 return `${prefix.slice(0, 4).join(':')}::/64`;
}

export class LoginRateLimit {
 private global?: Bucket;
 private readonly sources = new Map<string, Bucket>();
 private nextCleanup = 0;
 private inFlight = 0;

 constructor(private readonly clock = () => performance.now()) {}

 async run<T>(source: string, operation: () => Promise<T>): Promise<T> {
  const now = this.clock();
  if (now >= this.nextCleanup) {
   for (const [key, bucket] of this.sources) {
    if (now - bucket.updatedAt >= SOURCE_IDLE_MS) this.sources.delete(key);
   }
   this.nextCleanup = now + SOURCE_IDLE_MS;
  }
  const global = available(this.global, GLOBAL_CAPACITY, REFILL_GLOBAL_MS, now);
  const local = available(this.sources.get(source), SOURCE_CAPACITY, REFILL_PER_SOURCE_MS, now);
  if (this.inFlight >= MAX_CONCURRENT || global < 1 || local < 1) {
   throw new AuthError(429, 'ログインが混み合っています。少し待ってから再試行してください');
  }

  this.global = { remaining: global - 1, updatedAt: now };
  this.sources.set(source, { remaining: local - 1, updatedAt: now });
  this.inFlight++;
  try {
   return await operation();
  } finally {
   this.inFlight--;
  }
 }
}

export const loginRateLimit = new LoginRateLimit();
