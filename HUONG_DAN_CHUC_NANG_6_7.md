# Chức năng 6 & 7 – Yêu thích và CMS

## Chạy project
```
npm install      # nếu chưa có node_modules
npm start        # http://localhost:3000
```
Lần chạy đầu server tự tạo bảng `favorites` và tài khoản Admin ban đầu:

| Tên đăng nhập | Mật khẩu |
|---|---|
| `admin` (hoặc email `admin@amthuc.local`) | `Admin@12345` |

Đổi bằng biến môi trường trước khi chạy (chỉ có tác dụng khi chưa có Admin nào):
`ADMIN_USERNAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`. Có thể đặt `PORT` và `AUTH_SECRET`.
Admin đăng nhập có thể nâng quyền người dùng khác trong CMS › Người dùng.

## File mới / file được sửa
- Mới: `favorites.js`, `admin.js`, `features.css`
- Sửa nhỏ: `server.js` (API + token + phân quyền), `index.html` (nút tim, menu, hàm `esc()`), `landing.js` (lưu token)
- Bản gốc các file đã sửa: thư mục `_backup_original` (không nằm trong gói này, xem file zip gốc của bạn)

## API
- Auth: `POST /api/auth/login|register` (nay trả thêm `token`), `GET /api/auth/me`
- Yêu thích (cần đăng nhập): `GET /api/favorites`, `POST /api/favorites {item_type,item_id}`, `DELETE /api/favorites/:type/:id` (type = place | food | restaurant)
- CMS (chỉ Admin): `GET /api/admin/stats`; CRUD `/api/admin/{provinces|places|foods|restaurants}`; `/api/admin/links`; `/api/admin/users`
