// Scenario 2 and 4 mechanics plus role-based access. The rules tested here are enforced in code
// (store.js, tools.js, server.js), so they hold whatever the model says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../store.js';
import { createToolbox } from '../tools.js';
import { createApp } from '../server.js';

const msg = (store, caseId, actor, content) => store.addEvent(caseId, 'message', actor, content);
const goodPrd = { title: 'Report download', problem: 'Ops leads rebuild collection reports by hand every morning.', users: 'Collections operations leads', successMetrics: ['Time to produce the daily report drops from 45 to 5 minutes'], openQuestions: ['Unknown: how many leads use it daily'], acceptanceCriteria: ['A lead can download the previous day report as CSV'] };

test('requirements: different stakeholder -> conflict, nothing overwritten; same stakeholder -> revision', () => {
  const store = createStore();
  const c = store.createCase('Download reports', 'riya');
  assert.equal(store.recordRequirement(c.id, { key: 'export-format', text: 'Export as CSV', stakeholder: 'riya' }).outcome, 'recorded');
  assert.equal(store.recordRequirement(c.id, { key: 'export-format', text: 'Export as csv', stakeholder: 'riya' }).outcome, 'unchanged');
  assert.equal(store.recordRequirement(c.id, { key: 'export-format', text: 'Export as CSV with a header row', stakeholder: 'riya' }).outcome, 'revised_by_same_stakeholder');
  const clash = store.recordRequirement(c.id, { key: 'export-format', text: 'Export as Excel only', stakeholder: 'vikram' });
  assert.equal(clash.outcome, 'conflict');
  assert.deepEqual(store.requirements(c.id).map(r => [r.version, r.status]), [[1, 'superseded'], [2, 'disputed'], [3, 'disputed']]);
  assert.throws(() => store.db.exec("UPDATE requirements SET text = 'rewritten'"), /immutable/);
  assert.throws(() => store.db.exec('DELETE FROM requirements'), /never deleted/);
  store.close();
});

test('an AGREED requirement stays in force when someone later contradicts it', () => {
  const store = createStore();
  const c = store.createCase('Download reports', 'riya');
  const first = store.recordRequirement(c.id, { key: 'access', text: 'Only team leads can download', stakeholder: 'riya' }).requirement;
  store.agreeRequirement(c.id, first.id, 'arjun');
  const later = store.recordRequirement(c.id, { key: 'access', text: 'Every agent can download', stakeholder: 'vikram' });
  assert.equal(later.outcome, 'conflict_with_agreed');
  assert.equal(store.getRequirement(first.id).status, 'agreed');
  assert.equal(later.requirement.status, 'disputed');
  assert.equal(store.conflicts(c.id)[0].status, 'open');
  store.resolveConflict(c.id, later.conflict.id, first.id, 'arjun', 'Customer data stays with leads');
  assert.equal(store.getRequirement(first.id).status, 'agreed');
  assert.equal(store.getRequirement(later.requirement.id).status, 'superseded');
  assert.ok(store.events(c.id).some(e => e.actor === 'arjun' && /Resolved conflict on "access"/.test(e.content)));
  store.close();
});

test('product tools: attribution check, draft vs ready PRD, approval gate, tickets gate, stale approval on new version', async () => {
  const store = createStore();
  const c = store.createCase('Download reports', 'riya');
  msg(store, c.id, 'riya', 'We need to download the daily collections report as CSV.');
  msg(store, c.id, 'vikram', 'It must be Excel, not CSV.');
  const tools = createToolbox({ store, caseId: c.id, history: store.events(c.id) });

  assert.match((await tools.run('record_requirement', { key: 'export-format', text: 'CSV download', stakeholder: 'arjun' })).error, /wrote in this case/);
  assert.match((await tools.run('record_requirement', { key: 'Export Format', text: 'CSV download', stakeholder: 'riya' })).error, /kebab-case/);
  await tools.run('record_requirement', { key: 'export-format', text: 'Daily collections report downloadable as CSV', stakeholder: 'riya' });
  const clash = await tools.run('record_requirement', { key: 'export-format', text: 'Daily collections report downloadable as Excel', stakeholder: 'vikram' });
  assert.equal(clash.outcome, 'conflict');
  assert.match(clash.note, /do not pick one yourself/);

  const draft = await tools.run('draft_prd', goodPrd);
  assert.equal(draft.ready, false);
  assert.ok(draft.gaps.some(g => /open conflict/.test(g)));
  assert.match(store.latestPrd(c.id).content, /Open conflicts[\s\S]*export-format: "Daily collections report downloadable as CSV" \(riya\) vs/);
  assert.match((await tools.run('request_approval', { subject: 'prd', note: 'please' })).error, /draft/);

  // The PM decides (through the app, simulated here via the store).
  const conflict = store.conflicts(c.id)[0];
  store.resolveConflict(c.id, conflict.id, conflict.existing_id, 'arjun', 'CSV opens in Excel too');
  const ready = await tools.run('draft_prd', goodPrd);
  assert.equal(ready.ready, true, JSON.stringify(ready.gaps));
  assert.equal(ready.version, 2);
  const requested = await tools.run('request_approval', { subject: 'prd', note: 'v2 ready' });
  assert.equal(requested.approval.required_role, 'pm');
  assert.match((await tools.run('create_tickets', { tickets: [{ title: 't', description: 'd', acceptanceCriteria: 'a' }] })).error, /not approved/);

  store.decideApproval(c.id, requested.approval.id, 'arjun', 'approved', 'Looks good');
  const created = await tools.run('create_tickets', { tickets: [{ title: 'CSV export endpoint', description: 'Add download', acceptanceCriteria: 'CSV matches finance totals' }] });
  assert.equal(created.created.length, 1);

  // A new PRD version needs a new approval: tickets are refused again.
  await tools.run('draft_prd', { ...goodPrd, title: 'Report download v3' });
  assert.match((await tools.run('create_tickets', { tickets: [{ title: 't', description: 'd', acceptanceCriteria: 'a' }] })).error, /v3 is not approved/);
  assert.equal(store.prds(c.id).length, 3);
  store.close();
});

test('compliance approval: requested by the agent, decided only by Compliance', async () => {
  const store = createStore();
  const c = store.createCase('Calls after 7 PM', 'riya');
  msg(store, c.id, 'riya', 'Please allow calls until 21:00.');
  const tools = createToolbox({ store, caseId: c.id, history: store.events(c.id) });
  const r = await tools.run('request_approval', { subject: 'compliance_change', note: 'Extend calling window to 21:00 for campaign X' });
  assert.equal(r.approval.required_role, 'compliance');
  assert.match(r.note, /does not change configuration/);
  store.close();
});

async function withServer(fn) {
  const store = createStore();
  const agent = async () => ({ classification: 'Feature', status: 'Needs input', confidence: 0.5, reasoning: 'r', reply: 'ok', actions: [] });
  const server = createApp({ store, agent });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (path, as, data) => fetch(base + path, { method: data ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(as ? { 'X-Demo-User': as } : {}) }, body: data ? JSON.stringify(data) : undefined });
  try { await fn({ store, call }); } finally { await new Promise(resolve => server.close(resolve)); store.close(); }
}

test('RBAC: permissions are checked on the server for every human action', async () => {
  await withServer(async ({ store, call }) => {
    assert.equal((await call('/api/cases', 'mallory')).status, 401);
    const created = await (await call('/api/cases', 'riya', { message: 'We need report downloads' })).json();
    const id = created.case.id;
    assert.equal(created.case.created_by, 'riya');
    assert.equal((await call(`/api/cases/${id}/messages`, 'vikram', { message: 'Excel only please' })).status, 200);

    const req = store.recordRequirement(id, { key: 'export-format', text: 'CSV download', stakeholder: 'riya' }).requirement;
    assert.equal((await call(`/api/cases/${id}/requirements/${req.id}?action=agree`, 'riya', {})).status, 403);
    assert.equal((await call(`/api/cases/${id}/requirements/${req.id}?action=agree`, 'arjun', {})).status, 200);

    const clash = store.recordRequirement(id, { key: 'export-format', text: 'Excel download', stakeholder: 'vikram' });
    assert.equal((await call(`/api/cases/${id}/conflicts/${clash.conflict.id}`, 'meera', { keepRequirementId: req.id, note: 'x' })).status, 403);
    assert.equal((await call(`/api/cases/${id}/conflicts/${clash.conflict.id}`, 'arjun', { keepRequirementId: req.id })).status, 400);
    const resolved = await (await call(`/api/cases/${id}/conflicts/${clash.conflict.id}`, 'arjun', { keepRequirementId: req.id, note: 'CSV opens in Excel' })).json();
    assert.equal(resolved.product.conflicts[0].status, 'resolved');

    const compliance = store.requestApproval(id, { subject: 'compliance_change', subjectRef: 'window', requiredRole: 'compliance' }).approval;
    assert.equal((await call(`/api/cases/${id}/approvals/${compliance.id}`, 'arjun', { decision: 'approved', note: 'ok' })).status, 403);
    assert.equal((await call(`/api/cases/${id}/approvals/${compliance.id}`, 'kabir', { decision: 'approved', note: 'Approved per CP-7 review' })).status, 200);

    assert.equal((await call(`/api/cases/${id}/resolution`, 'vikram', { status: 'Resolved', note: 'done' })).status, 403);
    assert.equal((await call(`/api/cases/${id}/resolution`, 'riya', { status: 'Resolved', note: 'Verified the download works' })).status, 200);
    const view = await (await call(`/api/cases/${id}`, 'riya')).json();
    assert.ok(view.events.some(e => e.actor === 'kabir' && e.kind === 'human_action'));
    assert.deepEqual(view.events.filter(e => e.kind === 'message' && e.actor !== 'agent').map(e => e.actor), ['riya', 'vikram']);
  });
});
