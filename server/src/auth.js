import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { getDb } from './db.js';

const ADMIN_ROLES = new Set(['owner', 'admin', 'demo']);

export function signToken(user) {
  return jwt.sign(
    { sub: Number(user.id), role: user.role, kind: ADMIN_ROLES.has(user.role) ? 'admin' : 'member' },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn },
  );
}

function readToken(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  return '';
}

function resolveUser(req) {
  const token = readToken(req);
  if (!token) return { user: null, error: '未登录' };
  try {
    const payload = jwt.verify(token, config.jwtSecret);
    const user = getDb().prepare('SELECT * FROM users WHERE id = ?').get(Number(payload.sub));
    if (!user) return { user: null, error: '账号不存在或已被移除' };
    return { user, payload };
  } catch {
    return { user: null, error: '登录已过期，请重新登录' };
  }
}

export function authRequired(req, res, next) {
  const { user, error } = resolveUser(req);
  if (!user) return res.status(401).json({ error: error || '请先登录' });
  req.user = user;
  return next();
}

export function optionalAuth(req, _res, next) {
  const { user } = resolveUser(req);
  req.user = user || null;
  next();
}

export function adminRequired(req, res, next) {
  if (!req.user) return res.status(401).json({ error: '请先登录' });
  if (!ADMIN_ROLES.has(req.user.role)) return res.status(403).json({ error: '需要管理员权限' });
  if (req.user.role === 'demo') {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      return res.status(403).json({ error: '演示管理员是只读账号，不能修改数据；请使用自己的管理员账号操作。' });
    }
  }
  return next();
}

export function isAdmin(user) {
  return Boolean(user && ADMIN_ROLES.has(user.role));
}
