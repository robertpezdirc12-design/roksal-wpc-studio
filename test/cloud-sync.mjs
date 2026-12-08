import assert from 'node:assert/strict';

const local = new Map();
const session = new Map([['roksal-portal-session-v1', JSON.stringify({ portal: 'pisarna', role: 'pisarna', exp: Date.now() + 60_000 })]]);
global.localStorage = {
  getItem: (key) => local.has(key) ? local.get(key) : null,
  setItem: (key, value) => local.set(key, String(value)),
};
global.sessionStorage = {
  getItem: (key) => session.has(key) ? session.get(key) : null,
  setItem: (key, value) => session.set(key, String(value)),
};
Object.defineProperty(global, 'navigator', { configurable: true, value: { onLine: true } });
global.document = { getElementById: () => null, body: { classList: { contains: () => false } } };

let remote = null;
const calls = [];
global.fetch = async (_url, options) => {
  const request = JSON.parse(options.body);
  calls.push(request.action);
  if (request.action === 'project.get') {
    return remote
      ? { status: 200, ok: true, json: async () => ({ project: remote }) }
      : { status: 404, ok: false, json: async () => ({}) };
  }
  if (request.action === 'project.upsert') {
    remote = { id: request.project.id, updated_at: '2026-12-08T12:00:00.000Z', state: request.project.state };
    return { status: 200, ok: true, json: async () => ({ ok: true, updatedAt: remote.updated_at }) };
  }
  throw new Error(`Unexpected action: ${request.action}`);
};

const { syncSavedProjectToCloud } = await import('../js/sync.js');
const projectState = { project: { name: 'Central project', number: 'NR-2026-001' } };
const created = await syncSavedProjectToCloud({ id: 'NR-2026-001', name: 'Central project', number: 'NR-2026-001', data: projectState });
assert.equal(created.reason, 'ok');
assert.deepEqual(calls, ['project.get', 'project.upsert']);
assert.equal(remote.state.project.name, 'Central project');

// Existing remote project without a known baseline must never be overwritten by a local copy.
remote = { id: 'NR-REMOTE', updated_at: '2026-12-08T12:00:00.000Z', state: { project: { name: 'Remote truth' } } };
calls.length = 0;
const firstContact = await syncSavedProjectToCloud({ id: 'NR-REMOTE', name: 'Local stale copy', data: projectState });
assert.equal(firstContact.reason, 'remote-exists-open-before-sync');
assert.deepEqual(calls, ['project.get']);
assert.equal(remote.state.project.name, 'Remote truth');

// After a known baseline, concurrent remote changes are detected before upsert.
remote = { id: 'NR-2026-001', updated_at: '2026-12-08T13:00:00.000Z', state: { project: { name: 'Changed remotely' } } };
calls.length = 0;
const conflict = await syncSavedProjectToCloud({ id: 'NR-2026-001', name: 'Old local copy', data: projectState });
assert.equal(conflict.reason, 'remote-changed');
assert.deepEqual(calls, ['project.get']);
assert.equal(remote.state.project.name, 'Changed remotely');

console.log('CLOUD SYNC: new projects sync; unknown/concurrently changed remote versions are protected from overwrite.');
