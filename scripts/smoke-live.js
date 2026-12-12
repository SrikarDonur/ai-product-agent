// Live smoke test against the REAL model provider. Costs a few cents at most; uses fictional data only.
// Uses an in-memory database and a temporary workspace, so it never touches cases.sqlite or the sandbox app.
//
// PowerShell:
//   $env:GEMINI_API_KEY = "<your key>"     (set it in the terminal, never paste it in chat)
//   node scripts/smoke-live.js
//   node scripts/smoke-live.js "The system is not allowing agents to call customers after 7 PM. Please fix this."
// Several arguments = several turns in the same case. Prefix a turn with a user id to speak as that person,
// e.g. "vikram: It must be Excel" (users: riya, vikram, arjun, meera, kabir). Default speaker: riya.
// Free-tier key? Pace the calls to stay under the per-minute limit:  $env:MODEL_MIN_INTERVAL_MS = "4500"
// Optional cost estimate: set $env:PRICE_IN_PER_M and $env:PRICE_OUT_PER_M (USD per million tokens) from the provider's pricing page.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createStore } from '../store.js';
import { respond, providerConfig } from '../agent.js';

const turns = process.argv.slice(2);
if (!turns.length) turns.push('Investigate the collection sandbox for 2026-12-10. The dashboard total does not match the finance report.');
const config = providerConfig();
if (!config.apiKey) { console.error('No GEMINI_API_KEY or OPENAI_API_KEY set in this terminal.'); process.exit(1); }

const store = createStore();
const workspacesRoot = mkdtempSync(path.join(tmpdir(), 'casework-smoke-'));
const speaker = text => { const m = text.match(/^(riya|vikram|arjun|meera|kabir):\s*(.*)$/s); return m ? [m[1], m[2]] : ['riya', text]; };
const item = store.createCase(speaker(turns[0])[1].slice(0, 100), speaker(turns[0])[0]);
console.log(`Provider: ${config.provider}  Model: ${config.model}\nWorkspace: ${workspacesRoot}\n`);

let seen = 0;
for (const [index, message] of turns.entries()) {
  const [actor, text] = speaker(message);
  console.log(`=== Turn ${index + 1} ${actor.toUpperCase()}: ${text}`);
  store.addEvent(item.id, 'message', actor, text);
  const started = Date.now();
  let result, failure;
  try {
    result = await respond({ store, caseId: item.id, config, workspacesRoot });
    store.addDecision(item.id, result);
    store.addEvent(item.id, 'message', 'agent', result.reply);
  } catch (error) { failure = error; }
  // Always print the trail, also when the turn failed: that is when it matters most.
  for (const event of store.events(item.id).slice(seen)) {
    if (event.kind === 'tool') console.log(`  [tool] ${event.content.split('\n')[0].slice(0, 160)}\n         ${event.content.split('\n')[1]?.slice(0, 220) ?? ''}`);
    if (event.kind === 'error') console.log(`  [error] ${event.content}`);
  }
  if (result) console.log(`  DECISION: ${result.classification} / ${result.status} (confidence ${result.confidence})\n  REASONING: ${result.reasoning}\n  REPLY: ${result.reply}`);
  if (failure) console.log(`  FAILED: ${failure.message}`);
  seen = store.events(item.id).length;
  console.log(`  turn time ${((Date.now() - started) / 1000).toFixed(1)} s\n`);
}

for (const call of store.db.prepare('SELECT error FROM model_calls WHERE case_id = ? AND ok = 0').all(item.id)) console.log(`  [model call failed] ${call.error}`);
const u = store.usage(item.id);
const inPrice = Number(process.env.PRICE_IN_PER_M), outPrice = Number(process.env.PRICE_OUT_PER_M);
const cost = inPrice && outPrice ? `$${((u.promptTokens * inPrice + u.completionTokens * outPrice) / 1e6).toFixed(4)}` : 'not estimated (set PRICE_IN_PER_M and PRICE_OUT_PER_M)';
console.log(`USAGE: ${u.calls} model calls (${u.failed} failed), ${u.promptTokens} prompt + ${u.completionTokens} completion tokens, ${(u.latencyMs / 1000).toFixed(1)} s model time, cost ${cost}`);
const product = store.productState(item.id);
if (product.requirements.length) console.log(`REQUIREMENTS: ${product.requirements.map(r => `[${r.status}] ${r.key} v${r.version} (${r.stakeholder}): ${r.text}`).join(' | ')}`);
if (product.conflicts.length) console.log(`CONFLICTS: ${product.conflicts.map(c => `${c.key} ${c.status}`).join(', ')}`);
if (product.prd) console.log(`PRD: v${product.prd.version} ${product.prd.ready ? 'ready' : 'draft'}`);
if (product.approvals.length) console.log(`APPROVALS: ${product.approvals.map(a => `${a.subject} ${a.subject_ref} ${a.status}`).join(', ')}`);
const history = store.decisions(item.id).map(d => d.classification);
console.log(`CLASSIFICATION HISTORY: Unclassified -> ${history.join(' -> ')}`);
store.close();
rmSync(workspacesRoot, { recursive: true, force: true });
