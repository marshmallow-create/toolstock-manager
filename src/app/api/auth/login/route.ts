import { auth, mutate, requestToken } from '@/lib/auth/server';
import { createLoginRateLimiter, loginRequestSource } from '@/lib/auth/login-rate-limit';

export const runtime = 'nodejs';
const limitLogin = createLoginRateLimiter();

export async function POST(request: Request) {
 return mutate(request, '/dashboard', '/login', async body => {
  const service = auth();
  await service.pruneExpiredLoginAttempts();
  const result = await service.login(body.employee_code as string, body.password as string);
  // 同じブラウザのログイン前セッションを置換する。
  await service.logout(requestToken(request));
  return { token: result.token, body: { user: result.user } };
 }, () => {
  const retryAfter = limitLogin(loginRequestSource(request.headers, process.env.RENDER === 'true'));
  if (!retryAfter) return;
  return Response.json({ error: 'ログインが混み合っています。しばらく待ってから再試行してください。' }, {
   status: 429,
   headers: { 'Cache-Control': 'no-store', 'Retry-After': String(retryAfter) },
  });
 });
}
