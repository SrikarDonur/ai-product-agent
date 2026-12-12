import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../store.js';

test('case events and classification persist in order', () => {
  const store = createStore();
  const item = store.createCase('Incorrect dashboard numbers');
  store.addEvent(item.id, 'message', 'requester', 'Numbers do not match.');
  store.addEvent(item.id, 'decision', 'agent', 'Investigate date boundaries.');
  store.updateCase(item.id, 'Bug', 'Investigating');
  assert.equal(store.getCase(item.id).classification, 'Bug');
  assert.deepEqual(store.events(item.id).map(event => event.kind), ['message', 'decision']);
  assert.equal(store.listCases().length, 1);
  store.close();
});

test('decisions keep the classification history', () => {
  const store = createStore();
  const item = store.createCase('Calls blocked after 7 PM');
  store.addDecision(item.id, { classification: 'Bug', status: 'Investigating', confidence: 0.4, reasoning: 'Requester says calls fail.' });
  store.addDecision(item.id, { classification: 'Operational', status: 'Needs input', confidence: 0.8, reasoning: 'Compliance-owned calling window in config.' });
  const history = store.decisions(item.id);
  assert.deepEqual(history.map(d => [d.previous_classification, d.classification]), [['Unclassified', 'Bug'], ['Bug', 'Operational']]);
  assert.equal(store.getCase(item.id).classification, 'Operational');
  store.close();
});

test('events and decisions are append-only at the database level', () => {
  const store = createStore();
  const item = store.createCase('Audit');
  store.addEvent(item.id, 'message', 'requester', 'original');
  store.addDecision(item.id, { classification: 'Bug', status: 'Investigating', reasoning: 'r' });
  assert.throws(() => store.db.exec("UPDATE events SET content = 'tampered'"), /append-only/);
  assert.throws(() => store.db.exec('DELETE FROM events'), /append-only/);
  assert.throws(() => store.db.exec("UPDATE decisions SET classification = 'Feature'"), /append-only/);
  assert.equal(store.events(item.id)[0].content, 'original');
  store.close();
});

test('model calls are recorded for latency and token accounting', () => {
  const store = createStore();
  const item = store.createCase('Usage');
  store.recordModelCall(item.id, { provider: 'gemini', model: 'm', ok: true, latencyMs: 812.4, promptTokens: 1000, completionTokens: 50 });
  store.recordModelCall(item.id, { provider: 'gemini', model: 'm', ok: false, latencyMs: 30000, error: 'timeout' });
  assert.deepEqual({ ...store.usage(item.id) }, { calls: 2, failed: 1, promptTokens: 1000, completionTokens: 50, latencyMs: 30812 });
  store.close();
});
