import type { PrismaClient, Prisma } from '../../generated/prisma/client';
import { hashPassword, verifyPassword, createToken, tokenHash } from './crypto';
import { can, type Role, roleLabels } from './permissions';
import { MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH, PASSWORD_LENGTH_ERROR } from './password-policy';
export class AuthError extends Error { constructor(public status:number,message:string) {super(message);} }
const denied=()=>new AuthError(401,'社員IDまたはパスワードを確認してください');
const unauthorized=()=>new AuthError(401,'ログインしてください');
const selectUser = {id:true,employee_code:true,name:true,role:true,active:true} as const;
export type Viewer = {id:string;employee_code:string;name:string;role:Role;active:boolean};
type Client = Prisma.TransactionClient;
export const IDLE_MS=30*60_000, MAX_MS=8*60*60_000;
const LOGIN_ATTEMPT_RETENTION_MS = 24 * 60 * 60_000;
const LOGIN_ATTEMPT_CLEANUP_INTERVAL_MS = 15 * 60_000;
let nextLoginAttemptCleanup = 0;
export class AuthService {
 constructor(private db:PrismaClient, private clock:()=>Date=()=>new Date()) {}
 async pruneExpiredLoginAttempts() {
  const now = this.clock().getTime();
  if (now < nextLoginAttemptCleanup) return;
  nextLoginAttemptCleanup = now + LOGIN_ATTEMPT_CLEANUP_INTERVAL_MS;
  const cutoff = new Date(now - LOGIN_ATTEMPT_RETENTION_MS);
  try {
   await this.db.$executeRaw`
    DELETE FROM login_attempts WHERE key IN (
     SELECT key FROM login_attempts WHERE started_at < ${cutoff}
     ORDER BY started_at LIMIT 1000 FOR UPDATE SKIP LOCKED
    )
   `;
  } catch {
   console.error('期限切れのログイン試行記録を削除できませんでした');
  }
 }
 async login(code:string,password:string) {
  if(typeof code!=='string'||typeof password!=='string'||code.length>32||password.length>MAX_PASSWORD_LENGTH||!code.trim()||!password) throw denied();
  const employee_code=code.trim().toUpperCase(), now=this.clock();
  const result=await this.db.$transaction(async tx=>{
   const key=tokenHash(employee_code);
   let attempt=await tx.loginAttempt.upsert({where:{key},create:{key,attempts:1,started_at:now},update:{attempts:{increment:1}}});
   if(now.getTime()-attempt.started_at.getTime()>=15*60_000) attempt=await tx.loginAttempt.update({where:{key},data:{attempts:1,started_at:now}});
   if(attempt.attempts>5) return {error:new AuthError(429,'試行回数が上限に達しました。15分後に再試行してください')};
   await tx.$queryRaw`SELECT id FROM users WHERE employee_code=${employee_code} FOR UPDATE`;
   const user=await tx.user.findUnique({where:{employee_code}});
   const valid=await verifyPassword(password,user?.password_hash??null);
   if(!user||!user.active||user.deleted_at||!valid) return {error:denied()};
   const token=createToken();
   await tx.session.create({data:{token_hash:tokenHash(token),user_id:user.id,created_at:now,last_seen_at:now,expires_at:new Date(now.getTime()+MAX_MS)}});
   await tx.loginAttempt.delete({where:{key}});
   await tx.auditLog.create({data:{actor_user_id:user.id,action:'SESSION_LOGIN',entity_type:'sessions',entity_id:tokenHash(token),details:{result:'success'}}});
   return {token,user:await tx.user.findUniqueOrThrow({where:{id:user.id},select:selectUser})};
  },{timeout:10_000});
  if('error' in result) throw result.error;
  return result;
 }
 private async authenticated(client:Client,token:string|undefined) {
  if(!token||!/^[A-Za-z0-9_-]{43}$/.test(token)) throw unauthorized();
  const hash=tokenHash(token), now=this.clock();
  const session=await client.session.findUnique({where:{token_hash:hash,user_record:{deleted_at:null}},include:{user_record:{select:selectUser}}});
  if(!session||!session.user_record.active||session.expires_at<=now||now.getTime()-session.last_seen_at.getTime()>=IDLE_MS) throw unauthorized();
  const touched=await client.session.updateMany({where:{token_hash:hash,expires_at:{gt:now},last_seen_at:{gt:new Date(now.getTime()-IDLE_MS)},user_record:{active:true,deleted_at:null}},data:{last_seen_at:now}});
  if(!touched.count) throw unauthorized();
  return session.user_record;
 }
 async authenticate(token:string|undefined,permission?:string) {
  const user=await this.authenticated(this.db,token);
  if(permission&&!can(user.role,permission)) throw new AuthError(403,'この操作を行う権限がありません');
  return user;
 }
 async logout(token:string|undefined) {
  if(!token)return;
  await this.db.$transaction(async tx=>{
   const hash=tokenHash(token),session=await tx.session.findUnique({where:{token_hash:hash}});
   const deleted=await tx.session.deleteMany({where:{token_hash:hash}});
   if(session&&deleted.count)await tx.auditLog.create({data:{actor_user_id:session.user_id,action:'SESSION_LOGOUT',entity_type:'sessions',entity_id:hash,details:{result:'success'}}});
  });
 }
 async listUsers(token:string|undefined) {
  await this.authenticate(token,'users:manage');
  return this.db.user.findMany({where:{deleted_at:null},select:selectUser,orderBy:{employee_code:'asc'}});
 }
 async changePassword(token:string|undefined,input:{current_password:unknown;password:unknown;password_confirmation:unknown}) {
  await this.authenticate(token,'password:change');
  const {current_password,password,password_confirmation}=input;
  if(typeof current_password!=='string'||!current_password||current_password.length>MAX_PASSWORD_LENGTH)throw new AuthError(400,'現在のパスワードを確認してください');
  if(typeof password!=='string'||password.length<MIN_PASSWORD_LENGTH||password.length>MAX_PASSWORD_LENGTH)throw new AuthError(400,PASSWORD_LENGTH_ERROR);
  if(password!==password_confirmation)throw new AuthError(400,'新しいパスワードと確認用のパスワードが一致しません');
  const result=await this.authorized(token,['password:change'],async(tx,actor)=>{
   const key=tokenHash('password-change:'+actor.id),now=this.clock();
   let attempt=await tx.loginAttempt.upsert({where:{key},create:{key,attempts:1,started_at:now},update:{attempts:{increment:1}}});
   if(now.getTime()-attempt.started_at.getTime()>=15*60_000)attempt=await tx.loginAttempt.update({where:{key},data:{attempts:1,started_at:now}});
   if(attempt.attempts>5)return {error:new AuthError(429,'試行回数が上限に達しました。15分後に再試行してください')};
   const user=await tx.user.findUniqueOrThrow({where:{id:actor.id}});
   if(!await verifyPassword(current_password,user.password_hash))return {error:new AuthError(400,'現在のパスワードを確認してください')};
   await tx.user.update({where:{id:actor.id},data:{password_hash:await hashPassword(password)}});
   await tx.session.deleteMany({where:{user_id:actor.id}});
   await tx.loginAttempt.delete({where:{key}});
   await tx.auditLog.create({data:{actor_user_id:actor.id,action:'PASSWORD_CHANGED',entity_type:'users',entity_id:actor.id,details:{password_changed:true}}});
   return {};
  });
  if('error' in result)throw result.error;
 }
 private validate(input:{name:unknown;role:unknown;active?:unknown;employee_code?:unknown;password?:unknown},creating:boolean) {
  if(typeof input.name!=='string'||!input.name.trim()||input.name.trim().length>80||typeof input.role!=='string'||!Object.hasOwn(roleLabels,input.role)) throw new AuthError(400,'氏名とロールを確認してください');
  if(!creating&&typeof input.active!=='boolean') throw new AuthError(400,'有効状態を選択してください');
  if(creating&&(typeof input.employee_code!=='string'||!/^[A-Z0-9_-]{1,32}$/.test(input.employee_code))) throw new AuthError(400,'社員IDは半角英大文字・数字・ハイフン・アンダースコア32文字以内です');
  if((creating||input.password)&& (typeof input.password!=='string'||input.password.length<MIN_PASSWORD_LENGTH||input.password.length>MAX_PASSWORD_LENGTH)) throw new AuthError(400,PASSWORD_LENGTH_ERROR);
 }
 async authorized<T>(token:string|undefined,required:readonly string[],operation:(tx:Client,actor:Viewer)=>Promise<T>) {
  return this.db.$transaction(async tx=>{
   // 低頻度の管理・マスタ書き込みを同じ順序で直列化し、認可と監査を一体にする。
   await tx.$executeRaw`LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE`;
   const actor=await this.authenticated(tx,token);
   if(required.some(permission=>!can(actor.role,permission))) throw new AuthError(403,'この操作を行う権限がありません');
   return operation(tx,actor);
  },{timeout:10_000});
 }
 async inventoryAuthorized<T>(token:string|undefined,required:readonly string[],operation:(tx:Client,actor:Viewer)=>Promise<T>) {
  return this.db.$transaction(async tx=>{
   await tx.$executeRaw`SET LOCAL lock_timeout = '3s'`;
   await tx.$executeRaw`LOCK TABLE users IN SHARE MODE`;
   const actor=await this.authenticated(tx,token);
   if(required.some(permission=>!can(actor.role,permission))) throw new AuthError(403,'この操作を行う権限がありません');
   return operation(tx,actor);
  },{timeout:10_000,maxWait:5_000});
 }
 private asAdmin<T>(token:string|undefined,operation:(tx:Client,actor:Viewer)=>Promise<T>) {
  return this.authorized(token,['users:manage'],operation);
 }
 async createUser(token:string|undefined,input:{employee_code:string;name:string;role:Role;password:string}) {
  await this.authenticate(token,'users:manage'); this.validate(input,true);
  const password_hash=await hashPassword(input.password);
  try { return await this.asAdmin(token,async(tx,actor)=>{
   const user=await tx.user.create({data:{employee_code:input.employee_code,name:input.name.trim(),role:input.role,password_hash},select:selectUser});
   await tx.auditLog.create({data:{actor_user_id:actor.id,action:'USER_CREATED',entity_type:'users',entity_id:user.id,details:{employee_code:user.employee_code,role:user.role}}});
   return user;
  }); } catch(e) { if((e as {code?:string}).code==='P2002') throw new AuthError(409,'社員IDは登録済みです'); throw e; }
 }
 async updateUser(token:string|undefined,id:string,input:{name:string;role:Role;active:boolean;password?:string}) {
  await this.authenticate(token,'users:manage'); this.validate(input,false);
  if(!/^[0-9a-f-]{36}$/i.test(id)) throw new AuthError(400,'ユーザーIDが不正です');
  const password_hash=input.password?await hashPassword(input.password):undefined;
  return this.asAdmin(token,async(tx,actor)=>{
   const before=await tx.user.findFirst({where:{id,deleted_at:null},select:selectUser});
   if(!before) throw new AuthError(404,'ユーザーが見つかりません');
   if(id===actor.id&&(!input.active||input.role!=='ADMIN')) throw new AuthError(409,'自分自身を無効化・降格することはできません');
   if(before.active&&before.role==='ADMIN'&&(!input.active||input.role!=='ADMIN')&&await tx.user.count({where:{active:true,role:'ADMIN'}})<=1) throw new AuthError(409,'有効な管理者を1人以上残してください');
   const user=await tx.user.update({where:{id},data:{name:input.name.trim(),role:input.role,active:input.active,...(password_hash?{password_hash}:{})},select:selectUser});
   if(before.role!==user.role||before.active!==user.active||password_hash) await tx.session.deleteMany({where:{user_id:id}});
   await tx.auditLog.create({data:{actor_user_id:actor.id,action:'USER_UPDATED',entity_type:'users',entity_id:id,details:{before,after:user,password_changed:!!password_hash}}});
   return user;
  });
 }
}
