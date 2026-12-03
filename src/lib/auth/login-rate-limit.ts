import { isIP } from 'node:net';

const WINDOW_MS = 60_000;
const GLOBAL_LIMIT = 60;
const SOURCE_LIMIT = 20;

export function createLoginRateLimiter(clock: () => number = Date.now) {
 const sources = new Map<string, number>();
 let expiresAt = 0;
 let total = 0;

 return (source: string | undefined): number => {
  const now = clock();
  if (now >= expiresAt) {
   expiresAt = now + WINDOW_MS;
   total = 0;
   sources.clear();
  }
  const count = source ? sources.get(source) ?? 0 : 0;
  if (total >= GLOBAL_LIMIT || count >= SOURCE_LIMIT) return Math.ceil((expiresAt - now) / 1000);
  total++;
  if (source) sources.set(source, count + 1);
  return 0;
 };
}

export function loginRequestSource(headers: Headers, behindRenderIngress: boolean): string | undefined {
 if (!behindRenderIngress) return undefined;
 // Render's public Cloudflare ingress sets this header. X-Forwarded-For can contain caller input.
 const ip = headers.get('cf-connecting-ip')?.trim();
 if (!ip || ip.includes('%')) return undefined;
 const version = isIP(ip);
 if (version === 4) return ip;
 if (version === 6) return new URL('http://[' + ip + ']').hostname.slice(1, -1);
 return undefined;
}
