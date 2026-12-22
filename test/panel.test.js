import { test } from 'node:test';
import assert from 'node:assert/strict';
import { events, fakeAi, listen, setup } from './helpers.js';

async function withServer(options, run) {
  const ctx = setup(options);
  const server = await listen(ctx.app);
  try {
    await run(ctx, server);
  } finally {
    await ctx.ingestor.idle();
    await server.close();
  }
}

const json = async (promise) => JSON.parse((await promise).text);

test('status explains what is missing before the models can work', () =>
  withServer({}, async (ctx, server) => {
    let status = await json(server.request({ path: '/api/status' }));
    assert.equal(status.chat.ok, false);
    assert.equal(status.chat.problem, 'Add a Gemini API key in Settings.');

    ctx.settings.update({ gemini_key: 'test-key-0123456789' });
    status = await json(server.request({ path: '/api/status' }));
    assert.equal(status.chat.ok, true);
    assert.equal(status.embed.ok, true);

    ctx.ai.ollama = { listModels: async () => [{ name: 'qwen3:4b', size: 1 }] };
    ctx.settings.update({ chat_provider: 'ollama', ollama_chat_model: 'qwen3:4b', embed_provider: 'ollama', ollama_embed_model: 'bge-m3' });
    status = await json(server.request({ path: '/api/status' }));
    assert.equal(status.chat.ok, true);
    assert.equal(status.embed.problem, 'bge-m3 is not installed in Ollama.');

    ctx.ai.ollama = { listModels: async () => { throw new Error('connection refused'); } };
    status = await json(server.request({ path: '/api/status' }));
    assert.equal(status.chat.problem, 'Ollama is not running.');
  }));

test('the key check reports a missing key', () =>
  withServer({}, async (ctx, server) => {
    const res = await server.request({ method: 'POST', path: '/api/gemini/check', body: { key: '' } });
    assert.equal(res.status, 502);
    assert.equal(JSON.parse(res.text).code, 'AUTH');
  }));

test('the example handbook can be added from the panel', () =>
  withServer({}, async (ctx, server) => {
    const res = await json(server.request({ method: 'POST', path: '/api/documents/example' }));
    assert.equal(res.added[0].name, 'handbook.md');
    await ctx.ingestor.idle();
    assert.equal(ctx.db.prepare('SELECT status FROM documents').get().status, 'ready');
  }));

test('visitors get a neutral message when the model fails', () =>
  withServer({ ai: fakeAi({ fail: 'Add a Gemini API key in Settings.' }) }, async (ctx, server) => {
    ctx.ingestor.log = { info() {}, warn() {}, error() {} };
    const widget = events((await server.request({ method: 'POST', path: '/api/widget/chat', body: { message: 'Hi' } })).text);
    assert.equal(widget.at(-1).type, 'error');
    assert.doesNotMatch(widget.at(-1).message, /Gemini|Settings/);

    const admin = events((await server.request({ method: 'POST', path: '/api/chat', body: { message: 'Hi' } })).text);
    assert.equal(admin.at(-1).message, 'Add a Gemini API key in Settings.');
  }));

test('widget options are validated and published', () =>
  withServer({}, async (ctx, server) => {
    const ok = await server.request({ method: 'PUT', path: '/api/settings', body: { widget_position: 'left', widget_suggestions: 'Opening hours?\n\n  Returns?  ', search_passages: '8' } });
    assert.equal(ok.status, 200);
    const config = await json(server.request({ path: '/api/widget/config' }));
    assert.equal(config.position, 'left');
    assert.deepEqual(config.suggestions, ['Opening hours?', 'Returns?']);
    assert.equal(ctx.settings.get('search_passages'), '8');

    for (const body of [{ widget_position: 'top' }, { widget_suggestions: 'a\nb\nc\nd\ne' }, { search_passages: '50' }]) {
      assert.equal((await server.request({ method: 'PUT', path: '/api/settings', body })).status, 400, JSON.stringify(body));
    }
  }));
