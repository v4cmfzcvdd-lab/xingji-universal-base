import { getDb } from '../db.js';
import { nowIso } from '../utils/time.js';

export function logAudit({ actorId = null, actorType = 'system', action, detail = '', ip = '' }) {
  try {
    getDb().prepare(`
      INSERT INTO audit_log (actor_id, actor_type, action, detail, ip, created_at) VALUES (?, ?, ?, ?, ?, ?)
    `).run(actorId, actorType, String(action).slice(0, 80), typeof detail === 'string' ? detail.slice(0, 1000) : JSON.stringify(detail).slice(0, 1000), String(ip || '').slice(0, 64), nowIso());
  } catch { /* 审计写入失败不应阻断主流程 */ }
}
