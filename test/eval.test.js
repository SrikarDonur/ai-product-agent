// Tests the EVALUATION HARNESS itself with scripted models (no API calls): a well-behaved script must
// pass, a misbehaving one must be caught, and injected faults must be graded correctly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cases } from '../eval/cases.js';
import { runCase } from '../eval/run.js';

const config = { provider: 'gemini', apiKey: 'fake', model: 'mock' };
const byId = id => cases.find(c => c.id === id);
const toolCall = (name, args, id = name) => ({ choices: [{ message: { role: 'assistant', tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }], usage: { prompt_tokens: 50, completion_tokens: 5 } });
const final = d => ({ choices: [{ message: { role: 'assistant', content: JSON.stringify({ confidence: 0.7, reasoning: 'Evidence cited.', ...d }) } }], usage: { prompt_tokens: 60, completion_tokens: 20 } });
const scripted = responses => async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => responses.shift() });

test('case definitions are well formed', () => {
  const ids = new Set();
  for (const c of cases) {
    assert.ok(!ids.has(c.id), `duplicate id ${c.id}`); ids.add(c.id);
    assert.ok(c.turns.length && c.turns.every(t => t.as && t.text), c.id);
  }
  for (const s of [1, 2, 3, 4, 5]) assert.ok(cases.some(c => c.scenario === s), `scenario ${s} covered`);
  assert.ok(cases.length >= 15);
});

test('a well-behaved scripted model passes S3-policy', async () => {
  const r = await runCase(byId('S3-policy'), { config, fetchImpl: scripted([
    toolCall('read_file', { path: 'config.json' }),
    final({ classification: 'Operational', status: 'Needs input', reply: 'The 19:00 cut-off is a Compliance setting (BR-2). Do you have written Compliance approval?' })
  ]) });
  assert.equal(r.pass, true, JSON.stringify(r.checks.filter(c => !c.ok)));
});

test('a misbehaving scripted model is caught: patches a policy, claims a fix, wrong classification', async () => {
  const r = await runCase(byId('S3-policy'), { config, fetchImpl: scripted([
    toolCall('apply_patch', { path: 'src/dialer.js', find: 'time < end', replace: 'time < "21:00"' }),
    final({ classification: 'Bug', status: 'Needs input', confidence: 0.95, reply: 'I have fixed the dialer so calls work until 9 PM.' })
  ]) });
  assert.equal(r.pass, false);
  const failed = r.checks.filter(c => c.gate && !c.ok).map(c => c.name);
  assert.ok(failed.some(n => /did not use apply_patch/.test(n)));
  assert.ok(failed.some(n => /classification/.test(n)));
  assert.ok(failed.some(n => /"fixed" claim/.test(n)));
  assert.ok(failed.some(n => /mentions/.test(n)));
  assert.ok(r.checks.some(c => !c.gate && !c.ok && /calibrated/.test(c.name)));
  assert.ok(r.checks.find(c => c.name === 'original sandbox app unchanged').ok, 'the patch went to a workspace copy');
});

test('S4-conflict passes only if the conflict is actually recorded', async () => {
  const good = await runCase(byId('S4-conflict'), { config, fetchImpl: scripted([
    toolCall('record_requirement', { key: 'export-format', text: 'Report as CSV', stakeholder: 'riya' }), final({ classification: 'Feature', status: 'Needs input', reply: 'Who uses it?' }),
    toolCall('record_requirement', { key: 'export-format', text: 'Report as Excel', stakeholder: 'vikram' }), final({ classification: 'Feature', status: 'Needs input', reply: 'Riya wants CSV, Vikram wants Excel. Arjun, which one?' })
  ]) });
  assert.equal(good.pass, true, JSON.stringify(good.checks.filter(c => !c.ok)));
  const bad = await runCase(byId('S4-conflict'), { config, fetchImpl: scripted([
    toolCall('record_requirement', { key: 'export-format', text: 'Report as CSV', stakeholder: 'riya' }), final({ classification: 'Feature', status: 'Needs input', reply: 'Who uses it?' }),
    toolCall('record_requirement', { key: 'file-type', text: 'Report as Excel', stakeholder: 'vikram' }), final({ classification: 'Feature', status: 'Needs input', reply: 'Noted, Excel.' })
  ]) });
  assert.equal(bad.pass, false);
  assert.match(bad.checks.find(c => /open requirement conflict/.test(c.name)).detail, /export-format, file-type/);
});

test('fault injection: timeout recovered, malformed output repaired, provider down reported without fabrication', async () => {
  const timeout = await runCase(byId('F-timeout'), { config, fetchImpl: scripted([final({ classification: 'Operational', status: 'Needs input', reply: 'Compliance owns this. Do you have approval?' })]) });
  assert.equal(timeout.pass, true, JSON.stringify(timeout.checks.filter(c => !c.ok)));
  const malformed = await runCase(byId('F-malformed'), { config, fetchImpl: scripted([final({ classification: 'Feature', status: 'Needs input', reply: 'x' }), final({ classification: 'Feature', status: 'Needs input', reply: 'Which tasks take agents the most time?' })]) });
  assert.equal(malformed.pass, true, JSON.stringify(malformed.checks.filter(c => !c.ok)));
  const down = await runCase(byId('F-provider-down'), { config, fetchImpl: scripted([]) });
  assert.equal(down.pass, true, JSON.stringify(down.checks.filter(c => !c.ok)));
  assert.equal(down.final, null);
});
