// Role-based access control with DEMO identities.
// Identity comes from the X-Demo-User header, chosen in the UI. This is NOT authentication: anyone on
// this machine can pick any user. It exists to show that permissions are checked SERVER-SIDE per action.
// A real deployment would put SSO/OIDC in front and map groups to these roles.

export const USERS = Object.freeze({
  riya: { id: 'riya', name: 'Riya', title: 'Collections operations lead', role: 'requester' },
  vikram: { id: 'vikram', name: 'Vikram', title: 'Sales head', role: 'requester' },
  arjun: { id: 'arjun', name: 'Arjun', title: 'Product manager', role: 'pm' },
  meera: { id: 'meera', name: 'Meera', title: 'Engineer', role: 'engineer' },
  kabir: { id: 'kabir', name: 'Kabir', title: 'Compliance officer', role: 'compliance' },
  admin: { id: 'admin', name: 'Admin', title: 'Administrator', role: 'admin' }
});

export const DEFAULT_USER = 'riya'; // no header = the least-privileged role

// Which roles may perform which action. 'approval.decide' is checked against the approval's own required role.
const PERMISSIONS = {
  'case.create': ['requester', 'pm', 'engineer', 'compliance', 'admin'],
  'case.message': ['requester', 'pm', 'engineer', 'compliance', 'admin'],
  'requirement.agree': ['pm', 'admin'],
  'conflict.resolve': ['pm', 'admin'],
  'approval.decide': ['pm', 'engineer', 'compliance', 'admin']
};

export function userFromRequest(req) {
  const id = req.headers['x-demo-user'];
  if (id === undefined || id === '') return USERS[DEFAULT_USER];
  return Object.hasOwn(USERS, id) ? USERS[id] : null;
}

export function can(user, action, { caseItem, approval } = {}) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  // Only the person who raised the case confirms (or reopens) its resolution.
  if (action === 'case.resolve') return Boolean(caseItem) && caseItem.created_by === user.id;
  if (action === 'approval.decide') return Boolean(approval) && approval.required_role === user.role;
  return (PERMISSIONS[action] || []).includes(user.role);
}

export const isHumanActor = actor => actor !== 'agent' && actor !== 'system';
