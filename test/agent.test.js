// Agent loop tests. The MODEL is mocked (scripted provider responses), the TOOLS are real.
// These test the loop, validation and safety logic, not the quality of a real model's decisions:
// that is measured separately by the live evaluation harness.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createStore } from '../store.js';
import { respond, extractJson, validateDecision, providerConfig, retryDelayMs } from '../agent.js';

const gemini = { provider: 'gemini', apiKey: 'fake-key', model: 'gemini-3.1-flash-lite' };
const toolCall = (name, args, id = name) => ({ choices: [{ message: { role: 'assistant', tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }], usage: { prompt_tokens: 100, completion_tokens: 10 } });
const final = (decision, wrap = x => x) => ({ choices: [{ message: { role: 'assistant', content: wrap(JSON.stringify(decision)) } }], usage: { prompt_tokens: 120, completion_tokens: 30 } });
const decision = (extra = {}) => ({ classification: 'Bug', status: 'Needs input', confidence: 0.6, reasoning: 'Evidence cited.', reply: 'Which date?', ...extra });

function scripted(responses, requests = []) {
  return async (url, options) => {
    requests.push({ url, headers: options.headers, body: JSON.parse(options.body) });
    const next = responses.shift();
    if (!next) throw new Error('mock ran out of responses');
    if (next.status) return { ok: false, status: next.status, json: async () => ({ error: { message: 'mock error' } }) };
    return { ok: true, status: 200, json: async () => next };
  };
}

function setup(message) {
  const store = createStore();
  const item = store.createCase(message);
  store.addEvent(item.id, 'message', 'requester', message);
  const workspacesRoot = mkdtempSync(path.join(tmpdir(), 'casework-agent-'));
  return { store, item, workspacesRoot, cleanup: () => { store.close(); rmSync(workspacesRoot, { recursive: true, force: true }); } };
}

test('without an API key the agent refuses instead of faking an answer', async () => {
  assert.equal(providerConfig({}).provider, 'none');
  assert.equal(providerConfig({ GEMINI_API_KEY: 'x' }).model, 'gemini-3.1-flash-lite');
  const { store, item, cleanup } = setup('Dashboard is wrong');
  try {
    await assert.rejects(respond({ store, caseId: item.id, config: providerConfig({}) }), /No AI provider configured/);
  } finally { cleanup(); }
});

test('tool loop: Google endpoint, no JSON mode with tools, real tool result fed back, usage recorded, fenced JSON accepted', async () => {
  const { store, item, workspacesRoot, cleanup } = setup('Sandbox dashboard totals are wrong for 2026-12-10');
  const requests = [];
  try {
    const result = await respond({ store, caseId: item.id, config: gemini, workspacesRoot, fetchImpl: scripted([
      toolCall('inspect_sandbox_collections', { date: '2026-12-10' }),
      final(decision({ status: 'Needs input' }), json => '```json\n' + json + '\n```')
    ], requests) });
    assert.equal(requests[0].url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
    assert.equal(requests[0].headers.Authorization, 'Bearer fake-key');
    assert.equal(requests[0].body.response_format, undefined);
    assert.ok(requests[0].body.tools.some(t => t.function.name === 'apply_patch'));
    const toolMessage = requests[1].body.messages.at(-1);
    assert.equal(toolMessage.role, 'tool');
    assert.match(toolMessage.content, /"totalPaise":10300000/);
    assert.equal(result.status, 'Needs input');
    assert.deepEqual(result.actions, ['inspect_sandbox_collections']);
    assert.match(store.events(item.id).at(-1).content, /^inspect_sandbox_collections/);
    const usage = store.usage(item.id);
    assert.equal(usage.calls, 2);
    assert.equal(usage.promptTokens, 220);
  } finally { cleanup(); }
});

test('invalid output gets exactly one repair attempt with the validation error', async () => {
  const { store, item, workspacesRoot, cleanup } = setup('Something is broken');
  const requests = [];
  try {
    const result = await respond({ store, caseId: item.id, config: gemini, workspacesRoot, fetchImpl: scripted([
      final({ classification: 'Bugg', status: 'Needs input', reasoning: 'x', reply: 'y' }),
      final(decision())
    ], requests) });
    assert.equal(result.classification, 'Bug');
    assert.match(requests[1].body.messages.at(-1).content, /classification must be one of/);
    assert.equal(requests[1].body.tool_choice, 'none', 'the repair call must not allow tools');
    assert.ok(store.events(item.id).some(e => e.kind === 'error' && /rejected/.test(e.content)));

    const again = setup('Still broken');
    try {
      await assert.rejects(respond({ store: again.store, caseId: again.item.id, config: gemini, workspacesRoot, fetchImpl: scripted([
        { choices: [{ message: { role: 'assistant', content: 'Sure! The issue is fixed.' } }] },
        { choices: [{ message: { role: 'assistant', content: 'I fixed it.' } }] }
      ]) }), /invalid decision twice/);
    } finally { again.cleanup(); }
  } finally { cleanup(); }
});

test('rate limit is retried once; a second failure surfaces as an error', async () => {
  const { store, item, workspacesRoot, cleanup } = setup('Help');
  try {
    const ok = await respond({ store, caseId: item.id, config: gemini, workspacesRoot, retryWaitMs: 1, fetchImpl: scripted([{ status: 429 }, final(decision())]) });
    assert.equal(ok.classification, 'Bug');
    assert.equal(store.usage(item.id).failed, 1);
    await assert.rejects(respond({ store, caseId: item.id, config: gemini, workspacesRoot, retryWaitMs: 1, fetchImpl: scripted([{ status: 503 }, { status: 503 }]) }), /HTTP 503/);
    await assert.rejects(respond({ store, caseId: item.id, config: gemini, workspacesRoot, fetchImpl: scripted([{ status: 400 }]) }), /HTTP 400/);
  } finally { cleanup(); }
});

test('the model cannot close a case, and status follows what the tools actually did', async () => {
  const { store, item, workspacesRoot, cleanup } = setup('Dashboard broken');
  try {
    const resolved = await respond({ store, caseId: item.id, config: gemini, workspacesRoot, fetchImpl: scripted([final(decision({ status: 'Resolved' }))]) });
    assert.equal(resolved.status, 'Needs input');
    assert.match(resolved.reasoning, /Only the requester/);
    const escalated = await respond({ store, caseId: item.id, config: gemini, workspacesRoot, fetchImpl: scripted([
      toolCall('escalate', { summary: 's', hypothesis: 'h' }),
      final(decision({ status: 'Investigating' }))
    ]) });
    assert.equal(escalated.status, 'Escalated');
  } finally { cleanup(); }
});

test('ending a turn while "Investigating" is sent back to work, then forced to Needs input', async () => {
  const { store, item, workspacesRoot, cleanup } = setup('Sandbox dashboard is wrong');
  const requests = [];
  try {
    const continued = await respond({ store, caseId: item.id, config: gemini, workspacesRoot, fetchImpl: scripted([
      final(decision({ status: 'Investigating', reply: 'I will proceed to fix the dashboard.' })),
      toolCall('run_tests', {}),
      final(decision({ status: 'Escalated', reply: 'Escalating.' }))
    ], requests) });
    assert.match(requests[1].body.messages.at(-1).content, /not finished/);
    assert.equal(continued.status, 'Escalated');
    assert.ok(store.events(item.id).some(e => /still "Investigating"/.test(e.content)));
    const stubborn = await respond({ store, caseId: item.id, config: gemini, workspacesRoot, fetchImpl: scripted([
      final(decision({ status: 'Investigating' })), final(decision({ status: 'Investigating' })), final(decision({ status: 'Investigating' }))
    ]) });
    assert.equal(stubborn.status, 'Needs input');
    assert.match(stubborn.reasoning, /stopped while still investigating/);
  } finally { cleanup(); }
});

test('a loop that never answers: the last call disables tools, and if ignored the code escalates with the tool trail', async () => {
  const { store, item, workspacesRoot, cleanup } = setup('Loop');
  const requests = [];
  try {
    const answered = await respond({ store, caseId: item.id, config: gemini, workspacesRoot, maxModelCalls: 3, fetchImpl: scripted([
      toolCall('list_files', {}, 'a'), toolCall('list_files', {}, 'b'), final(decision({ status: 'Needs input' }))
    ], requests) });
    assert.equal(requests[2].body.tool_choice, 'none');
    assert.match(requests[2].body.messages.at(-1).content, /budget/);
    assert.equal(answered.status, 'Needs input');

    const ignored = await respond({ store, caseId: item.id, config: gemini, workspacesRoot, maxModelCalls: 3, fetchImpl: scripted([
      toolCall('list_files', {}, 'c'), toolCall('list_files', {}, 'd'), toolCall('list_files', {}, 'e')
    ]) });
    assert.equal(ignored.status, 'Escalated');
    assert.match(ignored.reasoning, /escalated automatically by code/);
    assert.ok(existsSync(path.join(workspacesRoot, `case-${item.id}`, 'ESCALATION.md')));
  } finally { cleanup(); }
});

test('429 wait honours the provider hint', () => {
  assert.equal(retryDelayMs({ headers: { get: () => '7' } }), 7000);
  assert.equal(retryDelayMs({ headers: { get: () => null } }, 'Please retry in 21.5s.'), 21500);
  assert.equal(retryDelayMs(null, ''), 15000);
  assert.equal(retryDelayMs(null, 'retry in 300s'), 60000);
});

test('Scenario 5 with a scripted model and REAL tools: failed fix, revised hypothesis, passing tests, PR awaiting approval', async () => {
  const { store, item, workspacesRoot, cleanup } = setup('Investigate the sandbox collections dashboard for 2026-12-10; it does not match finance.');
  try {
    const result = await respond({ store, caseId: item.id, config: gemini, workspacesRoot, fetchImpl: scripted([
      toolCall('inspect_sandbox_collections', { date: '2026-12-10' }, 'a'),
      toolCall('apply_patch', { path: 'src/dashboard.js', find: "import { summarize } from './summary.js';", replace: "import { summarize } from './summary.js';\nimport { localDate } from './time.js';" }, 'b'),
      toolCall('apply_patch', { path: 'src/dashboard.js', find: 'return timestamp.slice(0, 10);', replace: "return localDate(timestamp, 'Asia/Kolkata');" }, 'c'),
      toolCall('run_tests', {}, 'd'),
      toolCall('apply_patch', { path: 'src/dashboard.js', find: "payment.status !== 'pending'", replace: "payment.status === 'settled'" }, 'e'),
      toolCall('run_tests', {}, 'f'),
      toolCall('create_pr', { title: 'Dashboard: business date and refunds', summary: 'Two causes' }, 'g'),
      final(decision({ status: 'Needs input', reply: 'PR ready for review.' }))
    ]) });
    const tools = store.events(item.id).filter(e => e.kind === 'tool');
    const runs = tools.filter(e => e.content.startsWith('run_tests'));
    assert.match(runs[0].content, /"passed":false/);
    assert.match(runs[1].content, /"passed":true/);
    assert.match(tools.at(-1).content, /awaiting human review/);
    assert.equal(result.status, 'Awaiting approval');
    assert.match(result.reasoning, /PR awaits human review/);
  } finally { cleanup(); }
});

test('three empty searches make the code tell the model to stop looking', async () => {
  const { store, item, workspacesRoot, cleanup } = setup('Customers are not receiving WhatsApp messages.');
  const requests = [];
  try {
    const result = await respond({ store, caseId: item.id, config: gemini, workspacesRoot, fetchImpl: scripted([
      toolCall('grep_code', { text: 'whatsapp send' }, 'a'), toolCall('read_file', { path: 'src/whatsapp.js' }, 'b'), toolCall('grep_code', { text: 'twilio' }, 'c'),
      final(decision({ classification: 'Unclassified', status: 'Needs input', confidence: 0.3, reply: 'The sandbox has no WhatsApp code; the logs show a provider timeout. Which customers and since when?' }))
    ], requests) });
    assert.match(requests[3].body.messages.at(-1).content, /found nothing[\s\S]*Stop searching/);
    assert.ok(store.events(item.id).some(e => /searches found nothing/.test(e.content)));
    assert.equal(result.status, 'Needs input');
  } finally { cleanup(); }
});

test('JSON extraction and validation helpers', () => {
  assert.equal(extractJson('Here you go:\n```json\n{"a":1}\n```').a, 1);
  assert.throws(() => extractJson('no json here'), /no JSON/);
  assert.equal(validateDecision({ ...decision(), confidence: 7 }).confidence, null);
  assert.throws(() => validateDecision({ ...decision(), reply: '' }), /reply/);
});
