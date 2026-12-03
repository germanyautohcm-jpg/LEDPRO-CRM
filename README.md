# LEDPRO DMS — Hệ thống Quản lý Đại lý & Phân phối (Giai đoạn 1)

Chế độ vận hành hiện tại: **Node.js + Express + SQLite (`data/ledpro.db`)** kèm đầy đủ 488 đại lý và 16 sản phẩm thật từ tệp CSV.

## Hướng dẫn chạy nhanh (5 bước)
1. Cài đặt thư viện: `npm install`
2. Nạp dữ liệu thật & dữ liệu mẫu: `npm run seed`
3. Chạy ứng dụng (API + Giao diện tại cổng 3000): `npm run dev`
4. Mở trình duyệt tại `http://localhost:3000` và dùng các nút **"Đăng nhập nhanh"** (mật khẩu chung `Demo@123`).
5. Đóng gói bản production: `npm run build` rồi chạy `npm start`.

## Tài khoản demo (Mật khẩu: `Demo@123`)
- **Chủ doanh nghiệp**: `chu@ledpro.demo`
- **Kế toán**: `ketoan@ledpro.demo`
- **Trưởng kinh doanh**: `truongkd@ledpro.demo`
- **Nhân viên kinh doanh**: `kinhdoanh@ledpro.demo` (chỉ thấy đại lý phụ trách, không thấy giá vốn)
- **Thủ kho**: `thukho@ledpro.demo` (không truy cập được công nợ / hóa đơn)
