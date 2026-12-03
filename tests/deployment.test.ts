import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveAppOrigin } from '../src/lib/auth/origin';
import { createLoginRateLimiter, loginRequestSource } from '../src/lib/auth/login-rate-limit';

test('ログインを送信元ごとと全体で制限し、時間経過で再開する', () => {
 let now = 0;
 const limit = createLoginRateLimiter(() => now);
 for (let i = 0; i < 20; i++) assert.equal(limit('192.0.2.1'), 0);
 assert.equal(limit('192.0.2.1'), 60);
 for (let i = 0; i < 40; i++) assert.equal(limit(`198.51.100.${i}`), 0);
 assert.equal(limit('203.0.113.1'), 60);
 now = 59_999;
 assert.equal(limit('203.0.113.1'), 1);
 now = 60_000;
 assert.equal(limit('192.0.2.1'), 0);
});

test('Renderの公開入口が設定したIPだけを送信元の判定に使う', () => {
 const headers = new Headers({ 'x-forwarded-for': '192.0.2.3', 'cf-connecting-ip': '2001:0DB8::1' });
 assert.equal(loginRequestSource(headers, true), '2001:db8::1');
 assert.equal(loginRequestSource(headers, false), undefined);
 headers.delete('cf-connecting-ip');
 assert.equal(loginRequestSource(headers, true), undefined);
 headers.set('cf-connecting-ip', '192.0.2.1, 192.0.2.2');
 assert.equal(loginRequestSource(headers, true), undefined);
});

test('明示URL・RenderのHTTPS URL・ローカル既定値を優先順で使用する',()=>{
 assert.equal(resolveAppOrigin({APP_ORIGIN:'https://tools.example.test',RENDER_EXTERNAL_URL:'https://tools.onrender.com'}),'https://tools.example.test');
 assert.equal(resolveAppOrigin({RENDER:'true',RENDER_EXTERNAL_URL:'https://tools.onrender.com'}),'https://tools.onrender.com');
 assert.equal(resolveAppOrigin({}),'http://127.0.0.1:3000');
 assert.equal(resolveAppOrigin({APP_ORIGIN:'http://127.0.0.1:4312'}),'http://127.0.0.1:4312');
});
test('本番環境では設定漏れや危険な公開URLを拒否する',()=>{
 for(const env of [{NODE_ENV:'production'}, {RENDER:'true'}, {RENDER:'true',APP_ORIGIN:'http://tools.example.test'}, {APP_ORIGIN:'https://user:pass@tools.example.test'}, {APP_ORIGIN:'https://tools.example.test/path'}, {APP_ORIGIN:'https://tools.example.test?key=secret'}, {APP_ORIGIN:'file:///tmp/app'}]) assert.throws(()=>resolveAppOrigin(env));
});
