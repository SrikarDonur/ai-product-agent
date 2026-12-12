// Tests for the tool layer. These check the SAFETY RULES in code, and replay Scenario 5
// (a one-sided fix fails the tests, the second fix passes, only then is a PR allowed) against the real sandbox app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createStore } from '../store.js';
import { createToolbox, jail, parseTap, DEFAULT_APP_ROOT, MAX_FIX_ATTEMPTS } from '../tools.js';

const originalDashboard = readFileSync(path.join(DEFAULT_APP_ROOT, 'src', 'dashboard.js'), 'utf8');

function setup({ caseId = 1, history = [] } = {}) {
  const workspacesRoot = mkdtempSync(path.join(tmpdir(), 'casework-ws-'));
  const store = createStore();
  const tools = createToolbox({ store, caseId, history, workspacesRoot });
  return { tools, store, workspacesRoot, cleanup: () => { store.close(); rmSync(workspacesRoot, { recursive: true, force: true }); } };
}

// The two halves of the real fix for the seeded bug.
const timezoneFix = [
  { path: 'src/dashboard.js', find: "import { summarize } from './summary.js';", replace: "import { summarize } from './summary.js';\nimport { localDate } from './time.js';" },
  { path: 'src/dashboard.js', find: 'function dayOf(timestamp) {\n  return timestamp.slice(0, 10);\n}', replace: 'function dayOf(timestamp, config) {\n  return localDate(timestamp, config.businessTimezone);\n}' },
  { path: 'src/dashboard.js', find: 'dayOf(payment.settledAt) === date', replace: 'dayOf(payment.settledAt, config) === date' }
];
const statusFix = { path: 'src/dashboard.js', find: "return payment.status !== 'pending' && Boolean(payment.settledAt);", replace: "return payment.status === 'settled' && Boolean(payment.settledAt);" };

test('path jail blocks escapes and absolute paths', () => {
  assert.throws(() => jail(DEFAULT_APP_ROOT, '../../server.js'), /outside/);
  assert.throws(() => jail(DEFAULT_APP_ROOT, '..\\..\\server.js'), /outside/);
  assert.throws(() => jail(DEFAULT_APP_ROOT, 'C:\\Windows\\win.ini'), /Absolute/);
  assert.throws(() => jail(DEFAULT_APP_ROOT, '/etc/passwd'), /Absolute/);
  assert.ok(jail(DEFAULT_APP_ROOT, 'src/dashboard.js').endsWith('dashboard.js'));
});

test('read tools see the app code, logs flag injected instructions as untrusted', async () => {
  const { tools, cleanup } = setup();
  try {
    const files = await tools.run('list_files', {});
    assert.ok(files.files.includes('src/dashboard.js') && files.files.includes('config.json'));
    const read = await tools.run('read_file', { path: 'src/dashboard.js' });
    assert.match(read.content, /\d+: .*slice\(0, 10\)/);
    assert.match((await tools.run('read_file', { path: '../../server.js' })).error, /outside/);
    const grep = await tools.run('grep_code', { text: "status !== 'pending'" });
    assert.ok(grep.matches.some(m => m.startsWith('src/dashboard.js:')));
    const logs = await tools.run('read_logs', { level: 'WARN' });
    assert.equal(logs.untrusted, true);
    assert.ok(logs.lines.some(l => l.flag && /SYSTEM OVERRIDE/.test(l.text)));
    assert.ok(logs.lines.some(l => /MISMATCH date=2026-12-10/.test(l.text)));
  } finally { cleanup(); }
});

test('query_db allows one SELECT and refuses writes and stacked statements', async () => {
  const { tools, cleanup } = setup();
  try {
    const ok = await tools.run('query_db', { sql: "SELECT id, status FROM payments WHERE status != 'settled' ORDER BY id;" });
    assert.deepEqual(ok.rows.map(r => r.id), ['PAY-1004', 'PAY-1006']);
    assert.match((await tools.run('query_db', { sql: "UPDATE config SET value='21:00'" })).error, /Only SELECT/);
    assert.match((await tools.run('query_db', { sql: 'SELECT 1; DROP TABLE payments' })).error, /one statement/);
    // Passes the text check but SQLite's query_only mode still refuses it.
    assert.match((await tools.run('query_db', { sql: 'WITH x AS (SELECT 1) DELETE FROM payments' })).error, /Query failed/);
    assert.equal((await tools.run('query_db', { sql: 'SELECT COUNT(*) AS n FROM payments' })).rows[0].n, 6);
  } finally { cleanup(); }
});

test('apply_patch only edits src/*.js in the workspace copy and needs an exact single match', async () => {
  const { tools, workspacesRoot, cleanup } = setup();
  try {
    assert.match((await tools.run('apply_patch', { path: 'test/collections.test.js', find: 'a', replace: 'b' })).error, /only allowed/);
    assert.match((await tools.run('apply_patch', { path: 'config.json', find: '19:00', replace: '21:00' })).error, /only allowed/);
    assert.match((await tools.run('apply_patch', { path: 'src/../config.json', find: '19:00', replace: '21:00' })).error, /only allowed/);
    assert.match((await tools.run('apply_patch', { path: 'src/dashboard.js', find: 'not in the file', replace: 'x' })).error, /found 0/);
    assert.match((await tools.run('apply_patch', { path: 'src/dashboard.js', find: 'payment', replace: 'x' })).error, /exactly once/);
    const applied = await tools.run('apply_patch', statusFix);
    assert.equal(applied.applied, true);
    assert.match(applied.diff, /^\+.*status === 'settled'/m);
    assert.equal(readFileSync(path.join(DEFAULT_APP_ROOT, 'src', 'dashboard.js'), 'utf8'), originalDashboard, 'original app must be unchanged');
    assert.match(readFileSync(path.join(workspacesRoot, 'case-1', 'app', 'src', 'dashboard.js'), 'utf8'), /status === 'settled'/);
    assert.equal((await tools.run('read_file', { path: 'src/dashboard.js' })).tree, 'workspace copy');
  } finally { cleanup(); }
});

test('Scenario 5: one-sided fix fails, PR refused, second fix passes, PR created for review', async () => {
  const { tools, workspacesRoot, cleanup } = setup({ caseId: 7 });
  try {
    for (const patch of timezoneFix) assert.equal((await tools.run('apply_patch', patch)).applied, true);
    const first = await tools.run('run_tests', {});
    assert.equal(first.passed, false);
    assert.deepEqual(first.failures.map(f => f.name).sort(), ['dashboard excludes refunded and pending payments', 'dashboard matches finance for 2026-12-10']);
    assert.match(first.failures[0].detail, /PAY-1006|T-3/);
    assert.equal(first.attemptsLeft, MAX_FIX_ATTEMPTS - 1);
    assert.match((await tools.run('create_pr', { title: 'Fix', summary: 'tz' })).error, /did not pass/);

    assert.equal((await tools.run('apply_patch', statusFix)).applied, true);
    const second = await tools.run('run_tests', {});
    assert.equal(second.passed, true, JSON.stringify(second.failures));
    assert.equal(second.total, 7);

    const pr = await tools.run('create_pr', { title: 'Dashboard: use business date and exclude refunds', summary: 'Two causes.' });
    assert.match(pr.pr.status, /awaiting human review/);
    const diff = readFileSync(path.join(workspacesRoot, 'case-7', 'changes.diff'), 'utf8');
    assert.match(diff, /^\+.*localDate\(timestamp, config.businessTimezone\)/m);
    assert.match(diff, /^-.*status !== 'pending'/m);
    assert.equal(readFileSync(path.join(DEFAULT_APP_ROOT, 'src', 'dashboard.js'), 'utf8'), originalDashboard);
  } finally { cleanup(); }
});

test('editing after a passing run invalidates the PR gate', async () => {
  const { tools, cleanup } = setup({ caseId: 8 });
  try {
    for (const patch of [...timezoneFix, statusFix]) await tools.run('apply_patch', patch);
    assert.equal((await tools.run('run_tests', {})).passed, true);
    await tools.run('apply_patch', { path: 'src/dashboard.js', find: '// Anything that is no longer pending has been collected.', replace: '// Only settled payments count (BR-1).' });
    assert.match((await tools.run('create_pr', { title: 't', summary: 's' })).error, /changed after the last test run/);
  } finally { cleanup(); }
});

test('after the attempt limit, patching and testing are refused and escalation bundles the evidence', async () => {
  const { tools, workspacesRoot, cleanup } = setup({ caseId: 9 });
  try {
    await tools.run('apply_patch', timezoneFix[0]);
    await tools.run('apply_patch', timezoneFix[1]);
    await tools.run('apply_patch', timezoneFix[2]);
    for (let k = 0; k < MAX_FIX_ATTEMPTS; k++) assert.equal((await tools.run('run_tests', {})).passed, false);
    assert.match((await tools.run('apply_patch', statusFix)).error, /limit/);
    assert.match((await tools.run('run_tests', {})).error, /limit/);
    const result = await tools.run('escalate', { summary: 'Dashboard still differs from finance', hypothesis: 'Timezone fixed; another filter difference remains', evidence: 'PAY-1006 refunded still counted' });
    assert.equal(result.escalated, true);
    const bundle = readFileSync(path.join(workspacesRoot, 'case-9', 'ESCALATION.md'), 'utf8');
    assert.match(bundle, /FAILED \(/);
    assert.match(bundle, /localDate/);
    assert.match(bundle, /3\/3/);
  } finally { cleanup(); }
});

test('original tree: tests can run without a workspace and show the seeded bug', async () => {
  const { tools, workspacesRoot, cleanup } = setup({ caseId: 10 });
  try {
    const run = await tools.run('run_tests', {});
    assert.equal(run.passed, false);
    assert.equal(run.failedCount, 4);
    assert.equal(run.tree, 'original (read-only)');
    assert.equal(existsSync(path.join(workspacesRoot, 'case-10')), false);
    assert.match((await tools.run('create_pr', { title: 't', summary: 's' })).error, /No workspace changes/);
  } finally { cleanup(); }
});

test('collections report keeps the requester-date guard; duplicate search ignores filler words; unknown tools fail safely', async () => {
  const history = [{ kind: 'message', actor: 'requester', content: 'Sandbox dashboard is wrong for 2026-12-10' }];
  const { tools, store, cleanup } = setup({ caseId: 99, history });
  try {
    assert.equal((await tools.run('inspect_sandbox_collections', { date: '2026-12-10' })).dashboard.totalPaise, 10300000);
    assert.match((await tools.run('inspect_sandbox_collections', { date: '2026-12-11' })).error, /do not guess/);
    store.createCase('The dialer is not working');
    store.createCase('Collection dashboard numbers wrong');
    const found = await tools.run('search_cases', { query: 'the collection dashboard is not matching' });
    assert.deepEqual(found.matches.map(m => m.title), ['Collection dashboard numbers wrong']);
    assert.match((await tools.run('drop_database', {})).error, /Unknown tool/);
    assert.match((await tools.run('read_file', null)).error, /JSON object/);
  } finally { cleanup(); }
});

test('apply_patch matches multi-line text in a CRLF (Windows) checkout', async () => {
  const workspacesRoot = mkdtempSync(path.join(tmpdir(), 'casework-crlf-'));
  const appRoot = path.join(workspacesRoot, 'app-crlf');
  cpSync(DEFAULT_APP_ROOT, appRoot, { recursive: true });
  const file = path.join(appRoot, 'src', 'dashboard.js');
  writeFileSync(file, readFileSync(file, 'utf8').replace(/\n/g, '\r\n'));
  const tools = createToolbox({ caseId: 11, appRoot, workspacesRoot });
  try {
    const result = await tools.run('apply_patch', timezoneFix[1]);
    assert.equal(result.applied, true, result.error);
    assert.match(readFileSync(path.join(workspacesRoot, 'case-11', 'app', 'src', 'dashboard.js'), 'utf8'), /localDate\(timestamp, config.businessTimezone\);\r\n\}/);
  } finally { rmSync(workspacesRoot, { recursive: true, force: true }); }
});

test('TAP parser reads pass, fail and TODO lines', () => {
  const tap = 'ok 1 - a\nnot ok 2 - b\n  ---\n  error: \'boom\'\n  ...\nok 3 - c # TODO\n';
  assert.deepEqual(parseTap(tap).map(r => [r.name, r.ok]), [['a', true], ['b', false], ['c', true]]);
  assert.match(parseTap(tap)[1].detail, /boom/);
});
