const byId = id => document.getElementById(id);
const state = { cases: [], current: null, events: [], decisions: [], usage: null, product: null, users: [], me: null, busy: false };
const conversation = byId('conversation');
const welcome = byId('welcome');

// Demo identity (see auth.js on the server): the chosen user is sent as X-Demo-User. Not authentication.
function savedUser() { try { return localStorage.getItem('casework-user') || 'riya'; } catch { return 'riya'; } }
function saveUser(id) { try { localStorage.setItem('casework-user', id); } catch { /* storage unavailable: keep in memory */ } }
let currentUserId = savedUser();

async function request(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { ...(options.headers || {}), 'X-Demo-User': currentUserId } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed');
  return data;
}
const post = (path, body) => request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}
const userName = id => { const u = state.users.find(x => x.id === id); return u ? `${u.name} · ${u.title}` : id; };
const caseNo = id => `#${String(id).padStart(3, '0')}`;

function setBusy(value) {
  state.busy = value;
  byId('send').disabled = value;
  byId('send').textContent = value ? 'Working...' : 'Send message ↑';
  byId('new-case').disabled = value;
  byId('resolution').disabled = value;
  document.querySelectorAll('.case-list button, .examples button, .product-section button').forEach(button => { button.disabled = value; });
}
async function loadUsers() {
  const data = await request('/api/users');
  state.users = data.users; state.me = data.me;
  const select = byId('user-select');
  select.replaceChildren(...state.users.map(u => { const o = node('option', '', `${u.name} (${u.role})`); o.value = u.id; return o; }));
  select.value = state.me.id;
}
async function refreshList() {
  const data = await request('/api/cases');
  state.cases = data.cases;
  byId('mode-label').textContent = data.mode === 'none' ? 'No AI key set: agent unavailable' : `${data.mode === 'gemini' ? 'Gemini' : 'OpenAI'} · ${data.model}`;
  byId('case-count').textContent = state.cases.length;
  byId('side-count').textContent = state.cases.length;
  const list = byId('case-list');
  list.replaceChildren();
  if (!state.cases.length) list.append(node('p', 'no-cases', 'Your cases will appear here.'));
  for (const item of state.cases) {
    const button = node('button', `case-link${item.id === state.current?.id ? ' active' : ''}`);
    button.append(node('span', 'case-link-id', caseNo(item.id)), node('span', 'case-link-title', item.title));
    button.addEventListener('click', () => openCase(item.id));
    button.disabled = state.busy;
    list.append(button);
  }
}
async function openCase(id) {
  try { applyCase(await request(`/api/cases/${id}`)); render(); await refreshList(); } catch (error) { showError(error.message); }
}
function applyCase(data) {
  state.current = data.case; state.events = data.events; state.decisions = data.decisions || []; state.usage = data.usage || null; state.product = data.product || null;
}

function render() {
  const item = state.current;
  byId('breadcrumb').textContent = item ? `Case ${caseNo(item.id)}` : 'All cases';
  byId('case-number').textContent = item ? ` / ${caseNo(item.id)} · raised by ${userName(item.created_by)}` : '';
  byId('case-title').textContent = item?.title || 'Start with the problem';
  byId('case-status').textContent = item?.status.toUpperCase() || 'NEW CASE';
  byId('classification').lastElementChild.textContent = item?.classification === 'Unclassified' || !item ? 'Not yet classified' : item.classification;
  const decision = state.decisions.at(-1);
  byId('reasoning').textContent = decision ? `${decision.reasoning}${decision.confidence != null ? ` (confidence ${Math.round(decision.confidence * 100)}%)` : ''}` : 'Classification and reasoning will appear here as the case develops.';
  const changes = state.decisions.filter(d => d.classification !== d.previous_classification);
  byId('class-history').replaceChildren(...changes.map(d => node('li', '', `${d.previous_classification} → ${d.classification}`)));
  const u = state.usage;
  byId('usage').textContent = u && u.calls ? `${u.calls} model calls${u.failed ? ` (${u.failed} failed)` : ''} · ${u.promptTokens + u.completionTokens} tokens · ${(u.latencyMs / 1000).toFixed(1)} s` : '';
  byId('workflow-status').textContent = item?.status || 'Awaiting a request';
  byId('workflow-caption').textContent = item ? 'Updated as the case develops' : 'No action taken yet';
  const canResolve = item && (state.me?.role === 'admin' || item.created_by === state.me?.id);
  byId('resolution').hidden = !canResolve;
  byId('resolution').textContent = item?.status === 'Resolved' ? 'Reopen case' : 'Mark as resolved';

  conversation.replaceChildren();
  if (!item) conversation.append(welcome);
  else {
    for (const event of state.events.filter(e => e.kind === 'message' || e.kind === 'error' || (e.kind === 'human_action' && e.actor !== 'system'))) {
      const human = event.actor !== 'agent' && event.actor !== 'system';
      const row = node('div', `message-row ${human ? 'requester' : 'assistant'}`);
      const icon = node('div', `message-avatar ${human ? 'person' : ''}`, human ? (state.users.find(x => x.id === event.actor)?.name[0] || '?') : '✳');
      const body = node('div', 'message-body');
      const label = event.kind === 'error' ? 'SYSTEM' : event.kind === 'human_action' ? `${userName(event.actor).toUpperCase()} · ACTION` : human ? userName(event.actor).toUpperCase() : 'CASEWORK';
      body.append(node('div', 'message-meta', label), node('div', `message-bubble${event.kind === 'error' ? ' error' : ''}${event.kind === 'human_action' ? ' action' : ''}`, event.content));
      row.append(icon, body); conversation.append(row);
    }
  }
  renderProduct();

  const activity = byId('activity');
  const events = state.events.filter(e => e.kind !== 'message').reverse();
  byId('event-count').textContent = events.length;
  activity.replaceChildren();
  if (!events.length) { activity.className = 'activity-empty'; activity.textContent = 'Decisions and evidence will appear here.'; }
  else {
    activity.className = 'activity-list';
    for (const event of events) {
      const details = node('details', 'activity-event');
      const title = event.kind === 'tool' ? `Tool: ${event.content.split(' ')[0]}` : event.kind === 'human_action' ? `Human action · ${event.actor}` : ({ decision: 'Decision recorded', error: 'Problem recorded' })[event.kind] || event.kind;
      details.append(node('summary', '', title), node('p', '', event.content)); activity.append(details);
    }
  }
  conversation.scrollTop = conversation.scrollHeight;
}

// Product panel: requirements, conflicts, PRD, approvals, tickets. Buttons only appear for roles the
// server will accept, but the server checks again (the UI is a convenience, not the control).
function renderProduct() {
  const section = byId('product-section');
  const p = state.product;
  const box = byId('product');
  box.replaceChildren();
  const any = p && (p.requirements.length || p.prd || p.approvals.length || p.tickets.length);
  section.hidden = !any;
  if (!any) return;
  const role = state.me?.role;
  const isPm = role === 'pm' || role === 'admin';
  const heading = text => box.append(node('div', 'product-heading', text));
  const button = (label, onClick) => { const b = node('button', 'mini-button', label); b.addEventListener('click', onClick); b.disabled = state.busy; return b; };

  const live = p.requirements.filter(r => r.status !== 'superseded');
  if (live.length) {
    heading('REQUIREMENTS');
    for (const r of live) {
      const row = node('div', 'product-row');
      row.append(node('span', `badge ${r.status}`, r.status), node('span', '', ` ${r.key} v${r.version}: ${r.text} — ${r.stakeholder}`));
      if (r.status === 'proposed' && isPm) row.append(button('Agree', () => act(`/api/cases/${state.current.id}/requirements/${r.id}?action=agree`, {})));
      box.append(row);
    }
  }
  const open = p.conflicts.filter(c => c.status === 'open');
  if (open.length) {
    heading('OPEN CONFLICTS (PM DECIDES)');
    for (const c of open) {
      for (const id of [c.existing_id, c.incoming_id]) {
        const r = p.requirements.find(x => x.id === id);
        const row = node('div', 'product-row conflict');
        row.append(node('span', '', `${c.key}: "${r.text}" — ${r.stakeholder}`));
        if (isPm) row.append(button('Keep this', () => { const note = prompt('Why this one? (recorded in the audit log)'); if (note) act(`/api/cases/${state.current.id}/conflicts/${c.id}`, { keepRequirementId: id, note }); }));
        box.append(row);
      }
    }
  }
  if (p.prd) {
    heading('PRD');
    const row = node('div', 'product-row');
    row.append(node('span', `badge ${p.prd.ready ? 'agreed' : 'proposed'}`, p.prd.ready ? 'ready' : 'draft'), node('span', '', ` version ${p.prd.version}`), button('View', () => { byId('prd-content').textContent = p.prd.content; byId('prd-dialog').showModal(); }));
    box.append(row);
  }
  if (p.approvals.length) {
    heading('APPROVALS');
    for (const a of p.approvals) {
      const row = node('div', 'product-row');
      row.append(node('span', `badge ${a.status}`, a.status), node('span', '', ` ${a.subject} ${a.subject_ref} · needs ${a.required_role}${a.decided_by ? ` · by ${a.decided_by}` : ''}`));
      if (a.status === 'pending' && (role === a.required_role || role === 'admin')) {
        for (const decision of ['approved', 'rejected']) row.append(button(decision === 'approved' ? 'Approve' : 'Reject', () => { const note = prompt(`Note for ${decision === 'approved' ? 'approval' : 'rejection'} (recorded)`); if (note) act(`/api/cases/${state.current.id}/approvals/${a.id}`, { decision, note }); }));
      }
      box.append(row);
    }
  }
  if (p.tickets.length) {
    heading('TICKETS');
    for (const t of p.tickets) box.append(node('div', 'product-row', `TCK-${t.id} · ${t.title} (from PRD v${t.prd_version}, ${t.status})`));
  }
}
async function act(path, body) {
  try { applyCase(await post(path, body)); render(); } catch (error) { showError(error.message); }
}

function showError(message) { byId('composer-hint').textContent = message; byId('composer-hint').classList.add('error-text'); }
async function submitMessage(text) {
  if (state.busy || !text.trim()) return;
  setBusy(true); byId('composer-hint').textContent = 'The agent is working on your case (this can take a minute)...'; byId('composer-hint').classList.remove('error-text');
  try {
    applyCase(await post(state.current ? `/api/cases/${state.current.id}/messages` : '/api/cases', { message: text }));
    byId('message').value = ''; render(); await refreshList();
    byId('composer-hint').textContent = 'Details help us find the right next step';
  } catch (error) { showError(error.message); }
  finally { setBusy(false); }
}
byId('message-form').addEventListener('submit', event => { event.preventDefault(); submitMessage(byId('message').value); });
byId('new-case').addEventListener('click', () => { state.current = null; state.events = []; state.decisions = []; state.usage = null; state.product = null; render(); refreshList(); byId('message').focus(); });
document.querySelectorAll('[data-example]').forEach(button => button.addEventListener('click', () => submitMessage(button.dataset.example)));
byId('resolution').addEventListener('click', () => {
  const reopen = state.current.status === 'Resolved';
  byId('dialog-title').textContent = reopen ? 'Reopen this case' : 'Confirm resolution';
  byId('dialog-description').textContent = reopen ? 'What still needs attention?' : 'What did you check to confirm the problem is solved?';
  byId('resolution-note').value = ''; byId('resolution-dialog').showModal();
});
byId('cancel-resolution').addEventListener('click', () => byId('resolution-dialog').close());
byId('close-prd').addEventListener('click', () => byId('prd-dialog').close());
byId('resolution-form').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    applyCase(await post(`/api/cases/${state.current.id}/resolution`, { status: state.current.status === 'Resolved' ? 'Investigating' : 'Resolved', note: byId('resolution-note').value }));
    byId('resolution-dialog').close(); render(); await refreshList();
  } catch (error) { showError(error.message); }
});
byId('user-select').addEventListener('change', async event => {
  currentUserId = event.target.value; saveUser(currentUserId);
  await loadUsers();
  if (state.current) await openCase(state.current.id); else render();
});
loadUsers().then(refreshList).then(render).catch(error => showError(error.message));
