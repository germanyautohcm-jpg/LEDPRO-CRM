import Database from 'better-sqlite3';
import fs from 'fs';
import os from 'os';
import path from 'path';

function resolveDbPath(): string {
  if (process.env.SQLITE_DB_PATH) {
    return path.resolve(process.env.SQLITE_DB_PATH);
  }
  if (process.env.VERCEL || process.env.VERCEL_ENV) {
    return path.join(os.tmpdir(), 'ledpro-data', 'ledpro.db');
  }
  return path.resolve(process.cwd(), 'data', 'ledpro.db');
}

export const DB_PATH = resolveDbPath();

let dbInstance: Database.Database | null = null;

export function getDb(): Database.Database {
  if (!dbInstance) {
    const dir = path.dirname(DB_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    dbInstance = new Database(DB_PATH);
    dbInstance.pragma('journal_mode = WAL');
    dbInstance.pragma('foreign_keys = ON');
    dbInstance.pragma('synchronous = NORMAL');
  }
  return dbInstance;
}

export function initSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      permissions_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS staff (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      title TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT NOT NULL,
      region_scope TEXT NOT NULL,
      province_scope TEXT NOT NULL,
      monthly_target_vnd INTEGER NOT NULL DEFAULT 300000000,
      is_manager INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role_id TEXT NOT NULL REFERENCES roles(id),
      staff_id INTEGER REFERENCES staff(id),
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS dealer_tiers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      discount_pct REAL NOT NULL,
      credit_limit_vnd INTEGER NOT NULL,
      payment_terms_days INTEGER NOT NULL,
      description TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS province_regions (
      province TEXT PRIMARY KEY,
      region TEXT NOT NULL CHECK (region IN ('Bắc', 'Trung', 'Nam'))
    );

    CREATE TABLE IF NOT EXISTS dealers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dealer_code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      contact_name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      province TEXT NOT NULL DEFAULT '',
      region TEXT NOT NULL DEFAULT '',
      branches INTEGER NOT NULL DEFAULT 1,
      tier_id INTEGER NOT NULL REFERENCES dealer_tiers(id),
      staff_id INTEGER REFERENCES staff(id),
      credit_limit_override_vnd INTEGER,
      payment_terms_override_days INTEGER,
      behavior_profile TEXT NOT NULL DEFAULT 'Ổn định',
      missing_info INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dealer_contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dealer_id INTEGER NOT NULL REFERENCES dealers(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      phone TEXT NOT NULL,
      zalo TEXT NOT NULL DEFAULT '',
      is_primary INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS dealer_branches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dealer_id INTEGER NOT NULL REFERENCES dealers(id) ON DELETE CASCADE,
      branch_name TEXT NOT NULL,
      address TEXT NOT NULL,
      province TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS staff_assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dealer_id INTEGER NOT NULL REFERENCES dealers(id) ON DELETE CASCADE,
      from_staff_id INTEGER REFERENCES staff(id),
      to_staff_id INTEGER REFERENCES staff(id),
      assigned_by TEXT NOT NULL,
      handover_note TEXT NOT NULL DEFAULT '',
      assigned_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sku TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      variant TEXT NOT NULL DEFAULT '',
      list_price_vnd INTEGER NOT NULL,
      sale_price_vnd INTEGER,
      cost_price_vnd INTEGER NOT NULL,
      stock_status_on_website TEXT NOT NULL DEFAULT 'Còn hàng',
      source_url TEXT NOT NULL DEFAULT '',
      requires_serial INTEGER NOT NULL DEFAULT 1,
      min_stock_level INTEGER NOT NULL DEFAULT 10,
      warranty_months INTEGER NOT NULL DEFAULT 12,
      tech_highlights TEXT NOT NULL DEFAULT 'Công nghệ thấu kính TIR · Chip LED OSRAM · Kiểm định tương thích đa dòng xe'
    );

    CREATE TABLE IF NOT EXISTS product_variants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      variant_name TEXT NOT NULL,
      sku_suffix TEXT NOT NULL DEFAULT '',
      price_delta_vnd INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS price_lists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      tier_id INTEGER REFERENCES dealer_tiers(id),
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      unit_price_vnd INTEGER NOT NULL,
      effective_from TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS warehouses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      address TEXT NOT NULL,
      manager_name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS stock_levels (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
      on_hand INTEGER NOT NULL DEFAULT 0,
      reserved INTEGER NOT NULL DEFAULT 0,
      min_level INTEGER NOT NULL DEFAULT 8,
      UNIQUE(product_id, warehouse_id)
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      movement_code TEXT NOT NULL UNIQUE,
      movement_type TEXT NOT NULL CHECK (movement_type IN ('Nhập kho', 'Xuất kho', 'Chuyển kho', 'Kiểm kê', 'Hoàn trả')),
      product_id INTEGER NOT NULL REFERENCES products(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      target_warehouse_id INTEGER REFERENCES warehouses(id),
      quantity INTEGER NOT NULL,
      reference_type TEXT NOT NULL DEFAULT '',
      reference_id INTEGER,
      note TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_code TEXT NOT NULL UNIQUE,
      dealer_id INTEGER NOT NULL REFERENCES dealers(id),
      staff_id INTEGER REFERENCES staff(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      order_date TEXT NOT NULL,
      expected_delivery_date TEXT NOT NULL,
      delivered_date TEXT,
      status TEXT NOT NULL CHECK (status IN (
        'Báo giá',
        'Chờ duyệt',
        'Đã xác nhận',
        'Đang chuẩn bị hàng',
        'Đã xuất kho',
        'Đang giao',
        'Đại lý đã nhận',
        'Đã thanh toán / Còn nợ',
        'Đã hủy'
      )),
      approval_required INTEGER NOT NULL DEFAULT 0,
      approval_reason TEXT NOT NULL DEFAULT '',
      approved_by TEXT,
      approved_at TEXT,
      delivery_method TEXT NOT NULL DEFAULT 'Giao hàng',
      tracking_code TEXT NOT NULL DEFAULT '',
      subtotal_before_vat_vnd INTEGER NOT NULL DEFAULT 0,
      discount_vnd INTEGER NOT NULL DEFAULT 0,
      total_before_vat_vnd INTEGER NOT NULL DEFAULT 0,
      vat_rate REAL NOT NULL DEFAULT 8,
      vat_amount_vnd INTEGER NOT NULL DEFAULT 0,
      total_after_vat_vnd INTEGER NOT NULL DEFAULT 0,
      cancel_reason TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      quantity INTEGER NOT NULL,
      delivered_quantity INTEGER NOT NULL DEFAULT 0,
      list_price_vnd INTEGER NOT NULL,
      discount_pct REAL NOT NULL,
      unit_price_vnd INTEGER NOT NULL,
      price_overridden INTEGER NOT NULL DEFAULT 0,
      line_total_vnd INTEGER NOT NULL,
      cost_total_vnd INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS order_status_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      from_status TEXT NOT NULL DEFAULT '',
      to_status TEXT NOT NULL,
      changed_by TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      changed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS deliveries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      delivery_code TEXT NOT NULL UNIQUE,
      delivery_method TEXT NOT NULL,
      tracking_code TEXT NOT NULL DEFAULT '',
      shipped_at TEXT,
      received_at TEXT,
      receiver_name TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS serial_numbers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      serial_code TEXT NOT NULL UNIQUE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      warehouse_id INTEGER REFERENCES warehouses(id),
      order_id INTEGER REFERENCES orders(id),
      dealer_id INTEGER REFERENCES dealers(id),
      status TEXT NOT NULL CHECK (status IN ('Trong kho', 'Đã xuất', 'Bảo hành')),
      sold_date TEXT,
      warranty_expiry_date TEXT
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_code TEXT NOT NULL UNIQUE,
      order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id),
      dealer_id INTEGER NOT NULL REFERENCES dealers(id),
      staff_id INTEGER REFERENCES staff(id),
      invoice_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      subtotal_vnd INTEGER NOT NULL,
      vat_rate REAL NOT NULL DEFAULT 8,
      vat_amount_vnd INTEGER NOT NULL,
      total_vnd INTEGER NOT NULL,
      paid_vnd INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL CHECK (status IN ('Nháp', 'Đã phát hành', 'Đã thanh toán', 'Quá hạn', 'Đã hủy')),
      notes TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS invoice_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      description TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      unit_price_vnd INTEGER NOT NULL,
      line_total_vnd INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      payment_code TEXT NOT NULL UNIQUE,
      dealer_id INTEGER NOT NULL REFERENCES dealers(id),
      amount_vnd INTEGER NOT NULL,
      payment_method TEXT NOT NULL CHECK (payment_method IN ('Chuyển khoản', 'Tiền mặt')),
      payment_date TEXT NOT NULL,
      reference_no TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      recorded_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payment_allocations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      payment_id INTEGER NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      allocated_vnd INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS debt_reminders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dealer_id INTEGER NOT NULL REFERENCES dealers(id) ON DELETE CASCADE,
      channel TEXT NOT NULL,
      message_content TEXT NOT NULL,
      promise_to_pay_date TEXT,
      reminded_by TEXT NOT NULL,
      reminded_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS care_activities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dealer_id INTEGER NOT NULL REFERENCES dealers(id) ON DELETE CASCADE,
      staff_id INTEGER REFERENCES staff(id),
      activity_type TEXT NOT NULL CHECK (activity_type IN ('Gọi điện', 'Zalo', 'Thăm trực tiếp', 'Đào tạo', 'Khiếu nại')),
      summary TEXT NOT NULL,
      outcome TEXT NOT NULL DEFAULT '',
      next_follow_up_date TEXT,
      activity_date TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_code TEXT NOT NULL UNIQUE,
      dealer_id INTEGER NOT NULL REFERENCES dealers(id) ON DELETE CASCADE,
      staff_id INTEGER REFERENCES staff(id),
      category TEXT NOT NULL CHECK (category IN ('Kỹ thuật', 'Bảo hành', 'Đổi trả', 'Giao nhận')),
      priority TEXT NOT NULL CHECK (priority IN ('Thấp', 'Trung bình', 'Cao')),
      subject TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('Mới', 'Đang xử lý', 'Chờ phản hồi', 'Đã giải quyết')),
      response_hours INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS warranty_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      serial_code TEXT NOT NULL UNIQUE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      dealer_id INTEGER NOT NULL REFERENCES dealers(id),
      order_id INTEGER REFERENCES orders(id),
      sale_date TEXT NOT NULL,
      warranty_expiry_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('Còn hạn', 'Hết hạn', 'Đang bảo hành', 'Đã đổi mới')),
      claim_count INTEGER NOT NULL DEFAULT 0,
      last_claim_note TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS dealer_support_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dealer_id INTEGER NOT NULL REFERENCES dealers(id) ON DELETE CASCADE,
      item_name TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      delivered_date TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_email TEXT NOT NULL,
      user_name TEXT NOT NULL,
      role_id TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      detail TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_dealers_region ON dealers(region);
    CREATE INDEX IF NOT EXISTS idx_dealers_province ON dealers(province);
    CREATE INDEX IF NOT EXISTS idx_dealers_staff_id ON dealers(staff_id);
    CREATE INDEX IF NOT EXISTS idx_orders_dealer_id ON orders(dealer_id);
    CREATE INDEX IF NOT EXISTS idx_orders_order_date ON orders(order_date);
    CREATE INDEX IF NOT EXISTS idx_orders_staff_id ON orders(staff_id);
    CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
    CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);
    CREATE INDEX IF NOT EXISTS idx_order_items_product_id ON order_items(product_id);
    CREATE INDEX IF NOT EXISTS idx_invoices_dealer_id ON invoices(dealer_id);
    CREATE INDEX IF NOT EXISTS idx_invoices_due_date ON invoices(due_date);
    CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices(status);
    CREATE INDEX IF NOT EXISTS idx_payments_dealer_id ON payments(dealer_id);
    CREATE INDEX IF NOT EXISTS idx_care_dealer_id ON care_activities(dealer_id);
    CREATE INDEX IF NOT EXISTS idx_care_staff_id ON care_activities(staff_id);
    CREATE INDEX IF NOT EXISTS idx_serial_code ON serial_numbers(serial_code);
    CREATE INDEX IF NOT EXISTS idx_warranty_serial ON warranty_records(serial_code);
    CREATE INDEX IF NOT EXISTS idx_audit_created_at ON audit_logs(created_at);
  `);
}
