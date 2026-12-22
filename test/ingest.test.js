import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { events, fakeAi, listen, setup } from './helpers.js';

const HANDBOOK = readFileSync(new URL('../examples/handbook.md', import.meta.url), 'utf8');

test('a document is split, embedded and found by the chat', async () => {
  const ctx = setup();
  const server = await listen(ctx.app);
  try {
    const added = await server.request({ method: 'POST', path: '/api/documents/text', body: { title: 'handbook.md', content: HANDBOOK } });
    assert.equal(added.status, 200);
    await ctx.ingestor.idle();

    const { documents } = JSON.parse((await server.request({ path: '/api/documents' })).text);
    assert.equal(documents[0].status, 'ready');
    assert.ok(documents[0].chunks > 5);

    const { chunks } = JSON.parse((await server.request({ path: `/api/documents/${documents[0].id}/chunks` })).text);
    assert.ok(chunks.some((c) => c.section === 'Returns and exchanges' && /Helmets/.test(c.text)));

    const chat = await server.request({ method: 'POST', path: '/api/chat', body: { message: 'Can I return a helmet? Returns and exchanges' } });
    const list = events(chat.text);
    const sources = list.find((e) => e.type === 'sources').sources;
    assert.ok(sources.slice(0, 2).some((s) => s.section === 'Returns and exchanges'));
    assert.equal(list.filter((e) => e.type === 'token').map((e) => e.text).join(''), 'Fake answer.');
    assert.equal(list.at(-1).type, 'done');
    assert.match(ctx.ai.calls.chat.at(-1).system, /Helmets can be returned only if the seal is unbroken/);

    const removed = await server.request({ method: 'DELETE', path: `/api/documents/${documents[0].id}` });
    assert.equal(removed.status, 200);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM chunks').get().n, 0);
  } finally {
    await server.close();
  }
});

test('changing the search model marks documents for re-indexing', async () => {
  const ctx = setup();
  ctx.ingestor.add({ name: 'a.md', type: '.md', size: 10, content: '# Hours\nOpen daily.' });
  await ctx.ingestor.idle();
  const embedCalls = ctx.ai.calls.embed;

  ctx.settings.update({ gemini_embed_model: 'other-embedding' });
  ctx.index.invalidate();
  assert.deepEqual(await ctx.index.search('hours'), []);
  assert.equal(ctx.ingestor.reindexOutdated(), 1);
  await ctx.ingestor.idle();

  assert.equal(ctx.ai.calls.embed, embedCalls + 1);
  assert.equal(ctx.db.prepare('SELECT embed_model FROM documents').get().embed_model, 'gemini:other-embedding');
  assert.equal((await ctx.index.search('hours'))[0].sectionTitle, 'Hours');
});

test('smart chunking uses verbatim model output', async () => {
  const ai = fakeAi({ chunker: (text) => JSON.stringify({ chunks: text.split('\n\n') }) });
  const ctx = setup({ ai });
  ctx.settings.update({ chunking: 'smart' });
  const content = `# Rules\n${'First rule text. '.repeat(30)}\n\n${'Second rule text. '.repeat(30)}`;
  ctx.ingestor.add({ name: 'rules.md', type: '.md', size: content.length, content });
  await ctx.ingestor.idle();
  const rows = ctx.db.prepare('SELECT text FROM chunks ORDER BY position').all();
  assert.equal(rows.length, 2);
  assert.ok(ai.calls.chat.some((c) => c.json));
});

test('failures are recorded and can be retried', async () => {
  const ai = fakeAi();
  let fail = true;
  const embed = ai.embed.bind(ai);
  ai.embed = async (texts) => {
    if (fail) throw new Error('Embedding service unavailable');
    return embed(texts);
  };
  const ctx = setup({ ai });
  const id = ctx.ingestor.add({ name: 'a.md', type: '.md', size: 10, content: 'Some text.' });
  await ctx.ingestor.idle();
  assert.deepEqual({ ...ctx.db.prepare('SELECT status, error FROM documents').get() }, { status: 'failed', error: 'Embedding service unavailable' });

  fail = false;
  ctx.ingestor.enqueue(id, 'index');
  await ctx.ingestor.idle();
  assert.equal(ctx.db.prepare('SELECT status FROM documents').get().status, 'ready');
});

test('unsupported uploads are reported per file', async () => {
  const ctx = setup();
  const server = await listen(ctx.app);
  try {
    const form = new FormData();
    form.append('files', new Blob(['hello']), 'notes.exe');
    form.append('files', new Blob(['# Title\nBody']), 'notes.md');
    const res = await fetch(`http://127.0.0.1:${server.port}/api/documents`, { method: 'POST', body: form });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual(body.added.map((a) => a.name), ['notes.md']);
    assert.equal(body.failed[0].name, 'notes.exe');
    await ctx.ingestor.idle();
  } finally {
    await server.close();
  }
});
