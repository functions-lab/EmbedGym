// Server-side capability sessions for embedgym-sim.
//
// Each agent run registers an ephemeral token from the host (authenticated by
// EMBEDGYM_CLOUD_TOKEN) that binds {run_id, task, target, allow_actions}.
// POST /run derives task, target, run_id, and whether X-EmbedGym-Actions is
// permitted strictly from the session record rather than agent-controlled
// HTTP headers.

import { randomBytes, timingSafeEqual } from 'node:crypto';

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

export function verifyControlToken(presented, expected) {
  if (!expected) throw httpError(503, 'sim control token is not configured');
  if (typeof presented !== 'string' || !presented) {
    throw httpError(403, 'missing or wrong X-EmbedGym-Token');
  }
  const a = Buffer.from(presented, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw httpError(403, 'missing or wrong X-EmbedGym-Token');
  }
}

export class SessionStore {
  constructor() {
    this.sessions = new Map();
  }

  create({ run_id, task, target, allow_actions }) {
    if (typeof task !== 'string' || !task) throw httpError(400, 'missing task');
    if (typeof target !== 'string' || !target) throw httpError(400, 'missing target');
    if (typeof allow_actions !== 'boolean') throw httpError(400, 'allow_actions must be a boolean');
    if (run_id !== undefined && run_id !== null && typeof run_id !== 'string') {
      throw httpError(400, 'run_id must be a string');
    }
    const token = randomBytes(24).toString('hex');
    const record = Object.freeze({
      run_id: run_id ?? null,
      task,
      target,
      allow_actions,
    });
    this.sessions.set(token, record);
    return { token, ...record };
  }

  revoke(token) {
    if (typeof token !== 'string' || !token) throw httpError(400, 'missing token');
    return this.sessions.delete(token);
  }

  /**
   * Resolve the effective run parameters for POST /run.
   *
   * When `requireSession` is true (the default whenever EMBEDGYM_CLOUD_TOKEN is
   * configured), an active X-EmbedGym-Session token is mandatory, client-supplied
   * task/target/run-id headers are ignored, and X-EmbedGym-Actions is rejected
   * if the session forbids actions (L2-R --serial-only).
   */
  authorizeRun(headers, { requireSession = true } = {}) {
    const token = headers['x-embedgym-session'];
    if (token !== undefined) {
      if (typeof token !== 'string' || !this.sessions.has(token)) {
        throw httpError(403, 'invalid or expired X-EmbedGym-Session');
      }
      const session = this.sessions.get(token);
      if (!session.allow_actions && headers['x-embedgym-actions'] !== undefined) {
        throw httpError(403, 'X-EmbedGym-Actions is disabled for this session');
      }
      return {
        run_id: session.run_id,
        task: session.task,
        target: session.target,
        allow_actions: session.allow_actions,
      };
    }
    if (requireSession) {
      throw httpError(403, 'missing X-EmbedGym-Session');
    }
    return {
      run_id: headers['x-embedgym-run-id'],
      task: headers['x-embedgym-task'],
      target: headers['x-embedgym-target'],
      allow_actions: true,
    };
  }
}
