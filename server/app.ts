import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  type AuthedRequest,
  requireAuth,
  type RoleId,
  signToken,
  verifyPassword,
  writeAuditLog,
} from './auth.ts';
import { getDb, initSchema } from './db.ts';
import dashboardRouter from './routes/dashboard.ts';
import dealersRouter from './routes/dealers.ts';
import financeRouter from './routes/finance.ts';
import inventoryRouter from './routes/inventory.ts';
import operationsRouter from './routes/operations.ts';
import ordersRouter from './routes/orders.ts';
import { runSeed } from './seed.ts';

dotenv.config();

let initialized = false;

export function ensureDatabaseReady(): void {
  if (initialized) return;
  const db = getDb();
  initSchema(db);
  const seedStats = runSeed(false);
  console.log(`LEDPRO DMS database sẵn sàng (${seedStats.dealersCount} đại lý, ${seedStats.productsCount} sản phẩm).`);
  initialized = true;
}

export function createApiApp(): express.Express {
  ensureDatabaseReady();
  const db = getDb();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));
  app.use(cookieParser());

  // ===== AUTH ENDPOINTS =====
  app.post('/api/auth/login', (req: Request, res: Response) => {
    const schema = z.object({
      email: z.string().email('Email không hợp lệ'),
      password: z.string().min(1, 'Vui lòng nhập mật khẩu'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Thông tin đăng nhập không hợp lệ.' });
      return;
    }

    const email = parsed.data.email.trim().toLowerCase();
    const userRow = db.prepare(
      `SELECT u.id, u.email, u.password_hash, u.full_name, u.role_id, u.staff_id, u.active, r.name as role_name
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE LOWER(u.email) = ?`
    ).get(email) as {
      id: number;
      email: string;
      password_hash: string;
      full_name: string;
      role_id: RoleId;
      staff_id: number | null;
      active: number;
      role_name: string;
    } | undefined;

    if (!userRow || !userRow.active || !verifyPassword(parsed.data.password, userRow.password_hash)) {
      res.status(401).json({ error: 'Email hoặc mật khẩu không chính xác.' });
      return;
    }

    const authUser = {
      id: userRow.id,
      email: userRow.email,
      full_name: userRow.full_name,
      role_id: userRow.role_id,
      role_name: userRow.role_name,
      staff_id: userRow.staff_id,
    };

    const token = signToken(authUser);
    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';

    res.cookie('ledpro_token', token, {
      httpOnly: true,
      secure: isHttps,
      sameSite: isHttps ? 'none' : 'lax',
      maxAge: 12 * 60 * 60 * 1000,
      path: '/',
    });

    writeAuditLog(authUser, 'ĐĂNG NHẬP', 'user', authUser.email, `Đăng nhập hệ thống (${authUser.role_name})`);
    res.json({ token, user: authUser });
  });

  app.post('/api/auth/logout', (_req: Request, res: Response) => {
    res.clearCookie('ledpro_token', { path: '/' });
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
    res.json({ user: req.user });
  });

  // ===== META & GLOBAL UTILITIES =====
  app.get('/api/meta', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const tiers = db.prepare(`SELECT * FROM dealer_tiers ORDER BY discount_pct DESC`).all();
    const warehouses = db.prepare(`SELECT * FROM warehouses ORDER BY id ASC`).all();
    const staff = db.prepare(`SELECT id, code, name, title, phone, region_scope, is_manager FROM staff WHERE active = 1 ORDER BY id ASC`).all();
    const provinceRegions = db.prepare(`SELECT province, region FROM province_regions ORDER BY region ASC, province ASC`).all();
    const rawProducts = db.prepare(`SELECT * FROM products ORDER BY id ASC`).all() as Array<Record<string, unknown>>;
    const products = rawProducts.map((p) => {
      if (user.role_id !== 'owner') {
        const { cost_price_vnd: _omit, ...rest } = p;
        return rest;
      }
      return p;
    });
    const settingsRows = db.prepare(`SELECT key, value_json FROM settings`).all() as Array<{ key: string; value_json: string }>;
    const settings: Record<string, unknown> = {};
    for (const s of settingsRows) settings[s.key] = JSON.parse(s.value_json);

    res.json({ tiers, warehouses, staff, provinceRegions, products, settings });
  });

  app.get('/api/search', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const q = String(req.query.q || '').trim().toLowerCase();
    if (!q || q.length < 2) {
      res.json({ dealers: [], orders: [], serials: [] });
      return;
    }

    const like = `%${q}%`;
    const staffClause = user.role_id === 'sales_rep' && user.staff_id ? 'AND d.staff_id = ?' : '';
    const staffParam = user.role_id === 'sales_rep' && user.staff_id ? [user.staff_id] : [];

    const dealers = db.prepare(
      `SELECT d.id, d.dealer_code, d.name, d.phone, d.province, d.region
       FROM dealers d
       WHERE (LOWER(d.dealer_code) LIKE ? OR LOWER(d.name) LIKE ? OR LOWER(d.phone) LIKE ?) ${staffClause}
       LIMIT 8`
    ).all(like, like, like, ...staffParam);

    const orders = db.prepare(
      `SELECT o.id, o.order_code, o.order_date, o.status, o.total_after_vat_vnd, d.name as dealer_name
       FROM orders o
       JOIN dealers d ON d.id = o.dealer_id
       WHERE (LOWER(o.order_code) LIKE ? OR LOWER(d.name) LIKE ?) ${staffClause}
       ORDER BY o.order_date DESC
       LIMIT 8`
    ).all(like, like, ...staffParam);

    const serials = db.prepare(
      `SELECT wr.serial_code, wr.status, p.name as product_name, d.name as dealer_name
       FROM warranty_records wr
       JOIN products p ON p.id = wr.product_id
       JOIN dealers d ON d.id = wr.dealer_id
       WHERE LOWER(wr.serial_code) LIKE ? ${staffClause}
       LIMIT 6`
    ).all(like, ...staffParam);

    res.json({ dealers, orders, serials });
  });

  app.get('/api/notifications', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const staffClause = user.role_id === 'sales_rep' && user.staff_id ? 'AND d.staff_id = ?' : '';
    const staffParam = user.role_id === 'sales_rep' && user.staff_id ? [user.staff_id] : [];

    const overdueCount = user.role_id === 'warehouse'
      ? 0
      : (db.prepare(
          `SELECT COUNT(DISTINCT i.dealer_id) as c
           FROM invoices i
           JOIN dealers d ON d.id = i.dealer_id
           WHERE i.status != 'Đã hủy' AND i.total_vnd > i.paid_vnd AND date(i.due_date) < date('now', 'localtime') ${staffClause}`
        ).get(...staffParam) as { c: number }).c;

    const waitingApproval = (db.prepare(
      `SELECT COUNT(*) as c FROM orders o JOIN dealers d ON d.id = o.dealer_id WHERE o.status = 'Chờ duyệt' ${staffClause}`
    ).get(...staffParam) as { c: number }).c;

    const lowStock = (db.prepare(
      `SELECT COUNT(*) as c FROM stock_levels WHERE (on_hand - reserved) <= min_level`
    ).get() as { c: number }).c;

    const lateOrders = (db.prepare(
      `SELECT COUNT(*) as c FROM orders o JOIN dealers d ON d.id = o.dealer_id
       WHERE o.status NOT IN ('Đại lý đã nhận', 'Đã thanh toán / Còn nợ', 'Đã hủy')
         AND date(o.order_date) <= date('now', '-3 days', 'localtime') ${staffClause}`
    ).get(...staffParam) as { c: number }).c;

    res.json({
      total: overdueCount + waitingApproval + lowStock + lateOrders,
      overdueCount,
      waitingApproval,
      lowStock,
      lateOrders,
    });
  });

  app.post('/api/audit-export', requireAuth, (req: AuthedRequest, res: Response) => {
    const moduleName = String(req.body?.module || 'Báo cáo');
    const detail = String(req.body?.detail || 'Xuất dữ liệu ra tệp Excel');
    writeAuditLog(req.user!, 'XUẤT EXCEL', moduleName, 'xlsx', detail);
    res.json({ ok: true });
  });

  app.post('/api/seed/reset', requireAuth, (req: AuthedRequest, res: Response) => {
    const stats = runSeed(true);
    writeAuditLog(req.user!, 'ĐẶT LẠI DỮ LIỆU MẪU', 'system', 'seed-2026', 'Khôi phục toàn bộ dữ liệu demo mặc định.');
    res.json({ ok: true, stats });
  });

  // ===== MODULE ROUTES =====
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/dealers', dealersRouter);
  app.use('/api/orders', ordersRouter);
  app.use('/api/inventory', inventoryRouter);
  app.use('/api', financeRouter);
  app.use('/api', operationsRouter);

  // Centralized API error handler
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('API Error:', err);
    res.status(500).json({ error: 'Đã xảy ra lỗi hệ thống. Vui lòng thử lại sau.' });
  });

  return app;
}
