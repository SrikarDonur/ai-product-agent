import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../store.js';
import { createApp } from '../server.js';
import { respond } from '../agent.js';

test('a provider failure preserves the request and resolution requires a note', async () => {
  const store = createStore();
  const server = createApp({ store, agent: async () => { throw new Error('provider unavailable'); } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const post = (path, data) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    const created = await (await post('/api/cases', { message: 'A dashboard is broken' })).json();
    assert.equal(created.events[0].content, 'A dashboard is broken');
    assert.equal(created.events[1].kind, 'error');
    assert.equal(created.case.status, 'Investigating', 'a provider failure must not change the status');
    assert.match(created.events[1].content, /message is saved/);
    assert.equal((await post(`/api/cases/${created.case.id}/resolution`, { status: 'Resolved', note: '' })).status, 400);
    const resolved = await (await post(`/api/cases/${created.case.id}/resolution`, { status: 'Resolved', note: 'Verified with requester' })).json();
    assert.equal(resolved.case.status, 'Resolved');
    assert.equal(resolved.events.at(-1).kind, 'human_action');
    // A new message on a resolved case reopens it with an audit event.
    const reopened = await (await post(`/api/cases/${created.case.id}/messages`, { message: 'It is broken again' })).json();
    assert.equal(reopened.case.status, 'Investigating');
    assert.ok(reopened.events.some(e => e.kind === 'human_action' && /Reopened/.test(e.content)));
  } finally {
    await new Promise(resolve => server.close(resolve));
    store.close();
  }
});

test('sandbox API exposes computed reports and rejects invalid dates', async () => {
  const store = createStore();
  const server = createApp({ store });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const response = await fetch(`${base}/api/sandbox/collections?date=2026-12-10`);
    const report = await response.json();
    assert.equal(response.status, 200);
    assert.equal(report.dashboard.totalPaise, 10300000);
    assert.equal(report.finance.totalPaise, 9000000);
    assert.equal((await fetch(`${base}/api/sandbox/collections?date=2026-02-29`)).status, 400);
  } finally {
    await new Promise(resolve => server.close(resolve));
    store.close();
  }
});

test('a case investigation stores a structured decision, tool evidence and usage end to end', async () => {
  const store = createStore();
  let calls = 0;
  const agent = options => respond({ ...options, config: { provider: 'gemini', apiKey: 'fake-key', model: 'm' }, fetchImpl: async () => {
    calls++;
    if (calls === 1) return { ok: true, json: async () => ({ choices: [{ message: { role: 'assistant', tool_calls: [{ id: 'tool-1', type: 'function', function: { name: 'inspect_sandbox_collections', arguments: '{"date":"2026-12-10"}' } }] } }], usage: { prompt_tokens: 10, completion_tokens: 2 } }) };
    return { ok: true, json: async () => ({ choices: [{ message: { role: 'assistant', content: JSON.stringify({ classification: 'Bug', status: 'Needs input', confidence: 0.7, reasoning: 'Sandbox totals differ', reply: 'The sandbox reports do not match.' }) } }], usage: { prompt_tokens: 20, completion_tokens: 5 } }) };
  } });
  const server = createApp({ store, agent });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const response = await fetch(`${base}/api/cases`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'Investigate the collection sandbox for 2026-12-10.' }) });
    const result = await response.json();
    assert.equal(result.case.classification, 'Bug');
    assert.deepEqual(result.events.map(event => event.kind), ['message', 'tool', 'decision', 'message']);
    assert.match(result.events[1].content, /"totalPaise":10300000/);
    assert.match(result.events[1].content, /"totalPaise":9000000/);
    assert.equal(result.decisions.length, 1);
    assert.equal(result.decisions[0].previous_classification, 'Unclassified');
    assert.equal(result.decisions[0].confidence, 0.7);
    assert.equal(result.usage.calls, 2);
    assert.equal(result.usage.promptTokens, 30);
  } finally {
    await new Promise(resolve => server.close(resolve));
    store.close();
  }
});
