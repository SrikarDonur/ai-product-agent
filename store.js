import { DatabaseSync } from 'node:sqlite';

// Persistence. Three kinds of record:
//  - cases: current state (mutable, one row per case)
//  - events: the conversation and everything the agent/humans did (append-only, enforced by triggers)
//  - decisions: every classification/status decision with confidence and reasoning (append-only),
//    which gives the classification history for "revisit the decision when evidence changes"
//  - model_calls: one row per provider call with latency and tokens (observability and cost)
export function createStore(path = ':memory:') {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS cases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Investigating',
      classification TEXT NOT NULL DEFAULT 'Unclassified',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      case_id INTEGER NOT NULL REFERENCES cases(id),
      kind TEXT NOT NULL,
      actor TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS decisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      case_id INTEGER NOT NULL REFERENCES cases(id),
      classification TEXT NOT NULL,
      previous_classification TEXT NOT NULL,
      status TEXT NOT NULL,
      confidence REAL,
      reasoning TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS model_calls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      case_id INTEGER NOT NULL REFERENCES cases(id),
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      ok INTEGER NOT NULL,
      latency_ms INTEGER NOT NULL,
      prompt_tokens INTEGER,
      completion_tokens INTEGER,
      error TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS requirements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      case_id INTEGER NOT NULL REFERENCES cases(id),
      key TEXT NOT NULL,
      text TEXT NOT NULL,
      stakeholder TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('proposed', 'agreed', 'disputed', 'superseded')),
      version INTEGER NOT NULL,
      supersedes_id INTEGER,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS conflicts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      case_id INTEGER NOT NULL REFERENCES cases(id),
      key TEXT NOT NULL,
      existing_id INTEGER NOT NULL REFERENCES requirements(id),
      incoming_id INTEGER NOT NULL REFERENCES requirements(id),
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
      kept_id INTEGER,
      decided_by TEXT,
      note TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      decided_at TEXT
    );
    CREATE TABLE IF NOT EXISTS prds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      case_id INTEGER NOT NULL REFERENCES cases(id),
      version INTEGER NOT NULL,
      ready INTEGER NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS approvals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      case_id INTEGER NOT NULL REFERENCES cases(id),
      subject TEXT NOT NULL,
      subject_ref TEXT NOT NULL,
      required_role TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'stale')),
      request_note TEXT,
      decided_by TEXT,
      decision_note TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      decided_at TEXT
    );
    CREATE TABLE IF NOT EXISTS tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      case_id INTEGER NOT NULL REFERENCES cases(id),
      prd_version INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      acceptance TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    -- Requirement wording and authorship can never be rewritten; only the status moves (agreed, disputed, superseded).
    CREATE TRIGGER IF NOT EXISTS requirements_immutable BEFORE UPDATE OF key, text, stakeholder, version, case_id ON requirements BEGIN SELECT RAISE(ABORT, 'requirement text is immutable; record a new version'); END;
    CREATE TRIGGER IF NOT EXISTS requirements_no_delete BEFORE DELETE ON requirements BEGIN SELECT RAISE(ABORT, 'requirements are never deleted'); END;
    CREATE TRIGGER IF NOT EXISTS prds_no_update BEFORE UPDATE ON prds BEGIN SELECT RAISE(ABORT, 'PRD versions are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS decisions_no_update BEFORE UPDATE ON decisions BEGIN SELECT RAISE(ABORT, 'decisions are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS decisions_no_delete BEFORE DELETE ON decisions BEGIN SELECT RAISE(ABORT, 'decisions are append-only'); END;
  `);
  // Migration for databases created before RBAC: add cases.created_by.
  if (!db.prepare('PRAGMA table_info(cases)').all().some(c => c.name === 'created_by')) db.exec("ALTER TABLE cases ADD COLUMN created_by TEXT NOT NULL DEFAULT 'riya'");
  const norm = text => String(text).trim().toLowerCase().replace(/\s+/g, ' ');
  const tx = fn => { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };
  return {
    db,
    createCase(title, createdBy = 'riya') {
      const result = db.prepare('INSERT INTO cases (title, created_by) VALUES (?, ?)').run(title, createdBy);
      return this.getCase(Number(result.lastInsertRowid));
    },
    getCase(id) {
      return db.prepare('SELECT * FROM cases WHERE id = ?').get(id);
    },
    listCases() {
      return db.prepare('SELECT * FROM cases ORDER BY id DESC').all();
    },
    addEvent(id, kind, actor, content) {
      db.prepare('INSERT INTO events (case_id, kind, actor, content) VALUES (?, ?, ?, ?)').run(id, kind, actor, content);
      db.prepare('UPDATE cases SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(id);
    },
    events(id) {
      return db.prepare('SELECT * FROM events WHERE case_id = ? ORDER BY id').all(id);
    },
    updateCase(id, classification, status) {
      db.prepare('UPDATE cases SET classification = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(classification, status, id);
    },
    // Records a decision and applies it to the case in one transaction.
    addDecision(id, { classification, status, confidence = null, reasoning }) {
      const previous = this.getCase(id).classification;
      db.exec('BEGIN');
      try {
        db.prepare('INSERT INTO decisions (case_id, classification, previous_classification, status, confidence, reasoning) VALUES (?, ?, ?, ?, ?, ?)').run(id, classification, previous, status, confidence, reasoning);
        this.updateCase(id, classification, status);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    decisions(id) {
      return db.prepare('SELECT * FROM decisions WHERE case_id = ? ORDER BY id').all(id);
    },
    recordModelCall(id, { provider, model, ok, latencyMs, promptTokens = null, completionTokens = null, error = null }) {
      db.prepare('INSERT INTO model_calls (case_id, provider, model, ok, latency_ms, prompt_tokens, completion_tokens, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, provider, model, ok ? 1 : 0, Math.round(latencyMs), promptTokens, completionTokens, error);
    },
    usage(id) {
      return db.prepare('SELECT COUNT(*) AS calls, SUM(1 - ok) AS failed, COALESCE(SUM(prompt_tokens), 0) AS promptTokens, COALESCE(SUM(completion_tokens), 0) AS completionTokens, COALESCE(SUM(latency_ms), 0) AS latencyMs FROM model_calls WHERE case_id = ?').get(id);
    },

    // ---- Requirements and conflicts -------------------------------------------------------------
    // The rule for "never silently overwrite": a different statement for an existing requirement key
    // from a DIFFERENT stakeholder, or any change to an AGREED requirement, never replaces it. Both are
    // kept, marked disputed, and an open conflict is created for a human (PM) to decide.
    recordRequirement(caseId, { key, text, stakeholder }) {
      return tx(() => {
        const rows = db.prepare('SELECT * FROM requirements WHERE case_id = ? AND key = ? ORDER BY id').all(caseId, key);
        const version = rows.length + 1;
        const insert = (status, supersedes = null) => this.getRequirement(Number(db.prepare('INSERT INTO requirements (case_id, key, text, stakeholder, status, version, supersedes_id) VALUES (?, ?, ?, ?, ?, ?, ?)').run(caseId, key, text, stakeholder, status, version, supersedes).lastInsertRowid));
        const setStatus = (id, status) => db.prepare('UPDATE requirements SET status = ? WHERE id = ?').run(status, id);
        const openConflict = (existing, incoming) => this.getConflict(Number(db.prepare('INSERT INTO conflicts (case_id, key, existing_id, incoming_id) VALUES (?, ?, ?, ?)').run(caseId, key, existing.id, incoming.id).lastInsertRowid));
        const live = rows.filter(r => r.status !== 'superseded');
        if (!live.length) return { outcome: 'recorded', requirement: insert('proposed') };
        if (live.some(r => norm(r.text) === norm(text))) return { outcome: 'unchanged', requirement: live.find(r => norm(r.text) === norm(text)) };
        const agreed = live.find(r => r.status === 'agreed');
        if (agreed) {
          const incoming = insert('disputed');
          return { outcome: 'conflict_with_agreed', requirement: incoming, conflict: openConflict(agreed, incoming), kept: agreed };
        }
        const current = live.at(-1);
        if (current.status === 'proposed' && current.stakeholder === stakeholder) {
          setStatus(current.id, 'superseded');
          return { outcome: 'revised_by_same_stakeholder', requirement: insert('proposed', current.id), previous: { ...current, status: 'superseded' } };
        }
        const incoming = insert('disputed');
        if (current.status === 'proposed') setStatus(current.id, 'disputed');
        return { outcome: 'conflict', requirement: incoming, conflict: openConflict(this.getRequirement(current.id), incoming) };
      });
    },
    getRequirement(id) { return db.prepare('SELECT * FROM requirements WHERE id = ?').get(id); },
    getConflict(id) { return db.prepare('SELECT * FROM conflicts WHERE id = ?').get(id); },
    requirements(caseId) { return db.prepare('SELECT * FROM requirements WHERE case_id = ? ORDER BY key, id').all(caseId); },
    conflicts(caseId) { return db.prepare('SELECT * FROM conflicts WHERE case_id = ? ORDER BY id').all(caseId); },
    agreeRequirement(caseId, id, userId) {
      const req = this.getRequirement(id);
      if (!req || req.case_id !== caseId) throw new Error('Requirement not found');
      if (req.status !== 'proposed') throw new Error(`Only a proposed requirement can be agreed (this one is ${req.status})`);
      db.prepare('UPDATE requirements SET status = ? WHERE id = ?').run('agreed', id);
      this.addEvent(caseId, 'human_action', userId, `Agreed requirement "${req.key}" v${req.version}: ${req.text}`);
    },
    resolveConflict(caseId, conflictId, keepId, userId, note) {
      const conflict = this.getConflict(conflictId);
      if (!conflict || conflict.case_id !== caseId) throw new Error('Conflict not found');
      if (conflict.status !== 'open') throw new Error('Conflict is already resolved');
      if (![conflict.existing_id, conflict.incoming_id].includes(keepId)) throw new Error('Choose one of the two conflicting requirements');
      const dropId = keepId === conflict.existing_id ? conflict.incoming_id : conflict.existing_id;
      tx(() => {
        db.prepare('UPDATE requirements SET status = ? WHERE id = ?').run('agreed', keepId);
        db.prepare('UPDATE requirements SET status = ? WHERE id = ?').run('superseded', dropId);
        db.prepare("UPDATE conflicts SET status = 'resolved', kept_id = ?, decided_by = ?, note = ?, decided_at = CURRENT_TIMESTAMP WHERE id = ?").run(keepId, userId, note, conflictId);
      });
      const kept = this.getRequirement(keepId);
      this.addEvent(caseId, 'human_action', userId, `Resolved conflict on "${conflict.key}": kept "${kept.text}" (from ${kept.stakeholder}). Note: ${note}`);
    },

    // ---- PRDs, approvals, tickets ---------------------------------------------------------------
    addPrd(caseId, content, ready) {
      return tx(() => {
        const version = (db.prepare('SELECT MAX(version) AS v FROM prds WHERE case_id = ?').get(caseId).v || 0) + 1;
        db.prepare('INSERT INTO prds (case_id, version, ready, content) VALUES (?, ?, ?, ?)').run(caseId, version, ready ? 1 : 0, content);
        // A new version makes pending approvals of older versions stale (approved ones stay as history).
        db.prepare("UPDATE approvals SET status = 'stale' WHERE case_id = ? AND subject = 'prd' AND status = 'pending'").run(caseId);
        return version;
      });
    },
    prds(caseId) { return db.prepare('SELECT * FROM prds WHERE case_id = ? ORDER BY version').all(caseId); },
    latestPrd(caseId) { return db.prepare('SELECT * FROM prds WHERE case_id = ? ORDER BY version DESC LIMIT 1').get(caseId); },
    requestApproval(caseId, { subject, subjectRef, requiredRole, note = '' }) {
      const pending = db.prepare("SELECT * FROM approvals WHERE case_id = ? AND subject = ? AND subject_ref = ? AND status = 'pending'").get(caseId, subject, subjectRef);
      if (pending) return { approval: pending, duplicate: true };
      const id = Number(db.prepare('INSERT INTO approvals (case_id, subject, subject_ref, required_role, request_note) VALUES (?, ?, ?, ?, ?)').run(caseId, subject, subjectRef, requiredRole, note).lastInsertRowid);
      return { approval: this.getApproval(id) };
    },
    getApproval(id) { return db.prepare('SELECT * FROM approvals WHERE id = ?').get(id); },
    approvals(caseId) { return db.prepare('SELECT * FROM approvals WHERE case_id = ? ORDER BY id').all(caseId); },
    decideApproval(caseId, id, userId, decision, note) {
      const approval = this.getApproval(id);
      if (!approval || approval.case_id !== caseId) throw new Error('Approval not found');
      if (approval.status !== 'pending') throw new Error(`Approval is ${approval.status}, not pending`);
      if (!['approved', 'rejected'].includes(decision)) throw new Error('decision must be approved or rejected');
      db.prepare('UPDATE approvals SET status = ?, decided_by = ?, decision_note = ?, decided_at = CURRENT_TIMESTAMP WHERE id = ?').run(decision, userId, note, id);
      this.addEvent(caseId, 'human_action', userId, `${decision === 'approved' ? 'Approved' : 'Rejected'} ${approval.subject} ${approval.subject_ref}. Note: ${note}`);
    },
    addTickets(caseId, prdVersion, items) {
      return tx(() => items.map(t => Number(db.prepare('INSERT INTO tickets (case_id, prd_version, title, description, acceptance) VALUES (?, ?, ?, ?, ?)').run(caseId, prdVersion, t.title, t.description, t.acceptance).lastInsertRowid)));
    },
    tickets(caseId) { return db.prepare('SELECT * FROM tickets WHERE case_id = ? ORDER BY id').all(caseId); },
    productState(caseId) {
      const prd = this.latestPrd(caseId);
      return {
        requirements: this.requirements(caseId),
        conflicts: this.conflicts(caseId),
        prd: prd ? { version: prd.version, ready: Boolean(prd.ready), content: prd.content, created_at: prd.created_at } : null,
        approvals: this.approvals(caseId),
        tickets: this.tickets(caseId)
      };
    },
    close() { db.close(); }
  };
}
