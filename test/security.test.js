import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { RateLimiter, frameAncestors, isLocalRequest } from '../src/security.js';
import { events, listen, setup } from './helpers.js';

const req = (headers = {}, address = '127.0.0.1') => ({ socket: { remoteAddress: address }, headers: { host: 'localhost:3000', ...headers } });

test('only direct requests from this computer count as local', () => {
  assert.equal(isLocalRequest(req()), true);
  assert.equal(isLocalRequest(req({ origin: 'http://localhost:3000', 'sec-fetch-site': 'same-origin' })), true);
  assert.equal(isLocalRequest(req({}, '::1')), true);
  assert.equal(isLocalRequest(req({}, '192.168.1.20')), false);
  assert.equal(isLocalRequest(req({ 'x-forwarded-for': '203.0.113.5' })), false);
  assert.equal(isLocalRequest(req({ forwarded: 'for=203.0.113.5' })), false);
  assert.equal(isLocalRequest(req({ host: 'assistant.example.com' })), false);
  assert.equal(isLocalRequest(req({ origin: 'https://evil.example' })), false);
  assert.equal(isLocalRequest(req({ origin: 'null' })), false);
  assert.equal(isLocalRequest(req({ 'sec-fetch-site': 'cross-site' })), false);
  assert.equal(isLocalRequest(req({ 'sec-fetch-site': 'same-site' })), false);
});

test('frame-ancestors follows the allowed sites', () => {
  assert.equal(frameAncestors(''), 'frame-ancestors *');
  assert.equal(frameAncestors('https://example.com'), "frame-ancestors 'self' chrome-extension: https://example.com");
});

test('rate limiter counts per key inside the window', () => {
  let now = 0;
  const limiter = new RateLimiter({ limit: 2, windowMs: 1000, now: () => now });
  assert.equal(limiter.allow('a'), true);
  assert.equal(limiter.allow('a'), true);
  assert.equal(limiter.allow('a'), false);
  assert.equal(limiter.allow('b'), true);
  now = 1001;
  assert.equal(limiter.allow('a'), true);
});

let server;
let ctx;
before(async () => {
  ctx = setup({ limit: 3 });
  server = await listen(ctx.app);
});
after(() => server.close());

test('the control panel answers locally', async () => {
  const res = await server.request({ path: '/api/settings' });
  assert.equal(res.status, 200);
  assert.match(res.headers['content-security-policy'], /frame-ancestors 'self'/);
  const page = await server.request({ path: '/' });
  assert.equal(page.status, 200);
  assert.match(page.text, /<title>/);
});

test('the control panel refuses tunnels, other sites and other hosts', async () => {
  for (const headers of [
    { 'x-forwarded-for': '203.0.113.5' },
    { host: 'assistant.example.com' },
    { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
  ]) {
    const api = await server.request({ path: '/api/settings', headers });
    assert.equal(api.status, 403, JSON.stringify(headers));
    const page = await server.request({ path: '/', headers });
    assert.equal(page.status, 403, JSON.stringify(headers));
  }
  const write = await server.request({ method: 'PUT', path: '/api/settings', headers: { origin: 'https://evil.example' }, body: { widget_title: 'x' } });
  assert.equal(write.status, 403);
  assert.equal(ctx.settings.get('widget_title'), 'Assistant');
});

test('the widget is public and cannot be switched to general answers', async () => {
  const headers = { 'x-forwarded-for': '203.0.113.9', host: 'assistant.example.com' };
  const config = await server.request({ path: '/api/widget/config', headers });
  assert.equal(config.status, 200);
  assert.equal(config.headers['access-control-allow-origin'], '*');
  assert.equal(JSON.parse(config.text).title, 'Assistant');

  const page = await server.request({ path: '/widget/', headers });
  assert.equal(page.status, 200);
  assert.match(page.headers['content-security-policy'], /frame-ancestors \*/);

  const chat = await server.request({ method: 'POST', path: '/api/widget/chat', headers, body: { message: 'Hello', mode: 'free' } });
  assert.equal(chat.status, 200);
  const types = events(chat.text).map((e) => e.type);
  assert.ok(types.includes('token'));
  assert.ok(!types.includes('sources'));
  assert.notEqual(ctx.ai.calls.chat.at(-1).system, undefined);
  assert.doesNotMatch(ctx.ai.calls.chat.at(-1).system, /general knowledge/);
});

test('widget messages are rate limited per visitor', async () => {
  const headers = { 'x-forwarded-for': '198.51.100.7', host: 'assistant.example.com' };
  const statuses = [];
  for (let i = 0; i < 4; i++) {
    statuses.push((await server.request({ method: 'POST', path: '/api/widget/chat', headers, body: { message: 'Hi' } })).status);
  }
  assert.deepEqual(statuses, [200, 200, 200, 429]);
  const other = await server.request({ method: 'POST', path: '/api/widget/chat', headers: { ...headers, 'x-forwarded-for': '198.51.100.8' }, body: { message: 'Hi' } });
  assert.equal(other.status, 200);
});

test('widget input is validated', async () => {
  const empty = await server.request({ method: 'POST', path: '/api/widget/chat', headers: { 'x-forwarded-for': '198.51.100.20' }, body: { message: '' } });
  assert.equal(empty.status, 400);
  const long = await server.request({ method: 'POST', path: '/api/widget/chat', headers: { 'x-forwarded-for': '198.51.100.21' }, body: { message: 'x'.repeat(5000) } });
  assert.equal(long.status, 400);
});

test('allowed sites restrict who may embed the widget', async () => {
  ctx.settings.update({ widget_allowed_origins: 'https://shop.example.com' });
  const page = await server.request({ path: '/widget/' });
  assert.match(page.headers['content-security-policy'], /frame-ancestors 'self' chrome-extension: https:\/\/shop\.example\.com/);
  ctx.settings.update({ widget_allowed_origins: '' });
});
