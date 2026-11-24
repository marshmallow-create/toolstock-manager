import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveAppOrigin } from '../src/lib/auth/origin';
import { LoginRateLimit, loginSource } from '../src/lib/auth/login-rate-limit';
import { AuthError } from '../src/lib/auth/service';

test('明示URL・RenderのHTTPS URL・ローカル既定値を優先順で使用する',()=>{
 assert.equal(resolveAppOrigin({APP_ORIGIN:'https://tools.example.test',RENDER_EXTERNAL_URL:'https://tools.onrender.com'}),'https://tools.example.test');
 assert.equal(resolveAppOrigin({RENDER:'true',RENDER_EXTERNAL_URL:'https://tools.onrender.com'}),'https://tools.onrender.com');
 assert.equal(resolveAppOrigin({}),'http://127.0.0.1:3000');
 assert.equal(resolveAppOrigin({APP_ORIGIN:'http://127.0.0.1:4312'}),'http://127.0.0.1:4312');
});
test('本番環境では設定漏れや危険な公開URLを拒否する',()=>{
 for(const env of [{NODE_ENV:'production'}, {RENDER:'true'}, {RENDER:'true',APP_ORIGIN:'http://tools.example.test'}, {APP_ORIGIN:'https://user:pass@tools.example.test'}, {APP_ORIGIN:'https://tools.example.test/path'}, {APP_ORIGIN:'https://tools.example.test?key=secret'}, {APP_ORIGIN:'file:///tmp/app'}]) assert.throws(()=>resolveAppOrigin(env));
});

const rateLimited = (error: unknown) => error instanceof AuthError && error.status === 429;

test('ログイン制限は送信元ごとに回復し、他の送信元を止めない', async () => {
 let now = 0;
 const limiter = new LoginRateLimit(() => now);
 const attempt = async () => true;
 for (let i = 0; i < 24; i++) await limiter.run('source-a', attempt);
 await assert.rejects(limiter.run('source-a', attempt), rateLimited);
 assert.equal(await limiter.run('source-b', attempt), true);
 now = 3000;
 assert.equal(await limiter.run('source-a', attempt), true);
});

test('ログイン制限は全体の受付数と同時処理数を抑え、失敗後に枠を返す', async () => {
 const limiter = new LoginRateLimit(() => 0);
 const pending = Promise.withResolvers<void>();
 const failure = new Error('login failed');
 const first = limiter.run('source-a', async () => { await pending.promise; throw failure; });
 const second = limiter.run('source-b', () => pending.promise);
 const attempt = async () => true;
 try {
  await assert.rejects(limiter.run('source-c', attempt), rateLimited);
 } finally {
  pending.resolve();
  await assert.rejects(first, failure);
  await second;
 }
 for (let i = 0; i < 34; i++) await limiter.run(`source-${i}`, attempt);
 await assert.rejects(limiter.run('source-new', attempt), rateLimited);
});

test('Render経由の送信元を使用し、IPv6は同じネットワークをまとめる', () => {
 const ip = (value: string, render = true) => loginSource(new Headers({'cf-connecting-ip':value,'x-forwarded-for':'198.51.100.1'}), render);
 assert.equal(ip('192.0.2.5'), '192.0.2.5');
 assert.equal(ip('192.0.2.5', false), ip(''));
 assert.equal(ip('192.0.2.5, 192.0.2.6'), ip(''));
 assert.equal(ip('2001:db8:1::2'), ip('2001:db8:0001:0:ffff::3'));
 assert.notEqual(ip('2001:db8:1::2'), ip('2001:db8:2::3'));
});
