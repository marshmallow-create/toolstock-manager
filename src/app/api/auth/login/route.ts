import { auth,mutate,requestToken } from '@/lib/auth/server';
import { loginRateLimit,loginSource } from '@/lib/auth/login-rate-limit';
export const runtime='nodejs';
export async function POST(request:Request) {
 return mutate(request,'/dashboard','/login',body=>loginRateLimit.run(loginSource(request.headers),async()=>{
  const service=auth();
  const result=await service.login(body.employee_code as string,body.password as string);
  // 同じブラウザのログイン前セッションを置換する。
  await service.logout(requestToken(request));
  return {token:result.token,body:{user:result.user}};
 }));
}
