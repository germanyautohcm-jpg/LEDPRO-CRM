import { fileURLToPath } from 'url';
import { parseCsvFile } from './csv.ts';
import { getDb, initSchema } from './db.ts';
import { hashPassword } from './auth.ts';

interface CsvDealer {
  [key: string]: string;
  dealer_code: string;
  name: string;
  contact_name: string;
  phone: string;
  address: string;
  province: string;
  region: string;
  branches: string;
}

interface CsvProduct {
  [key: string]: string;
  sku: string;
  name: string;
  category: string;
  variant: string;
  list_price_vnd: string;
  sale_price_vnd: string;
  stock_status_on_website: string;
  source_url: string;
}

// Deterministic PRNG (Mulberry32 with seed = 2026)
function createRng(seed = 2026) {
  let state = seed >>> 0;
  return function next(): number {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function addDays(base: Date, days: number): Date {
  const d = new Date(base.getTime());
  d.setDate(d.getDate() + days);
  return d;
}

function formatIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatIsoDateTime(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}:${ss}`;
}

export function runSeed(forceReset = true): {
  dealersCount: number;
  productsCount: number;
  ordersCount: number;
  invoicesCount: number;
  careCount: number;
} {
  const db = getDb();
  initSchema(db);

  if (!forceReset) {
    const existing = db.prepare('SELECT COUNT(*) as c FROM dealers').get() as { c: number };
    if (existing.c > 0) {
      const p = (db.prepare('SELECT COUNT(*) as c FROM products').get() as { c: number }).c;
      const o = (db.prepare('SELECT COUNT(*) as c FROM orders').get() as { c: number }).c;
      const i = (db.prepare('SELECT COUNT(*) as c FROM invoices').get() as { c: number }).c;
      const ca = (db.prepare('SELECT COUNT(*) as c FROM care_activities').get() as { c: number }).c;
      return { dealersCount: existing.c, productsCount: p, ordersCount: o, invoicesCount: i, careCount: ca };
    }
  }

  const rng = createRng(2026);
  const randInt = (min: number, max: number) => Math.floor(rng() * (max - min + 1)) + min;
  const pick = <T>(arr: T[]): T => arr[Math.floor(rng() * arr.length)];

  const today = new Date();
  today.setHours(10, 0, 0, 0);

  const csvDealers = parseCsvFile<CsvDealer>('public/assets/aistudio/ledpro_dai_ly_da_lam_sach_84a04b55.csv');
  const csvProducts = parseCsvFile<CsvProduct>('public/assets/aistudio/ledpro_san_pham_75a17da3.csv');

  const demoPasswordHash = hashPassword('Demo@123');

  const transaction = db.transaction(() => {
    // Wipe tables in dependency order
    const tablesToClear = [
      'audit_logs',
      'settings',
      'dealer_support_items',
      'warranty_records',
      'support_tickets',
      'care_activities',
      'debt_reminders',
      'payment_allocations',
      'payments',
      'invoice_items',
      'invoices',
      'serial_numbers',
      'deliveries',
      'order_status_history',
      'order_items',
      'orders',
      'stock_movements',
      'stock_levels',
      'price_lists',
      'product_variants',
      'products',
      'warehouses',
      'staff_assignments',
      'dealer_branches',
      'dealer_contacts',
      'dealers',
      'province_regions',
      'dealer_tiers',
      'users',
      'staff',
      'roles',
    ];
    for (const t of tablesToClear) {
      db.prepare(`DELETE FROM ${t}`).run();
      try {
        db.prepare(`DELETE FROM sqlite_sequence WHERE name = ?`).run(t);
      } catch {
        // ignore
      }
    }

    // 1. Roles
    const insertRole = db.prepare(
      `INSERT INTO roles (id, name, description, permissions_json) VALUES (?, ?, ?, ?)`
    );
    insertRole.run(
      'owner',
      'Chủ doanh nghiệp',
      'Xem toàn bộ hệ thống, duyệt đơn vượt hạn mức, xem giá vốn và lợi nhuận gộp',
      JSON.stringify(['*'])
    );
    insertRole.run(
      'accountant',
      'Kế toán',
      'Quản lý hóa đơn, công nợ, thanh toán, đối chiếu và báo cáo tài chính',
      JSON.stringify(['dashboard.read', 'dealers.read', 'orders.read', 'invoices.*', 'debts.*', 'payments.*', 'reports.read', 'warranty.read'])
    );
    insertRole.run(
      'sales_manager',
      'Trưởng kinh doanh',
      'Quản lý toàn bộ đại lý, đội ngũ kinh doanh, phân công địa bàn và duyệt giá',
      JSON.stringify(['dashboard.read', 'dealers.*', 'orders.*', 'staff.*', 'care.*', 'reports.read', 'warranty.*'])
    );
    insertRole.run(
      'sales_rep',
      'Nhân viên kinh doanh',
      'Chỉ quản lý các đại lý được phân công, lên đơn hàng và ghi nhận chăm sóc',
      JSON.stringify(['dashboard.read', 'dealers.own', 'orders.own', 'care.own', 'staff.own', 'warranty.read'])
    );
    insertRole.run(
      'warehouse',
      'Thủ kho',
      'Quản lý nhập kho, xuất kho, kiểm kê, chuyển kho và giao nhận hàng hóa',
      JSON.stringify(['inventory.*', 'orders.fulfill', 'warranty.read'])
    );

    // 2. Staff (8 people: 1 manager + 7 sales reps)
    const staffDefs = [
      {
        code: 'NV001',
        name: 'Trần Quốc Bảo',
        title: 'Trưởng kinh doanh',
        phone: '0903811220',
        email: 'truongkd@ledpro.demo',
        region_scope: 'Toàn quốc',
        province_scope: 'Toàn quốc',
        monthly_target_vnd: 900000000,
        is_manager: 1,
      },
      {
        code: 'NV002',
        name: 'Nguyễn Minh Khang',
        title: 'NVKD TP.HCM (Khu Đông & Thủ Đức)',
        phone: '0908452109',
        email: 'kinhdoanh@ledpro.demo',
        region_scope: 'Nam',
        province_scope: 'TP. Hồ Chí Minh',
        monthly_target_vnd: 520000000,
        is_manager: 0,
      },
      {
        code: 'NV003',
        name: 'Lê Hoàng Phúc',
        title: 'NVKD TP.HCM (Khu Tây & Trung tâm)',
        phone: '0937618204',
        email: 'phuc.lh@ledpro.demo',
        region_scope: 'Nam',
        province_scope: 'TP. Hồ Chí Minh',
        monthly_target_vnd: 480000000,
        is_manager: 0,
      },
      {
        code: 'NV004',
        name: 'Phạm Tuấn Kiệt',
        title: 'NVKD Bình Dương - Đồng Nai - BRVT',
        phone: '0974229510',
        email: 'kiet.pt@ledpro.demo',
        region_scope: 'Nam',
        province_scope: 'Bình Dương, Đồng Nai, Bà Rịa - Vũng Tàu',
        monthly_target_vnd: 500000000,
        is_manager: 0,
      },
      {
        code: 'NV005',
        name: 'Võ Thành Đạt',
        title: 'NVKD Miền Tây & Đông Nam Bộ khác',
        phone: '0918334901',
        email: 'dat.vt@ledpro.demo',
        region_scope: 'Nam',
        province_scope: 'Cần Thơ, Long An, Tiền Giang, An Giang, Kiên Giang, Vĩnh Long, Đồng Tháp, Cà Mau, Bạc Liêu, Sóc Trăng, Bến Tre, Trà Vinh, Tây Ninh, Bình Phước',
        monthly_target_vnd: 360000000,
        is_manager: 0,
      },
      {
        code: 'NV006',
        name: 'Đặng Gia Huy',
        title: 'NVKD Duyên hải Nam Trung Bộ',
        phone: '0935712884',
        email: 'huy.dg@ledpro.demo',
        region_scope: 'Trung',
        province_scope: 'Khánh Hòa, Bình Thuận, Ninh Thuận, Phú Yên, Bình Định, Quảng Ngãi, Quảng Nam, Đà Nẵng',
        monthly_target_vnd: 280000000,
        is_manager: 0,
      },
      {
        code: 'NV007',
        name: 'Hoàng Anh Tuấn',
        title: 'NVKD Tây Nguyên',
        phone: '0962448912',
        email: 'tuan.ha@ledpro.demo',
        region_scope: 'Trung',
        province_scope: 'Lâm Đồng, Đắk Lắk, Đắk Nông, Gia Lai, Kon Tum',
        monthly_target_vnd: 240000000,
        is_manager: 0,
      },
      {
        code: 'NV008',
        name: 'Bùi Đức Mạnh',
        title: 'NVKD Miền Bắc',
        phone: '0989112457',
        email: 'manh.bd@ledpro.demo',
        region_scope: 'Bắc',
        province_scope: 'Hà Nội, Nam Định, Hải Phòng, Bắc Ninh, Quảng Ninh',
        monthly_target_vnd: 200000000,
        is_manager: 0,
      },
    ];

    const insertStaff = db.prepare(
      `INSERT INTO staff (code, name, title, phone, email, region_scope, province_scope, monthly_target_vnd, is_manager, active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    );
    const staffIds: number[] = [];
    for (const s of staffDefs) {
      const res = insertStaff.run(
        s.code,
        s.name,
        s.title,
        s.phone,
        s.email,
        s.region_scope,
        s.province_scope,
        s.monthly_target_vnd,
        s.is_manager
      );
      staffIds.push(Number(res.lastInsertRowid));
    }
    const [managerStaffId, hcmEastStaffId, hcmWestStaffId, bdDnBrvtStaffId, mekongStaffId, centralCoastStaffId, highlandStaffId, northStaffId] = staffIds;

    // 3. Demo Users
    const insertUser = db.prepare(
      `INSERT INTO users (email, password_hash, full_name, role_id, staff_id, active) VALUES (?, ?, ?, ?, ?, 1)`
    );
    insertUser.run('chu@ledpro.demo', demoPasswordHash, 'Nguyễn Hưng Thịnh (Giám đốc)', 'owner', null);
    insertUser.run('ketoan@ledpro.demo', demoPasswordHash, 'Trần Thu Hà (Kế toán trưởng)', 'accountant', null);
    insertUser.run('truongkd@ledpro.demo', demoPasswordHash, 'Trần Quốc Bảo (Trưởng kinh doanh)', 'sales_manager', managerStaffId);
    insertUser.run('kinhdoanh@ledpro.demo', demoPasswordHash, 'Nguyễn Minh Khang (NVKD TP.HCM)', 'sales_rep', hcmEastStaffId);
    insertUser.run('thukho@ledpro.demo', demoPasswordHash, 'Lê Văn Sơn (Thủ kho tổng)', 'warehouse', null);

    // 4. Dealer Tiers
    const insertTier = db.prepare(
      `INSERT INTO dealer_tiers (code, name, discount_pct, credit_limit_vnd, payment_terms_days, description) VALUES (?, ?, ?, ?, ?, ?)`
    );
    const t1 = Number(
      insertTier.run(
        'CAP_1',
        'Đại lý cấp 1',
        35,
        150000000,
        30,
        'Chiết khấu 35% từ đơn đầu tiên, hạn mức công nợ 150 triệu ₫, thời hạn thanh toán 30 ngày.'
      ).lastInsertRowid
    );
    const t2 = Number(
      insertTier.run(
        'CAP_2',
        'Đại lý cấp 2',
        30,
        60000000,
        15,
        'Chiết khấu 30% từ đơn đầu tiên, hạn mức công nợ 60 triệu ₫, thời hạn thanh toán 15 ngày.'
      ).lastInsertRowid
    );
    const t3 = Number(
      insertTier.run(
        'GARAGE',
        'Garage / Cửa hàng',
        25,
        20000000,
        7,
        'Chiết khấu 25%, hạn mức công nợ 20 triệu ₫, thời hạn thanh toán 7 ngày.'
      ).lastInsertRowid
    );

    // 5. Province -> Region Mapping
    const insertProvReg = db.prepare(`INSERT OR IGNORE INTO province_regions (province, region) VALUES (?, ?)`);
    const standardProvinces: Array<[string, 'Bắc' | 'Trung' | 'Nam']> = [
      ['Hà Nội', 'Bắc'], ['Hải Phòng', 'Bắc'], ['Quảng Ninh', 'Bắc'], ['Bắc Ninh', 'Bắc'], ['Nam Định', 'Bắc'],
      ['Thái Bình', 'Bắc'], ['Hải Dương', 'Bắc'], ['Hưng Yên', 'Bắc'], ['Vĩnh Phúc', 'Bắc'], ['Thanh Hóa', 'Trung'],
      ['Nghệ An', 'Trung'], ['Hà Tĩnh', 'Trung'], ['Thừa Thiên Huế', 'Trung'], ['Đà Nẵng', 'Trung'], ['Quảng Nam', 'Trung'],
      ['Quảng Ngãi', 'Trung'], ['Bình Định', 'Trung'], ['Phú Yên', 'Trung'], ['Khánh Hòa', 'Trung'], ['Ninh Thuận', 'Trung'],
      ['Bình Thuận', 'Trung'], ['Kon Tum', 'Trung'], ['Gia Lai', 'Trung'], ['Đắk Lắk', 'Trung'], ['Đắk Nông', 'Trung'],
      ['Lâm Đồng', 'Trung'], ['TP. Hồ Chí Minh', 'Nam'], ['Bình Dương', 'Nam'], ['Đồng Nai', 'Nam'],
      ['Bà Rịa - Vũng Tàu', 'Nam'], ['Bình Phước', 'Nam'], ['Tây Ninh', 'Nam'], ['Long An', 'Nam'],
      ['Tiền Giang', 'Nam'], ['Bến Tre', 'Nam'], ['Vĩnh Long', 'Nam'], ['Trà Vinh', 'Nam'],
      ['Đồng Tháp', 'Nam'], ['An Giang', 'Nam'], ['Kiên Giang', 'Nam'], ['Cần Thơ', 'Nam'],
      ['Hậu Giang', 'Nam'], ['Sóc Trăng', 'Nam'], ['Bạc Liêu', 'Nam'], ['Cà Mau', 'Nam'],
    ];
    for (const [prov, reg] of standardProvinces) {
      insertProvReg.run(prov, reg);
    }

    // 6. Warehouses (2 real locations)
    const insertWh = db.prepare(
      `INSERT INTO warehouses (code, name, address, manager_name, phone) VALUES (?, ?, ?, ?, ?)`
    );
    const whMainId = Number(
      insertWh.run(
        'KHO-TS',
        'Kho Trụ sở (Thạnh Lộc)',
        'Số 47/11 Thạnh Lộc 8, Khu Phố 2, Phường An Phú Đông, TP.HCM',
        'Lê Văn Sơn',
        '0767626262'
      ).lastInsertRowid
    );
    const whBranchId = Number(
      insertWh.run(
        'KHO-CN',
        'Kho Chi nhánh (Nguyễn Thị Nhung)',
        'Số 87 Nguyễn Thị Nhung, Phường Hiệp Bình, TP.HCM',
        'Nguyễn Hoàng Long',
        '0767626263'
      ).lastInsertRowid
    );

    // 7. Products (all 16 real SKUs from CSV)
    const insertProduct = db.prepare(
      `INSERT INTO products (sku, name, category, variant, list_price_vnd, sale_price_vnd, cost_price_vnd, stock_status_on_website, source_url, requires_serial, min_stock_level, warranty_months, tech_highlights)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertVariant = db.prepare(
      `INSERT INTO product_variants (product_id, variant_name, sku_suffix, price_delta_vnd) VALUES (?, ?, ?, ?)`
    );
    const insertPriceList = db.prepare(
      `INSERT INTO price_lists (name, tier_id, product_id, unit_price_vnd, effective_from, active) VALUES (?, ?, ?, ?, ?, 1)`
    );
    const insertStock = db.prepare(
      `INSERT INTO stock_levels (product_id, warehouse_id, on_hand, reserved, min_level) VALUES (?, ?, ?, 0, ?)`
    );

    interface ProductRow {
      id: number;
      sku: string;
      name: string;
      category: string;
      list_price_vnd: number;
      cost_price_vnd: number;
      requires_serial: number;
      stock_status_on_website: string;
    }

    const productsList: ProductRow[] = [];
    for (const cp of csvProducts) {
      const listPrice = parseInt(cp.list_price_vnd, 10) || 2000000;
      const salePrice = cp.sale_price_vnd ? parseInt(cp.sale_price_vnd, 10) : null;
      const costPrice = Math.round(listPrice * 0.48); // ~52% margin before dealer discount
      const serialRequired = ['Đèn bi pha', 'Đèn bi gầm', 'Đèn trợ sáng', 'Dòng Magic'].includes(cp.category) ? 1 : 0;
      const minLevel = cp.category === 'Bóng chân H' ? 20 : 8;
      const tech =
        cp.category === 'Đèn bi pha'
          ? 'Công nghệ thấu kính TIR · Chip LED OSRAM · Pha Laser tăng sáng 300% · Kiểm định nhiều dòng xe'
          : cp.category === 'Đèn bi gầm'
            ? 'Thấu kính TIR 3 inch · Chip LED OSRAM 3 nhiệt màu · Chống nước IP68 · Lắp đặt chuẩn zin'
            : cp.category === 'Đèn trợ sáng'
              ? 'Chip LED OSRAM cường độ cao · Chống nước IP68 · Nhôm CNC tản nhiệt nhanh'
              : cp.category === 'Dòng Magic'
                ? 'Thấu kính TIR thế hệ mới · Chip LED OSRAM · Ánh sáng cắt nét chuẩn văn minh'
                : 'Chip LED OSRAM chính hãng · Cắm giắc zin theo xe · Tản nhiệt đồng nguyên khối';

      const pid = Number(
        insertProduct.run(
          cp.sku,
          cp.name,
          cp.category,
          cp.variant || '',
          listPrice,
          salePrice,
          costPrice,
          cp.stock_status_on_website || 'Còn hàng',
          cp.source_url || '',
          serialRequired,
          minLevel,
          12,
          tech
        ).lastInsertRowid
      );

      productsList.push({
        id: pid,
        sku: cp.sku,
        name: cp.name,
        category: cp.category,
        list_price_vnd: listPrice,
        cost_price_vnd: costPrice,
        requires_serial: serialRequired,
        stock_status_on_website: cp.stock_status_on_website,
      });

      if (cp.variant) {
        insertVariant.run(pid, cp.variant, cp.variant.replace(/\W+/g, ''), 0);
      }

      // Price lists per tier
      insertPriceList.run('Bảng giá Đại lý cấp 1 (CK 35%)', t1, pid, Math.round(listPrice * 0.65), formatIsoDate(addDays(today, -180)));
      insertPriceList.run('Bảng giá Đại lý cấp 2 (CK 30%)', t2, pid, Math.round(listPrice * 0.70), formatIsoDate(addDays(today, -180)));
      insertPriceList.run('Bảng giá Garage / Cửa hàng (CK 25%)', t3, pid, Math.round(listPrice * 0.75), formatIsoDate(addDays(today, -180)));

      // Opening stock per warehouse
      const isOutOfStock = (cp.stock_status_on_website || '').toLowerCase().includes('hết');
      if (isOutOfStock) {
        insertStock.run(pid, whMainId, randInt(1, 2), minLevel);
        insertStock.run(pid, whBranchId, randInt(0, 1), Math.max(4, Math.floor(minLevel / 2)));
      } else if (cp.category === 'Bóng chân H') {
        insertStock.run(pid, whMainId, randInt(55, 110), minLevel);
        insertStock.run(pid, whBranchId, randInt(25, 50), 10);
      } else {
        insertStock.run(pid, whMainId, randInt(28, 65), minLevel);
        insertStock.run(pid, whBranchId, randInt(14, 34), 6);
      }
    }

    // 8. Dealers (ALL 488 rows from CSV)
    const insertDealer = db.prepare(
      `INSERT INTO dealers (dealer_code, name, contact_name, phone, address, province, region, branches, tier_id, staff_id, behavior_profile, missing_info, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertContact = db.prepare(
      `INSERT INTO dealer_contacts (dealer_id, name, role, phone, zalo, is_primary) VALUES (?, ?, ?, ?, ?, ?)`
    );
    const insertBranch = db.prepare(
      `INSERT INTO dealer_branches (dealer_id, branch_name, address, province, phone) VALUES (?, ?, ?, ?, ?)`
    );
    const insertAssign = db.prepare(
      `INSERT INTO staff_assignments (dealer_id, from_staff_id, to_staff_id, assigned_by, handover_note, assigned_at) VALUES (?, NULL, ?, ?, ?, ?)`
    );

    interface DealerRow {
      id: number;
      dealer_code: string;
      name: string;
      province: string;
      region: string;
      tier_id: number;
      discount_pct: number;
      credit_limit_vnd: number;
      payment_terms_days: number;
      staff_id: number;
      behavior_profile: string;
    }

    const dealersList: DealerRow[] = [];
    let hcmCounter = 0;

    for (let idx = 0; idx < csvDealers.length; idx++) {
      const d = csvDealers[idx];
      const province = d.province || '';
      const region = d.region || '';
      if (province && (region === 'Bắc' || region === 'Trung' || region === 'Nam')) {
        insertProvReg.run(province, region);
      }

      const missingInfo = !d.contact_name || !d.phone || !d.address || !d.region || !d.province ? 1 : 0;
      const branchesCount = Math.max(0, parseInt(d.branches || '1', 10) || 1);

      // Assign staff by region & province
      let assignedStaffId = hcmEastStaffId;
      if (region === 'Bắc') {
        assignedStaffId = northStaffId;
      } else if (region === 'Trung') {
        if (['Lâm Đồng', 'Đắk Lắk', 'Đắk Nông', 'Gia Lai', 'Kon Tum'].includes(province)) {
          assignedStaffId = highlandStaffId;
        } else {
          assignedStaffId = centralCoastStaffId;
        }
      } else {
        if (province === 'TP. Hồ Chí Minh') {
          assignedStaffId = hcmCounter % 2 === 0 ? hcmEastStaffId : hcmWestStaffId;
          hcmCounter++;
        } else if (['Bình Dương', 'Đồng Nai', 'Bà Rịa - Vũng Tàu'].includes(province)) {
          assignedStaffId = bdDnBrvtStaffId;
        } else {
          assignedStaffId = mekongStaffId;
        }
      }

      // Assign tier (~8% cap 1, ~32% cap 2, ~60% garage; bigger/HCM-BD-DN lean higher)
      const isCoreHub = ['TP. Hồ Chí Minh', 'Bình Dương', 'Đồng Nai'].includes(province);
      const rTier = rng();
      let tierId = t3;
      let discountPct = 25;
      let creditLimit = 20000000;
      let termsDays = 7;

      if (branchesCount >= 3 || (isCoreHub && rTier < 0.12) || rTier < 0.05) {
        tierId = t1;
        discountPct = 35;
        creditLimit = 150000000;
        termsDays = 30;
      } else if (branchesCount >= 2 || (isCoreHub && rTier < 0.45) || rTier < 0.34) {
        tierId = t2;
        discountPct = 30;
        creditLimit = 60000000;
        termsDays = 15;
      }

      // Behavior profile distribution: ~15% VIP, ~35% Ổn định, ~20% Đang nguội, ~15% Ngủ đông, ~15% Mới
      const rBeh = rng();
      let profile = 'Ổn định';
      if (rBeh < 0.15) profile = 'VIP';
      else if (rBeh < 0.50) profile = 'Ổn định';
      else if (rBeh < 0.70) profile = 'Đang nguội';
      else if (rBeh < 0.85) profile = 'Ngủ đông';
      else profile = 'Mới';

      const createdOffsetDays = profile === 'Mới' ? -randInt(10, 52) : -randInt(200, 620);
      const createdAt = formatIsoDate(addDays(today, createdOffsetDays));

      const dealerId = Number(
        insertDealer.run(
          d.dealer_code,
          d.name,
          d.contact_name || '',
          d.phone || '',
          d.address || '',
          province,
          region,
          branchesCount,
          tierId,
          assignedStaffId,
          profile,
          missingInfo,
          missingInfo ? 'Cần bổ sung đầy đủ thông tin liên hệ và địa chỉ.' : '',
          createdAt
        ).lastInsertRowid
      );

      if (d.contact_name || d.phone) {
        insertContact.run(
          dealerId,
          d.contact_name || `Quản lý ${d.name}`,
          'Chủ cửa hàng / Người liên hệ chính',
          d.phone || '',
          d.phone || '',
          1
        );
      }

      if (branchesCount > 1) {
        insertBranch.run(dealerId, `${d.name} — Chi nhánh 1`, d.address || 'Đang cập nhật', province || 'TP. Hồ Chí Minh', d.phone || '');
        for (let b = 2; b <= Math.min(branchesCount, 4); b++) {
          insertBranch.run(dealerId, `${d.name} — Chi nhánh ${b}`, `Cơ sở ${b}, ${province || 'TP.HCM'}`, province || 'TP. Hồ Chí Minh', d.phone || '');
        }
      }

      insertAssign.run(dealerId, assignedStaffId, 'Trần Quốc Bảo', 'Phân công phụ trách theo khu vực địa lý ban đầu', createdAt);

      dealersList.push({
        id: dealerId,
        dealer_code: d.dealer_code,
        name: d.name,
        province,
        region,
        tier_id: tierId,
        discount_pct: discountPct,
        credit_limit_vnd: creditLimit,
        payment_terms_days: termsDays,
        staff_id: assignedStaffId,
        behavior_profile: profile,
      });
    }

    // 9. Orders, Order Items, Invoices, Payments (18 months history ~3,300+ orders)
    const insertOrder = db.prepare(
      `INSERT INTO orders (order_code, dealer_id, staff_id, warehouse_id, order_date, expected_delivery_date, delivered_date, status, approval_required, approval_reason, approved_by, approved_at, delivery_method, tracking_code, subtotal_before_vat_vnd, discount_vnd, total_before_vat_vnd, vat_rate, vat_amount_vnd, total_after_vat_vnd, cancel_reason, notes, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertOrderItem = db.prepare(
      `INSERT INTO order_items (order_id, product_id, quantity, delivered_quantity, list_price_vnd, discount_pct, unit_price_vnd, price_overridden, line_total_vnd, cost_total_vnd)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    );
    const insertOrderHist = db.prepare(
      `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by, note, changed_at) VALUES (?, ?, ?, ?, ?, ?)`
    );
    const insertInvoice = db.prepare(
      `INSERT INTO invoices (invoice_code, order_id, dealer_id, staff_id, invoice_date, due_date, subtotal_vnd, vat_rate, vat_amount_vnd, total_vnd, paid_vnd, status, notes, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertInvoiceItem = db.prepare(
      `INSERT INTO invoice_items (invoice_id, product_id, description, quantity, unit_price_vnd, line_total_vnd) VALUES (?, ?, ?, ?, ?, ?)`
    );
    const insertPayment = db.prepare(
      `INSERT INTO payments (payment_code, dealer_id, amount_vnd, payment_method, payment_date, reference_no, note, recorded_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertPayAlloc = db.prepare(
      `INSERT INTO payment_allocations (payment_id, invoice_id, allocated_vnd) VALUES (?, ?, ?)`
    );
    const insertDelivery = db.prepare(
      `INSERT INTO deliveries (order_id, delivery_code, delivery_method, tracking_code, shipped_at, received_at, receiver_name, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );

    let orderSeq = 1;
    let invoiceSeq = 1;
    let paymentSeq = 1;
    let deliverySeq = 1;

    // Pick ~65% of dealers to have zero debt, ~35% to have varying debt, and ~7 dealers over credit limit
    const overLimitDealerIndices = new Set<number>();
    for (let i = 0; i < dealersList.length && overLimitDealerIndices.size < 7; i++) {
      if (dealersList[i].behavior_profile === 'VIP' || dealersList[i].behavior_profile === 'Ổn định') {
        if (rng() < 0.12) overLimitDealerIndices.add(i);
      }
    }

    const dealerHasDebt = new Set<number>();
    for (let i = 0; i < dealersList.length; i++) {
      if (overLimitDealerIndices.has(i)) {
        dealerHasDebt.add(i);
      } else if (dealersList[i].behavior_profile !== 'Mới' && rng() < 0.34) {
        dealerHasDebt.add(i);
      }
    }

    const deliveryMethods = ['Giao hàng', 'Chuyển xe', 'Đại lý tự lấy'];
    const cancelReasons = ['Đại lý thay đổi dòng đèn khác', 'Khách lẻ hủy lịch lắp đặt', 'Điều chỉnh gộp đơn lớn hơn'];

    // Track last orders for warranty serial generation
    const soldSerialCandidates: Array<{ orderId: number; dealerId: number; productId: number; sku: string; saleDate: string }> = [];

    for (let dIdx = 0; dIdx < dealersList.length; dIdx++) {
      const dealer = dealersList[dIdx];
      const staffObj = staffDefs.find((_, idx) => staffIds[idx] === dealer.staff_id) || staffDefs[1];

      // Determine order dates for this dealer over the past 540 days (~18 months)
      const orderDatesOffset: number[] = [];
      if (dealer.behavior_profile === 'VIP') {
        let cursor = -540 + randInt(0, 14);
        while (cursor <= -3) {
          orderDatesOffset.push(cursor);
          // Seasonality: Q4/Tet slightly more frequent
          cursor += randInt(14, 26);
        }
      } else if (dealer.behavior_profile === 'Ổn định') {
        let cursor = -530 + randInt(0, 30);
        while (cursor <= -5) {
          orderDatesOffset.push(cursor);
          cursor += randInt(32, 56);
        }
      } else if (dealer.behavior_profile === 'Đang nguội') {
        const lastOrderDay = -randInt(48, 112);
        let cursor = -520 + randInt(0, 40);
        while (cursor < lastOrderDay - 35) {
          orderDatesOffset.push(cursor);
          cursor += randInt(40, 75);
        }
        orderDatesOffset.push(lastOrderDay);
      } else if (dealer.behavior_profile === 'Ngủ đông') {
        const lastOrderDay = -randInt(125, 290);
        let cursor = -530 + randInt(0, 45);
        while (cursor < lastOrderDay - 45) {
          orderDatesOffset.push(cursor);
          cursor += randInt(55, 95);
        }
        orderDatesOffset.push(lastOrderDay);
      } else {
        // Mới: either 0 orders or 1 recent order (< 45 days ago)
        if (rng() < 0.65) {
          orderDatesOffset.push(-randInt(6, 42));
        }
      }

      for (let oIdx = 0; oIdx < orderDatesOffset.length; oIdx++) {
        const offset = orderDatesOffset[oIdx];
        const orderDateObj = addDays(today, offset);
        const orderDateStr = formatIsoDate(orderDateObj);
        const isLastOrderOfDealer = oIdx === orderDatesOffset.length - 1;
        const isCancelled = rng() < 0.035 && !isLastOrderOfDealer;

        const whId = rng() < 0.7 ? whMainId : whBranchId;
        const lineCount = dealer.behavior_profile === 'VIP' ? randInt(2, 5) : randInt(1, 3);
        const chosenProducts: ProductRow[] = [];
        const usedPids = new Set<number>();
        for (let l = 0; l < lineCount; l++) {
          let p = pick(productsList);
          let guard = 0;
          while (usedPids.has(p.id) && guard < 10) {
            p = pick(productsList);
            guard++;
          }
          if (!usedPids.has(p.id)) {
            usedPids.add(p.id);
            chosenProducts.push(p);
          }
        }

        let subtotalBeforeVat = 0;
        let discountVnd = 0;
        let totalBeforeVat = 0;
        const lineData: Array<{
          product: ProductRow;
          qty: number;
          unitPrice: number;
          lineTotal: number;
          costTotal: number;
        }> = [];

        for (const p of chosenProducts) {
          let qty = 1;
          if (p.category === 'Bóng chân H') {
            qty = dealer.behavior_profile === 'VIP' ? randInt(8, 30) : randInt(4, 15);
          } else if (dealer.behavior_profile === 'VIP') {
            qty = randInt(2, 8);
          } else {
            qty = randInt(1, 4);
          }
          // Make over-limit dealers have larger recent orders
          if (overLimitDealerIndices.has(dIdx) && offset > -90) {
            qty += randInt(4, 10);
          }

          const unitPrice = Math.round(p.list_price_vnd * (1 - dealer.discount_pct / 100));
          const listLine = p.list_price_vnd * qty;
          const netLine = unitPrice * qty;
          subtotalBeforeVat += listLine;
          discountVnd += listLine - netLine;
          totalBeforeVat += netLine;
          lineData.push({
            product: p,
            qty,
            unitPrice,
            lineTotal: netLine,
            costTotal: p.cost_price_vnd * qty,
          });
        }

        const vatRate = 8;
        const vatAmount = Math.round(totalBeforeVat * (vatRate / 100));
        const totalAfterVat = totalBeforeVat + vatAmount;
        const orderCode = `DH-${orderDateObj.getFullYear()}-${String(orderSeq++).padStart(6, '0')}`;
        const deliveredDateObj = addDays(orderDateObj, randInt(1, 3));
        const deliveredDateStr = isCancelled ? null : formatIsoDate(deliveredDateObj);
        const deliveryMethod = pick(deliveryMethods);
        const trackingCode = deliveryMethod === 'Giao hàng' ? `GHN${randInt(10000000, 99999999)}` : deliveryMethod === 'Chuyển xe' ? `CX-${randInt(1000, 9999)}` : '';

        // Determine payment status for historical orders
        let shouldLeaveUnpaid = false;
        if (!isCancelled && dealerHasDebt.has(dIdx)) {
          if (overLimitDealerIndices.has(dIdx) && offset > -100) {
            shouldLeaveUnpaid = true;
          } else if (isLastOrderOfDealer || (offset > -95 && rng() < 0.45)) {
            shouldLeaveUnpaid = true;
          }
        }

        const status = isCancelled
          ? 'Đã hủy'
          : shouldLeaveUnpaid
            ? 'Đại lý đã nhận'
            : 'Đã thanh toán / Còn nợ';

        const orderId = Number(
          insertOrder.run(
            orderCode,
            dealer.id,
            dealer.staff_id,
            whId,
            orderDateStr,
            formatIsoDate(addDays(orderDateObj, 2)),
            deliveredDateStr,
            status,
            0,
            '',
            null,
            null,
            deliveryMethod,
            trackingCode,
            subtotalBeforeVat,
            discountVnd,
            totalBeforeVat,
            vatRate,
            vatAmount,
            totalAfterVat,
            isCancelled ? pick(cancelReasons) : '',
            '',
            staffObj.name,
            formatIsoDateTime(orderDateObj)
          ).lastInsertRowid
        );

        for (const ld of lineData) {
          insertOrderItem.run(
            orderId,
            ld.product.id,
            ld.qty,
            isCancelled ? 0 : ld.qty,
            ld.product.list_price_vnd,
            dealer.discount_pct,
            ld.unitPrice,
            ld.lineTotal,
            ld.costTotal
          );
          if (!isCancelled && ld.product.requires_serial === 1 && soldSerialCandidates.length < 180) {
            soldSerialCandidates.push({
              orderId,
              dealerId: dealer.id,
              productId: ld.product.id,
              sku: ld.product.sku,
              saleDate: deliveredDateStr || orderDateStr,
            });
          }
        }

        insertOrderHist.run(orderId, '', 'Đã xác nhận', staffObj.name, 'Lên đơn hàng đại lý', formatIsoDateTime(orderDateObj));
        if (isCancelled) {
          insertOrderHist.run(orderId, 'Đã xác nhận', 'Đã hủy', staffObj.name, 'Hủy đơn theo yêu cầu', formatIsoDateTime(addDays(orderDateObj, 1)));
        } else {
          insertOrderHist.run(orderId, 'Đã xác nhận', 'Đã xuất kho', 'Lê Văn Sơn', 'Xuất kho đủ số lượng', formatIsoDateTime(addDays(orderDateObj, 1)));
          insertOrderHist.run(orderId, 'Đã xuất kho', 'Đại lý đã nhận', staffObj.name, 'Đại lý xác nhận đã nhận đủ hàng', formatIsoDateTime(deliveredDateObj));
          insertDelivery.run(
            orderId,
            `GH-${String(deliverySeq++).padStart(6, '0')}`,
            deliveryMethod,
            trackingCode,
            formatIsoDateTime(addDays(orderDateObj, 1)),
            formatIsoDateTime(deliveredDateObj),
            dealer.name,
            'Giao đủ kiện hàng nguyên đai nguyên kiện'
          );

          // Issue Invoice
          const invoiceCode = `INV-${orderDateObj.getFullYear()}-${String(invoiceSeq++).padStart(6, '0')}`;
          const dueDateObj = addDays(orderDateObj, dealer.payment_terms_days);
          const dueDateStr = formatIsoDate(dueDateObj);

          let paidVnd = totalAfterVat;
          let invStatus: 'Đã thanh toán' | 'Đã phát hành' | 'Quá hạn' = 'Đã thanh toán';

          if (shouldLeaveUnpaid) {
            const partial = rng() < 0.35 ? Math.round(totalAfterVat * (randInt(20, 50) / 100)) : 0;
            paidVnd = partial;
            invStatus = dueDateObj < today ? 'Quá hạn' : 'Đã phát hành';
          }

          const invoiceId = Number(
            insertInvoice.run(
              invoiceCode,
              orderId,
              dealer.id,
              dealer.staff_id,
              orderDateStr,
              dueDateStr,
              totalBeforeVat,
              vatRate,
              vatAmount,
              totalAfterVat,
              paidVnd,
              invStatus,
              '',
              'Trần Thu Hà',
              formatIsoDateTime(orderDateObj)
            ).lastInsertRowid
          );

          for (const ld of lineData) {
            insertInvoiceItem.run(invoiceId, ld.product.id, ld.product.name, ld.qty, ld.unitPrice, ld.lineTotal);
          }

          if (paidVnd > 0) {
            const payDateObj = addDays(orderDateObj, randInt(1, Math.max(2, dealer.payment_terms_days - 1)));
            const safePayDate = payDateObj > today ? today : payDateObj;
            const payCode = `PT-${safePayDate.getFullYear()}-${String(paymentSeq++).padStart(6, '0')}`;
            const payId = Number(
              insertPayment.run(
                payCode,
                dealer.id,
                paidVnd,
                rng() < 0.78 ? 'Chuyển khoản' : 'Tiền mặt',
                formatIsoDate(safePayDate),
                `FT${randInt(100000, 999999)}`,
                `Thanh toán cho hóa đơn ${invoiceCode}`,
                'Trần Thu Hà',
                formatIsoDateTime(safePayDate)
              ).lastInsertRowid
            );
            insertPayAlloc.run(payId, invoiceId, paidVnd);
          }
        }
      }
    }

    // 10. Create ~25 open orders across every active pipeline status at "today"
    const openStatuses: Array<{
      status: string;
      daysAgo: number;
      approvalRequired?: number;
      approvalReason?: string;
    }> = [
      { status: 'Báo giá', daysAgo: 0 },
      { status: 'Báo giá', daysAgo: 1 },
      { status: 'Báo giá', daysAgo: 2 },
      { status: 'Chờ duyệt', daysAgo: 1, approvalRequired: 1, approvalReason: 'Đơn hàng mới làm tổng công nợ vượt hạn mức đại lý' },
      { status: 'Chờ duyệt', daysAgo: 2, approvalRequired: 1, approvalReason: 'Đại lý có hóa đơn quá hạn trên 30 ngày' },
      { status: 'Chờ duyệt', daysAgo: 4, approvalRequired: 1, approvalReason: 'Đơn giá trị cao vượt hạn mức tín dụng' },
      { status: 'Đã xác nhận', daysAgo: 1 },
      { status: 'Đã xác nhận', daysAgo: 2 },
      { status: 'Đã xác nhận', daysAgo: 4 },
      { status: 'Đã xác nhận', daysAgo: 5 },
      { status: 'Đang chuẩn bị hàng', daysAgo: 1 },
      { status: 'Đang chuẩn bị hàng', daysAgo: 2 },
      { status: 'Đang chuẩn bị hàng', daysAgo: 4 },
      { status: 'Đang chuẩn bị hàng', daysAgo: 0 },
      { status: 'Đã xuất kho', daysAgo: 2 },
      { status: 'Đã xuất kho', daysAgo: 3 },
      { status: 'Đã xuất kho', daysAgo: 5 },
      { status: 'Đã xuất kho', daysAgo: 6 },
      { status: 'Đang giao', daysAgo: 1 },
      { status: 'Đang giao', daysAgo: 3 },
      { status: 'Đang giao', daysAgo: 4 },
      { status: 'Đang giao', daysAgo: 5 },
      { status: 'Đại lý đã nhận', daysAgo: 3 },
      { status: 'Đại lý đã nhận', daysAgo: 6 },
      { status: 'Đại lý đã nhận', daysAgo: 9 },
    ];

    const hcmEastDealers = dealersList.filter((d) => d.staff_id === hcmEastStaffId);
    const otherActiveDealers = dealersList.filter((d) => d.staff_id !== hcmEastStaffId && d.behavior_profile !== 'Ngủ đông');

    for (let i = 0; i < openStatuses.length; i++) {
      const cfg = openStatuses[i];
      // Ensure ~8 open orders belong to kinhdoanh@ledpro.demo so sales rep view is rich
      const dealer = i < 8 && hcmEastDealers.length > 0
        ? hcmEastDealers[(i * 7) % hcmEastDealers.length]
        : otherActiveDealers[(i * 11) % otherActiveDealers.length];
      const staffObj = staffDefs.find((_, idx) => staffIds[idx] === dealer.staff_id) || staffDefs[1];
      const orderDateObj = addDays(today, -cfg.daysAgo);
      const orderDateStr = formatIsoDate(orderDateObj);
      const whId = i % 3 === 0 ? whBranchId : whMainId;

      const p1 = productsList[(i * 3) % productsList.length];
      const p2 = productsList[(i * 3 + 5) % productsList.length];
      const items = [
        { p: p1, qty: p1.category === 'Bóng chân H' ? 10 : 3 },
        { p: p2, qty: p2.category === 'Bóng chân H' ? 6 : 2 },
      ];

      let subtotal = 0;
      let disc = 0;
      let net = 0;
      for (const it of items) {
        const up = Math.round(it.p.list_price_vnd * (1 - dealer.discount_pct / 100));
        subtotal += it.p.list_price_vnd * it.qty;
        net += up * it.qty;
        disc += (it.p.list_price_vnd - up) * it.qty;
      }
      const vat = Math.round(net * 0.08);
      const afterVat = net + vat;
      const orderCode = `DH-${today.getFullYear()}-${String(orderSeq++).padStart(6, '0')}`;
      const method = i % 3 === 0 ? 'Đại lý tự lấy' : i % 3 === 1 ? 'Chuyển xe' : 'Giao hàng';
      const tracking = method === 'Giao hàng' ? `GHTK${randInt(1000000, 9999999)}` : method === 'Chuyển xe' ? `XE-${randInt(100, 999)}` : '';

      const orderId = Number(
        insertOrder.run(
          orderCode,
          dealer.id,
          dealer.staff_id,
          whId,
          orderDateStr,
          formatIsoDate(addDays(orderDateObj, 2)),
          cfg.status === 'Đại lý đã nhận' ? formatIsoDate(addDays(orderDateObj, 2)) : null,
          cfg.status,
          cfg.approvalRequired || 0,
          cfg.approvalReason || '',
          null,
          null,
          method,
          tracking,
          subtotal,
          disc,
          net,
          8,
          vat,
          afterVat,
          '',
          cfg.status === 'Báo giá' ? 'Khách đang cân nhắc số lượng đèn bi gầm A11 Ultra' : 'Đơn hàng ưu tiên xử lý trong ngày',
          staffObj.name,
          formatIsoDateTime(orderDateObj)
        ).lastInsertRowid
      );

      for (const it of items) {
        const up = Math.round(it.p.list_price_vnd * (1 - dealer.discount_pct / 100));
        insertOrderItem.run(
          orderId,
          it.p.id,
          it.qty,
          ['Đã xuất kho', 'Đang giao', 'Đại lý đã nhận'].includes(cfg.status) ? it.qty : 0,
          it.p.list_price_vnd,
          dealer.discount_pct,
          up,
          up * it.qty,
          it.p.cost_price_vnd * it.qty
        );

        // Reserve stock for confirmed/preparing orders
        if (['Đã xác nhận', 'Đang chuẩn bị hàng'].includes(cfg.status)) {
          db.prepare(`UPDATE stock_levels SET reserved = reserved + ? WHERE product_id = ? AND warehouse_id = ?`).run(
            it.qty,
            it.p.id,
            whId
          );
        }
      }

      insertOrderHist.run(orderId, '', cfg.status, staffObj.name, `Trạng thái hiện tại: ${cfg.status}`, formatIsoDateTime(orderDateObj));
      if (['Đã xuất kho', 'Đang giao', 'Đại lý đã nhận'].includes(cfg.status)) {
        insertDelivery.run(
          orderId,
          `GH-${String(deliverySeq++).padStart(6, '0')}`,
          method,
          tracking,
          formatIsoDateTime(addDays(orderDateObj, 1)),
          cfg.status === 'Đại lý đã nhận' ? formatIsoDateTime(addDays(orderDateObj, 2)) : null,
          dealer.name,
          ''
        );
      }
    }

    // 11. Stock movements history (for Inventory module)
    const insertMove = db.prepare(
      `INSERT INTO stock_movements (movement_code, movement_type, product_id, warehouse_id, target_warehouse_id, quantity, reference_type, reference_id, note, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
    );
    for (let m = 0; m < 45; m++) {
      const p = productsList[m % productsList.length];
      const wh = m % 3 === 0 ? whBranchId : whMainId;
      const moveDate = formatIsoDateTime(addDays(today, -randInt(1, 60)));
      const mType = m % 5 === 0 ? 'Nhập kho' : m % 5 === 1 ? 'Chuyển kho' : 'Xuất kho';
      insertMove.run(
        `NK-${today.getFullYear()}-${String(m + 1).padStart(5, '0')}`,
        mType,
        p.id,
        wh,
        mType === 'Chuyển kho' ? (wh === whMainId ? whBranchId : whMainId) : null,
        randInt(2, 20),
        mType === 'Xuất kho' ? 'ORDER' : 'MANUAL',
        mType === 'Nhập kho' ? 'Nhập lô hàng LEDPRO chính hãng từ nhà máy' : mType === 'Chuyển kho' ? 'Điều chuyển cân bằng tồn kho giữa 2 kho TP.HCM' : 'Xuất hàng giao đại lý theo đơn',
        'Lê Văn Sơn',
        moveDate
      );
    }

    // 12. Serial Numbers & Warranty Records (40+ sold warranty records + in-stock serials)
    const insertSerial = db.prepare(
      `INSERT INTO serial_numbers (serial_code, product_id, warehouse_id, order_id, dealer_id, status, sold_date, warranty_expiry_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertWarranty = db.prepare(
      `INSERT INTO warranty_records (serial_code, product_id, dealer_id, order_id, sale_date, warranty_expiry_date, status, claim_count, last_claim_note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const usedSerials = new Set<string>();
    const makeSerialCode = (sku: string, yymm: string, num: number) => {
      const shortSku = sku.replace('LP-', '').replace(/-/g, '').slice(0, 5);
      return `LP-${shortSku}-${yymm}-${String(num).padStart(6, '0')}`;
    };

    // Sold warranty serials (50 records including easy-to-demo codes)
    for (let w = 0; w < 50; w++) {
      const cand = soldSerialCandidates[w % soldSerialCandidates.length];
      const saleD = new Date(cand.saleDate);
      const expD = new Date(saleD.getTime());
      expD.setFullYear(expD.getFullYear() + 1);
      const yymm = `${String(saleD.getFullYear()).slice(2)}${String(saleD.getMonth() + 1).padStart(2, '0')}`;
      const serialCode = w === 0 ? 'LP-A9N-2605-000123' : w === 1 ? 'LP-A11U-2605-000124' : makeSerialCode(cand.sku, yymm, 100 + w);
      if (usedSerials.has(serialCode)) continue;
      usedSerials.add(serialCode);

      const warrantyStatus = expD < today ? 'Hết hạn' : w % 12 === 0 ? 'Đang bảo hành' : 'Còn hạn';
      const serialStatus = warrantyStatus === 'Đang bảo hành' ? 'Bảo hành' : 'Đã xuất';

      insertSerial.run(
        serialCode,
        cand.productId,
        null,
        cand.orderId,
        cand.dealerId,
        serialStatus,
        cand.saleDate,
        formatIsoDate(expD)
      );
      insertWarranty.run(
        serialCode,
        cand.productId,
        cand.dealerId,
        cand.orderId,
        cand.saleDate,
        formatIsoDate(expD),
        warrantyStatus,
        w % 12 === 0 ? 1 : 0,
        w % 12 === 0 ? 'Kiểm tra driver quạt tản nhiệt và đổi mới linh kiện theo chính sách 12 tháng.' : ''
      );
    }

    // In-stock serials for applicable products
    let stockSerialNum = 500;
    for (const p of productsList) {
      if (p.requires_serial === 1) {
        for (let k = 0; k < 6; k++) {
          const code = makeSerialCode(p.sku, '2611', stockSerialNum++);
          if (!usedSerials.has(code)) {
            usedSerials.add(code);
            insertSerial.run(code, p.id, k % 2 === 0 ? whMainId : whBranchId, null, null, 'Trong kho', null, null);
          }
        }
      }
    }

    // 13. Care Activities (650+ realistic interactions)
    const insertCare = db.prepare(
      `INSERT INTO care_activities (dealer_id, staff_id, activity_type, summary, outcome, next_follow_up_date, activity_date)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    const careTypes = ['Gọi điện', 'Zalo', 'Thăm trực tiếp', 'Đào tạo', 'Khiếu nại'] as const;
    const careSummaries: Record<string, string[]> = {
      'Gọi điện': [
        'Gọi hỏi thăm tình hình bán hàng tuần này và báo tồn kho A11 Ultra mới về.',
        'Trao đổi chương trình thưởng doanh số tháng và nhắc công nợ đến hạn.',
        'Xác nhận lịch giao chành xe và kiểm tra phản hồi khách lắp đặt bi gầm A9 New.',
      ],
      'Zalo': [
        'Gửi bảng giá cập nhật và bộ ảnh truyền thông LEDPRO Gen X qua Zalo.',
        'Gửi video hướng dẫn căn chỉnh tim đèn trên bảng căn chỉnh chuẩn.',
        'Nhắc đại lý gửi lại thông tin serial bảo hành để kho xuất đổi mới.',
      ],
      'Thăm trực tiếp': [
        'Ghé thăm xưởng, kiểm tra trưng bày tủ mẫu và gắn thêm bạt phủ capo LEDPRO.',
        'Khảo sát mặt bằng lắp bảng hiệu LEDPRO mới và chụp ảnh nghiệm thu.',
        'Làm việc trực tiếp với chủ garage về gói nhập hàng đầu tháng.',
      ],
      'Đào tạo': [
        'Đào tạo kỹ thuật viên cách đi dây relay và căn chỉnh góc chiếu thấu kính TIR.',
        'Tập huấn đội ngũ tư vấn cách phân biệt dòng A11 Ultra và A11 Premium cho khách.',
      ],
      'Khiếu nại': [
        'Phản ánh chậm giao hàng chành xe tuyến miền Tây, đã hỗ trợ tra mã vận đơn.',
        'Khách phản hồi hơi ẩm nhẹ mặt kính sau mưa lớn, đã hướng dẫn quy trình bảo hành nhanh.',
      ],
    };

    let careCount = 0;
    for (let dIdx = 0; dIdx < dealersList.length; dIdx++) {
      const dealer = dealersList[dIdx];
      const countForDealer = dealer.behavior_profile === 'VIP' ? 3 : dealer.behavior_profile === 'Ổn định' ? 2 : 1;
      for (let c = 0; c < countForDealer; c++) {
        const cType = careTypes[(dIdx + c) % 4 === 3 && rng() < 0.2 ? 4 : randInt(0, 3)];
        const actDate = addDays(today, -randInt(1, 120));
        const followUp = c === 0 && ['Đang nguội', 'Ngủ đông', 'VIP'].includes(dealer.behavior_profile)
          ? formatIsoDate(addDays(today, randInt(0, 5)))
          : null;
        insertCare.run(
          dealer.id,
          dealer.staff_id,
          cType,
          pick(careSummaries[cType]),
          rng() < 0.75 ? 'Đại lý phản hồi tích cực, dự kiến lên đơn trong tuần.' : 'Cần theo dõi thêm và gọi lại.',
          followUp,
          formatIsoDateTime(actDate)
        );
        careCount++;
      }
    }

    // 14. Support Tickets (30 tickets)
    const insertTicket = db.prepare(
      `INSERT INTO support_tickets (ticket_code, dealer_id, staff_id, category, priority, subject, description, status, response_hours, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const ticketSubjects = [
      { cat: 'Kỹ thuật', sub: 'Hỗ trợ đấu nối CANBUS cho xe Mazda CX-5 đời 2024', pri: 'Cao' },
      { cat: 'Bảo hành', sub: 'Yêu cầu kiểm tra bảo hành đèn bi gầm A9 New bị mờ tim', pri: 'Trung bình' },
      { cat: 'Đổi trả', sub: 'Đổi chân bóng H7 sang H11 do đại lý đặt nhầm chân xe khách', pri: 'Thấp' },
      { cat: 'Giao nhận', sub: 'Thiếu 1 bộ bạt phủ capo kèm theo đơn hàng giao chành xe', pri: 'Trung bình' },
    ];
    const ticketStatuses = ['Mới', 'Đang xử lý', 'Chờ phản hồi', 'Đã giải quyết'];
    for (let tk = 0; tk < 30; tk++) {
      const dealer = dealersList[(tk * 13) % dealersList.length];
      const tpl = ticketSubjects[tk % ticketSubjects.length];
      const st = ticketStatuses[tk % ticketStatuses.length];
      const crDate = addDays(today, -randInt(1, 25));
      insertTicket.run(
        `HT-${today.getFullYear()}-${String(tk + 1).padStart(4, '0')}`,
        dealer.id,
        dealer.staff_id,
        tpl.cat,
        tpl.pri,
        tpl.sub,
        `${tpl.sub} — Đại lý ${dealer.name} (${dealer.province}).`,
        st,
        st === 'Đã giải quyết' ? randInt(2, 16) : randInt(1, 6),
        formatIsoDateTime(crDate),
        formatIsoDateTime(addDays(crDate, 1))
      );
    }

    // 15. Dealer Support Items (Bảng hiệu, Đồng phục, Bảng căn chỉnh đèn, Bạt phủ capo, Catalogue)
    const insertSuppItem = db.prepare(
      `INSERT INTO dealer_support_items (dealer_id, item_name, quantity, delivered_date, note) VALUES (?, ?, ?, ?, ?)`
    );
    const suppCatalog = [
      'Bảng hiệu LEDPRO mica hộp đèn (2.4m x 0.8m)',
      'Áo đồng phục kỹ thuật viên LEDPRO',
      'Bảng căn chỉnh đèn laser chuyên dụng LEDPRO',
      'Bạt phủ capo bảo vệ xe LEDPRO',
      'Kệ trưng bày demo đèn tăng sáng + Bộ catalogue sản phẩm',
    ];
    for (let dIdx = 0; dIdx < dealersList.length; dIdx++) {
      const dealer = dealersList[dIdx];
      if (dealer.tier_id === t1 || dealer.tier_id === t2 || rng() < 0.35) {
        const numItems = dealer.tier_id === t1 ? 4 : 2;
        for (let s = 0; s < numItems; s++) {
          insertSuppItem.run(
            dealer.id,
            suppCatalog[s],
            s === 1 ? randInt(3, 8) : s === 3 ? randInt(2, 4) : 1,
            formatIsoDate(addDays(today, -randInt(30, 300))),
            'Đã bàn giao & nghiệm thu hình ảnh tại cửa hàng'
          );
        }
      }
    }

    // 16. Debt Reminders for some overdue dealers
    const insertReminder = db.prepare(
      `INSERT INTO debt_reminders (dealer_id, channel, message_content, promise_to_pay_date, reminded_by, reminded_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const dIdx of Array.from(dealerHasDebt).slice(0, 15)) {
      const dealer = dealersList[dIdx];
      insertReminder.run(
        dealer.id,
        'Zalo',
        `Kính gửi Quý đại lý ${dealer.name}, LEDPRO xin nhắc lịch thanh toán công nợ đến hạn. Trân trọng cảm ơn Quý đối tác!`,
        formatIsoDate(addDays(today, randInt(2, 10))),
        'Trần Thu Hà',
        formatIsoDateTime(addDays(today, -randInt(1, 5)))
      );
    }

    // 17. Settings
    const insertSetting = db.prepare(`INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, datetime('now', 'localtime'))`);
    insertSetting.run(
      'company',
      JSON.stringify({
        brand: 'LEDPRO',
        tagline: 'GIẢI PHÁP TĂNG SÁNG HÀNG ĐẦU THỊ TRƯỜNG',
        legalName: 'Công ty TNHH Thương Mại & Dịch Vụ Hưng Thịnh Car Accessories',
        headOffice: 'Số 47/11 Thạnh Lộc 8, Khu Phố 2, Phường An Phú Đông, TP.HCM',
        branchOffice: 'Số 87 Nguyễn Thị Nhung, Phường Hiệp Bình, TP.HCM',
        hotline: '0767.62.62.62',
        email: 'hungthinhcaraccessories@gmail.com',
        website: 'ledpro.com.vn',
        logoUrl: 'https://ledpro.com.vn/upload/photo/nh-post-34-6456.png',
        taxCode: '0317894512',
      })
    );
    insertSetting.run(
      'thresholds',
      JSON.stringify({
        coolingDays: 45,
        dormantDays: 120,
        newDealerDays: 60,
        defaultVatRate: 8,
        overdueBlockDays: 30,
      })
    );
    insertSetting.run(
      'bonus_rules',
      JSON.stringify([
        { minRevenueVnd: 50000000, bonusPct: 1, label: 'Mốc Đồng (≥ 50 triệu)' },
        { minRevenueVnd: 100000000, bonusPct: 2, label: 'Mốc Bạc (≥ 100 triệu)' },
        { minRevenueVnd: 200000000, bonusPct: 3, label: 'Mốc Vàng (≥ 200 triệu)' },
      ])
    );
    insertSetting.run(
      'dealer_policy',
      JSON.stringify([
        'Chiết khấu cao ngay từ đơn hàng đầu tiên (25% - 35% theo cấp đại lý).',
        'Thưởng doanh số tháng linh hoạt: 1% từ 50 triệu, 2% từ 100 triệu, 3% từ 200 triệu.',
        'Hỗ trợ bảng hiệu hộp đèn LEDPRO, áo đồng phục, bảng căn chỉnh đèn, bạt phủ capo.',
        'Cung cấp đầy đủ tài liệu marketing, hình ảnh/video và đào tạo kỹ thuật - bán hàng.',
        'Chính sách bảo hành minh bạch 12 tháng điện tử và hỗ trợ đổi trả linh hoạt.',
      ])
    );

    // 18. Initial Audit Log
    db.prepare(
      `INSERT INTO audit_logs (user_email, user_name, role_id, action, entity_type, entity_id, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))`
    ).run(
      'system@ledpro.demo',
      'Hệ thống LEDPRO DMS',
      'owner',
      'KHỞI TẠO DỮ LIỆU',
      'system',
      'seed-2026',
      `Đã nạp ${dealersList.length} đại lý thực tế, ${productsList.length} sản phẩm và dữ liệu mẫu (seed=2026).`
    );

    return {
      dealersCount: dealersList.length,
      productsCount: productsList.length,
      ordersCount: orderSeq - 1,
      invoicesCount: invoiceSeq - 1,
      careCount,
    };
  });

  return transaction();
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url).endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop() || 'seed.ts');
if (isMain) {
  const result = runSeed(true);
  console.log('LEDPRO DMS Seed hoàn tất:', result);
}
