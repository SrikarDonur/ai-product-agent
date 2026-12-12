import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createStore } from './store.js';
import { respond, providerConfig } from './agent.js';
import { getCollectionsReport, isValidDate } from './sandbox/collections.js';
import { USERS, userFromRequest, can } from './auth.js';

const root = fileURLToPath(new URL('.', import.meta.url));
const assets = { '/': ['public/index.html', 'text/html; charset=utf-8'], '/app.js': ['public/app.js', 'text/javascript; charset=utf-8'], '/style.css': ['public/style.css', 'text/css; charset=utf-8'], '/sandbox': ['public/sandbox.html', 'text/html; charset=utf-8'], '/sandbox.js': ['public/sandbox.js', 'text/javascript; charset=utf-8'], '/sandbox.css': ['public/sandbox.css', 'text/css; charset=utf-8'] };

function caseView(store, id) {
  return { case: store.getCase(id), events: store.events(id), decisions: store.decisions(id), usage: store.usage(id), product: store.productState(id) };
}

export function createApp({ store, agent = respond }) {
  const active = new Set(); // per-case guard: one agent run at a time
  return http.createServer(async (req, res) => {
    const send = (code, data) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(JSON.stringify(data));
    };
    try {
      const host = req.headers.host || '';
      if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return send(403, { error: 'Local requests only' });
      if (req.headers.origin && req.headers.origin !== `http://${host}`) return send(403, { error: 'Invalid origin' });
      const url = new URL(req.url, `http://${host}`);
      if (req.method === 'GET' && assets[url.pathname]) {
        const [file, type] = assets[url.pathname];
        res.writeHead(200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'" });
        return res.end(await readFile(root + file));
      }

      // Who is asking. Demo identity (see auth.js): an unknown user id is rejected, no header = least privilege.
      const user = userFromRequest(req);
      if (!user) return send(401, { error: 'Unknown user' });

      if (req.method === 'GET' && url.pathname === '/api/users') return send(200, { users: Object.values(USERS), me: user });
      if (req.method === 'GET' && url.pathname === '/api/cases') { const config = providerConfig(); return send(200, { cases: store.listCases(), mode: config.provider, model: config.model, me: user }); }
      if (req.method === 'GET' && url.pathname === '/api/sandbox/collections') {
        const date = url.searchParams.get('date');
        if (!isValidDate(date)) return send(400, { error: 'Date must be a valid YYYY-MM-DD date' });
        return send(200, getCollectionsReport(date));
      }

      const match = url.pathname.match(/^\/api\/cases\/(\d+)(?:\/(messages|resolution|requirements|conflicts|approvals)(?:\/(\d+))?)?$/);
      if (req.method === 'GET' && match && !match[2]) {
        const item = store.getCase(Number(match[1]));
        return item ? send(200, caseView(store, item.id)) : send(404, { error: 'Case not found' });
      }
      if (req.method !== 'POST' || !(url.pathname === '/api/cases' || match?.[2])) return send(404, { error: 'Not found' });
      if (!req.headers['content-type']?.startsWith('application/json')) return send(415, { error: 'JSON required' });
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        if (Buffer.byteLength(raw) > 20000) return send(413, { error: 'Request too large' });
      }
      let body;
      try { body = JSON.parse(raw); } catch { return send(400, { error: 'Invalid JSON' }); }
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 4000) : '';

      let item = match ? store.getCase(Number(match[1])) : null;
      if (match && !item) return send(404, { error: 'Case not found' });
      if (item && active.has(item.id)) return send(409, { error: 'The agent is working on this case; try again in a moment' });
      const subId = match?.[3] ? Number(match[3]) : null;

      // ---- Human-only actions. The agent has no route to any of these. ----
      if (match?.[2] === 'resolution') {
        if (!can(user, 'case.resolve', { caseItem: item })) return send(403, { error: 'Only the person who raised this case (or an admin) can confirm or reopen its resolution' });
        if (!['Resolved', 'Investigating'].includes(body.status) || !note) return send(400, { error: 'A status and confirmation note are required' });
        store.updateCase(item.id, item.classification, body.status);
        store.addEvent(item.id, 'human_action', user.id, `${body.status === 'Resolved' ? 'Confirmed resolved' : 'Reopened'}: ${note}`);
        return send(200, caseView(store, item.id));
      }
      if (match?.[2] === 'requirements' && subId && url.searchParams.get('action') === 'agree') {
        if (!can(user, 'requirement.agree')) return send(403, { error: 'Only a product manager can agree requirements' });
        try { store.agreeRequirement(item.id, subId, user.id); } catch (error) { return send(400, { error: error.message }); }
        return send(200, caseView(store, item.id));
      }
      if (match?.[2] === 'conflicts' && subId) {
        if (!can(user, 'conflict.resolve')) return send(403, { error: 'Only a product manager can resolve a requirement conflict' });
        if (!Number.isInteger(body.keepRequirementId) || !note) return send(400, { error: 'keepRequirementId and a note explaining the decision are required' });
        try { store.resolveConflict(item.id, subId, body.keepRequirementId, user.id, note); } catch (error) { return send(400, { error: error.message }); }
        return send(200, caseView(store, item.id));
      }
      if (match?.[2] === 'approvals' && subId) {
        const approval = store.getApproval(subId);
        if (!approval || approval.case_id !== item.id) return send(404, { error: 'Approval not found' });
        if (!can(user, 'approval.decide', { approval })) return send(403, { error: `This approval needs the ${approval.required_role} role` });
        if (!note) return send(400, { error: 'A note is required for an approval decision' });
        try { store.decideApproval(item.id, subId, user.id, body.decision, note); } catch (error) { return send(400, { error: error.message }); }
        if (approval.subject === 'pr' && body.decision === 'approved') store.addEvent(item.id, 'human_action', 'system', `${approval.subject_ref} approved by ${user.name}. Prototype: nothing is merged or deployed automatically.`);
        return send(200, caseView(store, item.id));
      }
      if (match?.[2] && match[2] !== 'messages') return send(404, { error: 'Not found' });

      // ---- Messages: create a case or add to one, then run the agent. ----
      if (!can(user, item ? 'case.message' : 'case.create')) return send(403, { error: 'Not allowed' });
      if (typeof body.message !== 'string' || !body.message.trim() || body.message.length > 4000) return send(400, { error: 'Enter a message of up to 4,000 characters' });
      if (!item) item = store.createCase(body.message.trim().slice(0, 100), user.id);
      active.add(item.id);
      try {
        // A new message on a resolved case reopens it, and the reopening is recorded, not silent.
        if (item.status === 'Resolved') {
          store.updateCase(item.id, item.classification, 'Investigating');
          store.addEvent(item.id, 'human_action', user.id, 'Reopened: a new message arrived after resolution.');
        }
        store.addEvent(item.id, 'message', user.id, body.message.trim());
        const result = await agent({ store, caseId: item.id });
        store.addDecision(item.id, result);
        store.addEvent(item.id, 'decision', 'agent', JSON.stringify({ classification: result.classification, status: result.status, confidence: result.confidence, reasoning: result.reasoning }));
        store.addEvent(item.id, 'message', 'agent', result.reply);
      } catch (error) {
        // Keep the current status (e.g. Escalated stays Escalated); record the failure so it can be retried.
        store.addEvent(item.id, 'error', 'system', `The response could not be completed: ${error.message}. Your message is saved; send another message to retry.`);
      } finally { active.delete(item.id); }
      return send(200, caseView(store, item.id));
    } catch (error) {
      console.error('Request failed:', error.message);
      return send(500, { error: 'Request failed' });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const store = createStore(process.env.DATABASE_PATH || root + 'cases.sqlite');
  const port = Number(process.env.PORT || 3000);
  createApp({ store }).listen(port, '127.0.0.1', () => console.log(`Casework running at http://127.0.0.1:${port}`));
}
