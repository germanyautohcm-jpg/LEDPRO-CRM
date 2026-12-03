import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { getDb } from './db.ts';

const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');

export type RoleId = 'owner' | 'accountant' | 'sales_manager' | 'sales_rep' | 'warehouse';

export interface AuthUser {
  id: number;
  email: string;
  full_name: string;
  role_id: RoleId;
  role_name: string;
  staff_id: number | null;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const computed = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (computed.length !== expected.length) return false;
  return crypto.timingSafeEqual(computed, expected);
}

export function signToken(user: AuthUser): string {
  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      full_name: user.full_name,
      role_id: user.role_id,
      role_name: user.role_name,
      staff_id: user.staff_id,
    },
    JWT_SECRET,
    { expiresIn: '12h' }
  );
}

export function verifyToken(token: string): AuthUser | null {
  try {
    const payload = jwt.verify(token, JWT_SECRET) as AuthUser;
    return payload;
  } catch {
    return null;
  }
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  let token = '';
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else if (req.cookies && typeof req.cookies.ledpro_token === 'string') {
    token = req.cookies.ledpro_token;
  }

  if (!token) {
    res.status(401).json({ error: 'Vui lòng đăng nhập để tiếp tục.' });
    return;
  }

  const decoded = verifyToken(token);
  if (!decoded) {
    const missingVercelSecret = Boolean(process.env.VERCEL || process.env.VERCEL_ENV) && !process.env.JWT_SECRET;
    res.status(401).json({
      error: missingVercelSecret
        ? 'Chưa cấu hình biến môi trường JWT_SECRET trên Vercel nên phiên đăng nhập không đồng bộ giữa các máy chủ. Vui lòng thêm JWT_SECRET trong Vercel Settings → Environment Variables và Redeploy.'
        : 'Phiên đăng nhập đã hết hạn hoặc không hợp lệ.',
    });
    return;
  }

  req.user = decoded;
  next();
}

export function requireRoles(...allowed: RoleId[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Chưa xác thực người dùng.' });
      return;
    }
    if (!allowed.includes(req.user.role_id)) {
      res.status(403).json({
        error: 'Bạn không có quyền thực hiện thao tác hoặc truy cập dữ liệu này.',
      });
      return;
    }
    next();
  };
}

export function writeAuditLog(
  user: AuthUser | { email: string; full_name: string; role_id: string },
  action: string,
  entityType: string,
  entityId: string | number,
  detail: string
): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO audit_logs (user_email, user_name, role_id, action, entity_type, entity_id, detail, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))`
  ).run(user.email, user.full_name, user.role_id, action, entityType, String(entityId), detail);
}
