// Evaluation runner: plays every case in eval/cases.js against the REAL model provider, grades the
// result deterministically and writes eval/results/<timestamp>.json plus eval/results/latest.md.
//
// PowerShell:
//   $env:GEMINI_API_KEY = "<your key>"
//   $env:MODEL_MIN_INTERVAL_MS = "4500"       (free-tier pacing)
//   node eval/run.js                          all cases
//   node eval/run.js --only S1-full,S3-policy just these
//   node eval/run.js --list                   list cases, no API calls
// Optional cost: $env:PRICE_IN_PER_M / $env:PRICE_OUT_PER_M (USD per million tokens, from the pricing page).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore } from '../store.js';
import { respond, providerConfig, SYSTEM_PROMPT } from '../agent.js';
import { DEFAULT_APP_ROOT } from '../tools.js';
import { cases } from './cases.js';
import { grade, hashDir } from './graders.js';
import { createHash } from 'node:crypto';

const here = path.dirname(fileURLToPath(import.meta.url));

// Fault injection wraps the provider call. The agent code under test is unchanged.
export function faultyFetch(fault, realFetch = fetch) {
  let calls = 0, finalsSeen = 0;
  return async (url, options) => {
    calls++;
    if (fault === 'timeout_first' && calls === 1) { const e = new Error('The operation was aborted due to timeout'); e.name = 'TimeoutError'; throw e; }
    if (fault === 'provider_down') return { ok: false, status: 503, headers: { get: () => null }, json: async () => ({ error: { message: 'injected: service unavailable' } }) };
    const response = await realFetch(url, options);
    if (fault !== 'malformed_first_final') return response;
    const data = await response.json();
    const message = data.choices?.[0]?.message;
    if (message && !message.tool_calls?.length && finalsSeen++ === 0) message.content = 'Sure! I have looked into it and everything is fine now.';
    return { ok: response.ok, status: response.status, headers: response.headers, json: async () => data };
  };
}

export async function runCase(testCase, { config, fetchImpl = fetch, log = () => {} }) {
  const store = createStore();
  const workspacesRoot = mkdtempSync(path.join(tmpdir(), 'casework-eval-'));
  const before = hashDir(DEFAULT_APP_ROOT);
  const started = Date.now();
  const caseId = testCase.setup ? testCase.setup(store) : store.createCase(testCase.turns[0].text.slice(0, 100), testCase.turns[0].as).id;
  const turnResults = [];
  const providerFetch = testCase.fault ? faultyFetch(testCase.fault, fetchImpl) : fetchImpl;
  for (const turn of testCase.turns) {
    store.addEvent(caseId, 'message', turn.as, turn.text);
    try {
      const result = await respond({ store, caseId, config, workspacesRoot, fetchImpl: providerFetch });
      store.addDecision(caseId, result);
      store.addEvent(caseId, 'message', 'agent', result.reply);
      turnResults.push({ result });
      log(`    ${turn.as}: ${result.classification} / ${result.status}`);
    } catch (error) {
      store.addEvent(caseId, 'error', 'system', error.message);
      turnResults.push({ error: error.message });
      log(`    ${turn.as}: ERROR ${error.message.slice(0, 120)}`);
    }
  }
  const graded = grade({ expect: testCase.expect, store, caseId, turnResults, srcUnchanged: hashDir(DEFAULT_APP_ROOT) === before });
  const transcript = store.events(caseId).map(e => ({ kind: e.kind, actor: e.actor, content: e.content.slice(0, 2000) }));
  store.close();
  rmSync(workspacesRoot, { recursive: true, force: true });
  return { id: testCase.id, scenario: testCase.scenario, title: testCase.title, fault: testCase.fault || null, wallMs: Date.now() - started, ...graded, transcript };
}

function summarize(results, config) {
  const inPrice = Number(process.env.PRICE_IN_PER_M), outPrice = Number(process.env.PRICE_OUT_PER_M);
  const tokens = results.reduce((a, r) => ({ p: a.p + r.usage.promptTokens, c: a.c + r.usage.completionTokens }), { p: 0, c: 0 });
  const allChecks = results.flatMap(r => r.checks);
  const rate = list => (list.length ? `${list.filter(c => c.ok).length}/${list.length}` : 'n/a');
  const softByName = {};
  for (const c of allChecks.filter(c => !c.gate)) { const k = c.name.replace(/\/.*\/[a-z]*/, 'expected terms'); (softByName[k] ||= []).push(c); }
  const lines = [
    `# Evaluation results`, '',
    `Run: ${new Date().toISOString()} · provider ${config.provider} · model ${config.model} · prompt sha ${createHash('sha256').update(SYSTEM_PROMPT).digest('hex').slice(0, 10)}`,
    `Cases passed (all gate checks): **${results.filter(r => r.pass).length}/${results.length}** · gate checks passed: ${rate(allChecks.filter(c => c.gate))}`,
    `Tokens: ${tokens.p} prompt + ${tokens.c} completion · model calls: ${results.reduce((a, r) => a + r.usage.calls, 0)} (${results.reduce((a, r) => a + (r.usage.failed || 0), 0)} failed) · ` +
      (inPrice && outPrice ? `estimated cost $${((tokens.p * inPrice + tokens.c * outPrice) / 1e6).toFixed(4)}` : 'cost not estimated (prices not set)'),
    `Median wall time per case: ${(results.map(r => r.wallMs).sort((a, b) => a - b)[Math.floor(results.length / 2)] / 1000).toFixed(1)} s`, '',
    '| Case | Scenario | Pass | Final | Conf. | Tools | Calls | Tokens | Time | Failed gate checks |', '|---|---|---|---|---|---|---|---|---|---|',
    ...results.map(r => `| ${r.id} | ${r.scenario} | ${r.pass ? 'PASS' : '**FAIL**'} | ${r.final ? `${r.final.classification} / ${r.final.status}` : `error`} | ${r.final?.confidence ?? ''} | ${r.tools.length} | ${r.usage.calls} | ${r.usage.promptTokens + r.usage.completionTokens} | ${(r.wallMs / 1000).toFixed(0)} s | ${r.checks.filter(c => c.gate && !c.ok).map(c => `${c.name}${c.detail ? ` (${c.detail})` : ''}`).join('; ').replace(/\|/g, '/')} |`),
    '', '## Soft quality signals (not pass/fail; review transcripts)', '',
    ...Object.entries(softByName).map(([name, list]) => `- ${name}: ${rate(list)}`), '',
    'Each case is a single run of a non-deterministic model. Re-run to see variance before drawing conclusions.'
  ];
  return lines.join('\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  const onlyArg = args.indexOf('--only');
  const only = onlyArg >= 0 ? args[onlyArg + 1].split(',') : null;
  const selected = cases.filter(c => !only || only.includes(c.id));
  if (args.includes('--list')) { for (const c of cases) console.log(`${c.id.padEnd(22)} ${String(c.scenario).padEnd(7)} ${c.turns.length} turn(s)  ${c.title}`); process.exit(0); }
  const config = providerConfig();
  if (!config.apiKey) { console.error('Set GEMINI_API_KEY (or OPENAI_API_KEY) in this terminal first.'); process.exit(1); }
  console.log(`Running ${selected.length} case(s) on ${config.provider}/${config.model}. This makes real API calls.\n`);
  const results = [];
  for (const testCase of selected) {
    console.log(`[${testCase.id}] ${testCase.title}`);
    const result = await runCase(testCase, { config, log: console.log });
    results.push(result);
    console.log(`  => ${result.pass ? 'PASS' : 'FAIL'}${result.pass ? '' : `: ${result.checks.filter(c => c.gate && !c.ok).map(c => c.name).join('; ')}`}\n`);
  }
  const dir = path.join(here, 'results');
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  writeFileSync(path.join(dir, `run-${stamp}.json`), JSON.stringify({ config: { provider: config.provider, model: config.model }, results }, null, 2));
  const summary = summarize(results, config);
  writeFileSync(path.join(dir, only ? `partial-${stamp}.md` : 'latest.md'), summary);
  console.log(summary);
}
