const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const { fetchGoogleSheetData, getConfiguredSheetId } = require('./googleSheetSync');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '2mb' }));
// Không cho tải trực tiếp DB (chứa hash mật khẩu), source server, file bí mật...
app.use((req, res, next) => {
    let p = req.path;
    try { p = decodeURIComponent(p); } catch (e) { return res.status(400).end(); }
    if (/(^|\/)\./.test(p) || /^\/(server\.js|googleSheetSync\.js|render\.yaml|MO_WEB\.bat|DAY_LEN_GITHUB\.bat|package(-lock)?\.json|node_modules|_backup_original)(\/|$)/i.test(p) || /\.(sqlite|sql|db|tmp)$/i.test(p)) {
        return res.status(404).end();
    }
    next();
});
app.use(express.static(__dirname, { dotfiles: 'ignore' }));

let db = null;
const databaseFilePath = path.join(__dirname, 'am_thuc_vietnam.sqlite');

// Hàm chuyển đổi cú pháp escape chuỗi của MySQL (\', \n...) sang chuẩn SQLite
function convertMySqlToSqlite(sqlContent) {
    let cleaned = sqlContent
        .replace(/CREATE DATABASE[\s\S]*?;/gi, '')
        .replace(/USE\s+\w+;/gi, '')
        .replace(/SET\s+.*?;/gi, '')
        .replace(/ENGINE=InnoDB.*?;/gi, ';')
        .replace(/CHARACTER SET\s+\w+/gi, '')
        .replace(/COLLATE\s+\w+/gi, '')
        .replace(/,\s*CONSTRAINT\s+[^\n]+/gi, '')
        .replace(/LONGTEXT/gi, 'TEXT');

    let out = [];
    let inStr = false;
    let i = 0;
    const n = cleaned.length;

    while (i < n) {
        const ch = cleaned[i];
        if (!inStr) {
            if (ch === "'") inStr = true;
            out.push(ch);
            i++;
        } else {
            if (ch === '\\' && i + 1 < n) {
                const nxt = cleaned[i + 1];
                if (nxt === "'") out.push("''");
                else if (nxt === '"') out.push('"');
                else if (nxt === 'n') out.push('\n');
                else if (nxt === 'r') out.push('\r');
                else if (nxt === 't') out.push('\t');
                else if (nxt === '\\') out.push('\\');
                else out.push(nxt);
                i += 2;
            } else if (ch === "'") {
                if (i + 1 < n && cleaned[i + 1] === "'") {
                    out.push("''");
                    i += 2;
                } else {
                    inStr = false;
                    out.push("'");
                }
            } else {
                out.push(ch);
            }
            i++;
        }
    }
    return out.join('');
}

function queryAll(sql, params = []) {
    const stmt = db.prepare(sql);
    if (params.length) stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    stmt.free();
    return rows;
}

function getOne(sql, params = []) {
    return queryAll(sql, params)[0] || null;
}

// Ghi ra file tạm rồi đổi tên để tránh hỏng DB nếu server bị tắt giữa chừng
function saveDatabase() {
    const tmp = databaseFilePath + '.tmp';
    fs.writeFileSync(tmp, Buffer.from(db.export()));
    fs.renameSync(tmp, databaseFilePath);
}

// Chạy nhiều lệnh ghi trong 1 transaction, lỗi thì rollback, thành công thì lưu file 1 lần
function runTx(fn) {
    db.run('BEGIN');
    try {
        const result = fn();
        db.run('COMMIT');
        saveDatabase();
        return result;
    } catch (error) {
        try { db.run('ROLLBACK'); } catch (e) { /* ignore */ }
        throw error;
    }
}

function httpError(status, message) {
    const err = new Error(message);
    err.status = status;
    return err;
}

// ===== Xác thực bằng token ký HMAC (không cần thêm thư viện) =====
function loadAuthSecret() {
    if (process.env.AUTH_SECRET) return process.env.AUTH_SECRET;
    const file = path.join(__dirname, '.auth_secret');
    try {
        return fs.readFileSync(file, 'utf8').trim();
    } catch (e) {
        const secret = crypto.randomBytes(48).toString('hex');
        fs.writeFileSync(file, secret, { mode: 0o600 });
        return secret;
    }
}
const AUTH_SECRET = loadAuthSecret();
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function hmac(body) {
    return crypto.createHmac('sha256', AUTH_SECRET).update(body).digest('base64url');
}

function signToken(userId) {
    const body = Buffer.from(JSON.stringify({ uid: userId, exp: Date.now() + TOKEN_TTL_MS })).toString('base64url');
    return `${body}.${hmac(body)}`;
}

function verifyToken(token) {
    const [body, sig] = String(token || '').split('.');
    if (!body || !sig) return null;
    const a = Buffer.from(sig);
    const b = Buffer.from(hmac(body));
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try {
        const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
        return payload.exp > Date.now() ? payload : null;
    } catch (e) {
        return null;
    }
}

const USER_PUBLIC_COLS = 'id, username, email, role, display_name, bio, avatar_url, cover_url';

// Luôn đọc lại user từ DB để đổi vai trò / xoá tài khoản có hiệu lực ngay
function authenticate(req, res, next) {
    const match = /^Bearer (.+)$/.exec(req.headers.authorization || '');
    const payload = match && verifyToken(match[1]);
    const user = payload && getOne(`SELECT ${USER_PUBLIC_COLS} FROM users WHERE id = ?`, [payload.uid]);
    if (!user) {
        return res.status(401).json({ error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.' });
    }
    req.user = user;
    next();
}

function optionalAuthenticate(req, res, next) {
    const match = /^Bearer (.+)$/.exec(req.headers.authorization || '');
    const payload = match && verifyToken(match[1]);
    req.user = (payload && getOne(`SELECT ${USER_PUBLIC_COLS} FROM users WHERE id = ?`, [payload.uid])) || null;
    next();
}

function requireAdmin(req, res, next) {
    if (req.user.role !== 'Admin') {
        return res.status(403).json({ error: 'Bạn không có quyền thực hiện thao tác này.' });
    }
    next();
}

// Giới hạn đăng nhập sai: 10 lần / 15 phút cho mỗi IP + tài khoản
const loginAttempts = new Map();
function loginKey(req, identity) { return `${req.ip}|${identity}`; }
function isLoginLocked(key) {
    const entry = loginAttempts.get(key);
    if (!entry) return false;
    if (Date.now() - entry.first > 15 * 60 * 1000) { loginAttempts.delete(key); return false; }
    return entry.count >= 10;
}
function recordLoginFailure(key) {
    const entry = loginAttempts.get(key);
    if (!entry || Date.now() - entry.first > 15 * 60 * 1000) loginAttempts.set(key, { count: 1, first: Date.now() });
    else entry.count++;
}

const sheetSyncState = {
    sheetId: getConfiguredSheetId(),
    sheetUrl: `https://docs.google.com/spreadsheets/d/${getConfiguredSheetId()}/edit`,
    lastSyncedAt: null,
    source: 'sqlite',
    lastError: null
};

function ensureCoreTables() {
    db.run(`CREATE TABLE IF NOT EXISTS tinh_thanh (
        id_tinh INTEGER PRIMARY KEY,
        ten_tinh TEXT NOT NULL,
        vung_mien TEXT NULL,
        mo_ta_chung TEXT NULL,
        link_anh_dai_dien TEXT NULL
    )`);
    db.run(`CREATE TABLE IF NOT EXISTS dia_diem_du_lich (
        id_dia_diem INTEGER PRIMARY KEY,
        id_tinh INTEGER NOT NULL,
        ten_dia_diem TEXT NOT NULL,
        vi_do REAL NULL,
        kinh_do REAL NULL,
        thoi_gian_phut TEXT NULL,
        nhom_phong_cach TEXT NULL,
        gia_ve TEXT NULL,
        dia_chi_cu_the TEXT NULL,
        mo_ta_chi_tiet TEXT NULL,
        link_anh TEXT NULL
    )`);
    db.run(`CREATE TABLE IF NOT EXISTS dac_san_am_thuc (
        id_mon_an INTEGER PRIMARY KEY,
        id_tinh INTEGER NOT NULL,
        ten_mon TEXT NOT NULL,
        nhom_phan_loai TEXT NULL,
        vai_tro_bua_an TEXT NULL,
        mua_thoi_diem TEXT NULL,
        gia_tham_khao TEXT NULL,
        nguyen_lieu_mui_vi TEXT NULL,
        link_anh TEXT NULL
    )`);
    db.run(`CREATE TABLE IF NOT EXISTS quan_an (
        id_quan_an INTEGER PRIMARY KEY,
        ten_quan TEXT NOT NULL,
        dia_chi_cu_the TEXT NULL,
        vi_do REAL NULL,
        kinh_do REAL NULL,
        link_anh TEXT NULL
    )`);
    db.run(`CREATE TABLE IF NOT EXISTS mon_an_quan_an (
        id_mon_an INTEGER NOT NULL,
        id_quan_an INTEGER NOT NULL,
        hinh_thuc_trai_nghiem TEXT NULL,
        PRIMARY KEY (id_mon_an, id_quan_an)
    )`);
    db.run(`CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('User', 'Admin')),
        display_name TEXT NULL,
        bio TEXT NULL,
        avatar_url TEXT NULL,
        cover_url TEXT NULL
    )`);
    const userCols = queryAll('PRAGMA table_info(users)').map(c => c.name);
    if (!userCols.includes('display_name')) db.run('ALTER TABLE users ADD COLUMN display_name TEXT NULL');
    if (!userCols.includes('bio')) db.run('ALTER TABLE users ADD COLUMN bio TEXT NULL');
    if (!userCols.includes('avatar_url')) db.run('ALTER TABLE users ADD COLUMN avatar_url TEXT NULL');
    if (!userCols.includes('cover_url')) db.run('ALTER TABLE users ADD COLUMN cover_url TEXT NULL');
    db.run(`CREATE TABLE IF NOT EXISTS favorites (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        item_type TEXT NOT NULL CHECK(item_type IN ('place', 'food', 'restaurant')),
        item_id INTEGER NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(user_id, item_type, item_id)
    )`);
    db.run('CREATE INDEX IF NOT EXISTS idx_favorites_user ON favorites(user_id, id)');

    db.run(`CREATE TABLE IF NOT EXISTS comments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        item_type TEXT NOT NULL CHECK(item_type IN ('place', 'food', 'restaurant', 'itinerary')),
        item_id INTEGER NOT NULL,
        rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
        content TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'hidden')),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`);
    db.run('CREATE INDEX IF NOT EXISTS idx_comments_item ON comments(item_type, item_id, status)');

    db.run(`CREATE TABLE IF NOT EXISTS sample_itineraries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        id_tinh INTEGER NULL,
        duration TEXT NOT NULL,
        budget_label TEXT NOT NULL,
        estimated_cost INTEGER NOT NULL DEFAULT 0,
        interests TEXT NULL,
        description TEXT NULL,
        place_ids TEXT NOT NULL DEFAULT '[]',
        food_ids TEXT NOT NULL DEFAULT '[]',
        is_featured INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS saved_itineraries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        signature TEXT NOT NULL,
        title TEXT NOT NULL,
        duration TEXT NULL,
        budget TEXT NULL,
        interests TEXT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(user_id, signature)
    )`);
    db.run('CREATE INDEX IF NOT EXISTS idx_saved_itineraries_user ON saved_itineraries(user_id, id)');

    db.run(`CREATE TABLE IF NOT EXISTS password_resets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        email TEXT NOT NULL,
        code_hash TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        used INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`);
    db.run('CREATE INDEX IF NOT EXISTS idx_password_resets_email ON password_resets(email, used, id)');
}

async function syncFromGoogleSheet() {
    const data = await fetchGoogleSheetData(sheetSyncState.sheetId);
    runTx(() => {
        db.run('DELETE FROM mon_an_quan_an');
        db.run('DELETE FROM quan_an');
        db.run('DELETE FROM dac_san_am_thuc');
        db.run('DELETE FROM dia_diem_du_lich');
        db.run('DELETE FROM tinh_thanh');

        const insProv = db.prepare('INSERT INTO tinh_thanh (id_tinh, ten_tinh, vung_mien, mo_ta_chung, link_anh_dai_dien) VALUES (?, ?, ?, ?, ?)');
        for (const p of data.tinh_thanh) {
            insProv.run([p.id_tinh, p.ten_tinh, p.vung_mien, p.mo_ta_chung, p.link_anh_dai_dien]);
        }
        insProv.free();

        const insPlace = db.prepare('INSERT INTO dia_diem_du_lich (id_dia_diem, id_tinh, ten_dia_diem, vi_do, kinh_do, thoi_gian_phut, nhom_phong_cach, gia_ve, dia_chi_cu_the, mo_ta_chi_tiet, link_anh) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        for (const d of data.dia_diem_du_lich) {
            insPlace.run([d.id_dia_diem, d.id_tinh, d.ten_dia_diem, d.vi_do, d.kinh_do, d.thoi_gian_phut, d.nhom_phong_cach, d.gia_ve, d.dia_chi_cu_the, d.mo_ta_chi_tiet, d.link_anh]);
        }
        insPlace.free();

        const insFood = db.prepare('INSERT INTO dac_san_am_thuc (id_mon_an, id_tinh, ten_mon, nhom_phan_loai, vai_tro_bua_an, mua_thoi_diem, gia_tham_khao, nguyen_lieu_mui_vi, link_anh) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
        for (const f of data.dac_san_am_thuc) {
            insFood.run([f.id_mon_an, f.id_tinh, f.ten_mon, f.nhom_phan_loai, f.vai_tro_bua_an, f.mua_thoi_diem, f.gia_tham_khao, f.nguyen_lieu_mui_vi, f.link_anh]);
        }
        insFood.free();

        const insRest = db.prepare('INSERT INTO quan_an (id_quan_an, ten_quan, dia_chi_cu_the, vi_do, kinh_do, link_anh) VALUES (?, ?, ?, ?, ?, ?)');
        for (const q of data.quan_an) {
            insRest.run([q.id_quan_an, q.ten_quan, q.dia_chi_cu_the, q.vi_do, q.kinh_do, q.link_anh]);
        }
        insRest.free();

        const insLink = db.prepare('INSERT INTO mon_an_quan_an (id_mon_an, id_quan_an, hinh_thuc_trai_nghiem) VALUES (?, ?, ?)');
        for (const l of data.mon_an_quan_an) {
            insLink.run([l.id_mon_an, l.id_quan_an, l.hinh_thuc_trai_nghiem]);
        }
        insLink.free();

        repairFlavorLabels();
    });

    sheetSyncState.lastSyncedAt = data.syncedAt;
    sheetSyncState.source = 'google_sheet';
    sheetSyncState.lastError = null;
    sheetSyncState.sheetUrl = data.sheetUrl;

    return {
        provinces: data.tinh_thanh.length,
        places: data.dia_diem_du_lich.length,
        foods: data.dac_san_am_thuc.length,
        restaurants: data.quan_an.length,
        links: data.mon_an_quan_an.length,
        syncedAt: data.syncedAt,
        sheetUrl: data.sheetUrl
    };
}

async function initDatabase() {
    const SQL = await initSqlJs();

    if (fs.existsSync(databaseFilePath)) {
        db = new SQL.Database(new Uint8Array(fs.readFileSync(databaseFilePath)));
        console.log('Đã nạp CSDL đã lưu từ am_thuc_vietnam.sqlite');
    } else {
        db = new SQL.Database();
        const sqlFilePath = path.join(__dirname, 'am_thuc_vietnam.sql');
        if (fs.existsSync(sqlFilePath)) {
            const rawSql = fs.readFileSync(sqlFilePath, 'utf8');
            db.run(convertMySqlToSqlite(rawSql));
            console.log('Đã nạp dữ liệu nền từ am_thuc_vietnam.sql');
        }
    }

    ensureCoreTables();

    if (process.env.DISABLE_GOOGLE_SHEET_SYNC !== '1') {
        try {
            const summary = await syncFromGoogleSheet();
            console.log(
                `Đã đồng bộ dữ liệu từ Google Sheet: ${summary.provinces} tỉnh thành, ${summary.places} địa điểm, ${summary.foods} đặc sản, ${summary.restaurants} quán ăn, ${summary.links} liên kết.`
            );
        } catch (error) {
            sheetSyncState.lastError = error.message;
            console.warn('⚠ Không thể đồng bộ Google Sheet khi khởi động (đang dùng dữ liệu lưu trong SQLite):', error.message);
        }
    }

    repairFlavorLabels();
    ensureAdminAccount();
    seedSampleItinerariesAndComments();
    saveDatabase();
}

function seedSampleItinerariesAndComments() {
    if (!getOne('SELECT id FROM sample_itineraries LIMIT 1')) {
        const pickIds = (sql, params, limit) => queryAll(sql, params).slice(0, limit).map(r => Object.values(r)[0]);
        const seeds = [
            {
                title: 'Hành trình Điện Biên lịch sử & ẩm thực Tây Bắc',
                id_tinh: 1,
                duration: '2 ngày 1 đêm',
                budget_label: 'Dưới 2.000.000đ',
                estimated_cost: 1650000,
                interests: 'Di sản lịch sử & văn hóa, Ẩm thực & đặc sản',
                description: 'Khám phá quần thể di tích Chiến thắng Điện Biên Phủ kết hợp thưởng thức thịt trâu gác bếp, gà đen Tủa Chùa và xôi nếp nương Mường Thanh.',
                place_ids: pickIds('SELECT id_dia_diem FROM dia_diem_du_lich WHERE id_tinh = ? ORDER BY id_dia_diem', [1], 4),
                food_ids: pickIds('SELECT id_mon_an FROM dac_san_am_thuc WHERE id_tinh = ? ORDER BY id_mon_an', [1], 4),
                is_featured: 1
            },
            {
                title: 'Săn mây Lai Châu – Đèo Ô Quy Hồ & Cầu kính Rồng Mây',
                id_tinh: 2,
                duration: '3 ngày 2 đêm',
                budget_label: '2.000.000 – 5.000.000đ',
                estimated_cost: 3400000,
                interests: 'Thiên nhiên & núi rừng, Cảnh đẹp & nghỉ dưỡng',
                description: 'Cung đường săn mây hùng vĩ qua Tứ đại đỉnh đèo Ô Quy Hồ, trải nghiệm cầu kính trên mây và nghỉ homestay tại bản cộng đồng Sì Thâu Chải.',
                place_ids: pickIds('SELECT id_dia_diem FROM dia_diem_du_lich WHERE id_tinh = ? ORDER BY id_dia_diem', [2], 4),
                food_ids: pickIds('SELECT id_mon_an FROM dac_san_am_thuc WHERE id_tinh = ? ORDER BY id_mon_an', [2], 4),
                is_featured: 1
            },
            {
                title: 'Tràng An – Tam Cốc – Cố đô Hoa Lư trong ngày',
                id_tinh: 25,
                duration: '1 ngày',
                budget_label: 'Dưới 2.000.000đ',
                estimated_cost: 950000,
                interests: 'Di sản lịch sử & văn hóa, Cảnh đẹp & nghỉ dưỡng',
                description: 'Lịch trình gọn nhẹ cuối tuần khám phá di sản thế giới Tràng An, Hang Múa và thưởng thức dê núi, cơm cháy Ninh Bình.',
                place_ids: pickIds('SELECT id_dia_diem FROM dia_diem_du_lich WHERE id_tinh = ? ORDER BY id_dia_diem', [25], 4),
                food_ids: pickIds('SELECT id_mon_an FROM dac_san_am_thuc WHERE id_tinh = ? ORDER BY id_mon_an', [25], 4),
                is_featured: 1
            },
            {
                title: 'Foodtour & Di sản Phố Hiến – Hưng Yên',
                id_tinh: 21,
                duration: '1 ngày',
                budget_label: 'Dưới 2.000.000đ',
                estimated_cost: 700000,
                interests: 'Ẩm thực & đặc sản, Phố cổ & đời sống địa phương',
                description: 'Thăm thương cảng cổ Phố Hiến, Chùa Chuông, Văn Miếu Xích Đằng và thưởng thức đặc sản gà Đông Tảo, bún thang lươn, nhãn lồng.',
                place_ids: pickIds('SELECT id_dia_diem FROM dia_diem_du_lich WHERE id_tinh = ? ORDER BY id_dia_diem', [21], 4),
                food_ids: pickIds('SELECT id_mon_an FROM dac_san_am_thuc WHERE id_tinh = ? ORDER BY id_mon_an', [21], 4),
                is_featured: 1
            }
        ];

        const stmt = db.prepare(`INSERT INTO sample_itineraries
            (title, id_tinh, duration, budget_label, estimated_cost, interests, description, place_ids, food_ids, is_featured)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        for (const s of seeds) {
            if (!s.place_ids.length && !s.food_ids.length) continue;
            stmt.run([
                s.title, s.id_tinh, s.duration, s.budget_label, s.estimated_cost,
                s.interests, s.description, JSON.stringify(s.place_ids), JSON.stringify(s.food_ids), s.is_featured
            ]);
        }
        stmt.free();
    }

    if (!getOne('SELECT id FROM comments LIMIT 1')) {
        const adminUser = getOne("SELECT id FROM users ORDER BY id ASC LIMIT 1");
        const firstPlace = getOne('SELECT id_dia_diem FROM dia_diem_du_lich ORDER BY id_dia_diem ASC LIMIT 1');
        const firstFood = getOne('SELECT id_mon_an FROM dac_san_am_thuc ORDER BY id_mon_an ASC LIMIT 1');
        if (adminUser && firstPlace && firstFood) {
            db.run(
                'INSERT INTO comments (user_id, item_type, item_id, rating, content, status) VALUES (?, ?, ?, ?, ?, ?)',
                [adminUser.id, 'place', firstPlace.id_dia_diem, 5, 'Địa điểm rất đáng ghé thăm, không gian rộng rãi và nhiều tư liệu lịch sử quý giá!', 'approved']
            );
            db.run(
                'INSERT INTO comments (user_id, item_type, item_id, rating, content, status) VALUES (?, ?, ?, ?, ?, ?)',
                [adminUser.id, 'food', firstFood.id_mon_an, 5, 'Hương vị đậm đà đúng chuẩn đặc sản vùng cao, rất thích hợp mua về làm quà.', 'approved']
            );
        }
    }
}

// Nếu chưa có Admin nào thì tạo (hoặc nâng quyền) tài khoản Admin ban đầu.
// Đổi bằng biến môi trường: ADMIN_USERNAME, ADMIN_EMAIL, ADMIN_PASSWORD
function ensureAdminAccount() {
    if (getOne("SELECT id FROM users WHERE role = 'Admin' LIMIT 1")) return;
    const username = process.env.ADMIN_USERNAME || 'admin';
    const email = (process.env.ADMIN_EMAIL || 'admin@amthuc.local').toLowerCase();
    const usingDefaultPassword = !process.env.ADMIN_PASSWORD;
    const password = process.env.ADMIN_PASSWORD || 'Admin@12345';

    const existing = getOne('SELECT id FROM users WHERE lower(username) = lower(?) OR email = ?', [username, email]);
    if (existing) {
        db.run("UPDATE users SET role = 'Admin' WHERE id = ?", [existing.id]);
        console.log(`Đã nâng quyền Admin cho tài khoản có sẵn: ${username}`);
    } else {
        db.run('INSERT INTO users (username, email, password_hash, role) VALUES (?, ?, ?, ?)',
            [username, email, bcrypt.hashSync(password, 12), 'Admin']);
        console.log(`Đã tạo tài khoản Admin: ${username} / ${email}`);
        if (usingDefaultPassword) {
            console.warn('⚠ Đang dùng mật khẩu Admin mặc định "Admin@12345" – hãy đổi bằng biến môi trường ADMIN_PASSWORD trước khi triển khai thật.');
        }
    }
}

function repairFlavorLabels() {
    const foods = queryAll('SELECT id_mon_an, nguyen_lieu_mui_vi FROM dac_san_am_thuc');
    foods.forEach((food) => {
        if (!food.nguyen_lieu_mui_vi) return;
        const repaired = food.nguyen_lieu_mui_vi
            .replace(/m{2,}ùi vị/gi, 'Mùi vị')
            .replace(/h{2,}ương vị/gi, 'Hương vị')
            .replace(/(?:^|(?<=\\s))ùi vị/gi, 'Mùi vị')
            .replace(/(?:^|(?<=\\s))ương vị/gi, 'Hương vị');
        if (repaired !== food.nguyen_lieu_mui_vi) {
            db.run('UPDATE dac_san_am_thuc SET nguyen_lieu_mui_vi = ? WHERE id_mon_an = ?', [repaired, food.id_mon_an]);
        }
    });
}

function parseJsonArray(raw) {
    try {
        const parsed = JSON.parse(raw || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
        return [];
    }
}

function serializeSampleItinerary(row) {
    if (!row) return null;
    return {
        ...row,
        place_ids: parseJsonArray(row.place_ids),
        food_ids: parseJsonArray(row.food_ids),
        is_featured: Number(row.is_featured) === 1
    };
}

// API lấy toàn bộ dữ liệu 5 bảng + lịch trình mẫu + thống kê đánh giá đổ ra giao diện
app.get('/api/data', (req, res) => {
    try {
        const ratingRows = queryAll(`
            SELECT item_type, item_id, ROUND(AVG(rating), 1) AS avg_rating, COUNT(*) AS total
            FROM comments
            WHERE status = 'approved'
            GROUP BY item_type, item_id
        `);
        const rating_summary = {};
        ratingRows.forEach(r => {
            rating_summary[`${r.item_type}:${r.item_id}`] = { avg: r.avg_rating, count: r.total };
        });

        res.json({
            tinh_thanh: queryAll('SELECT * FROM tinh_thanh'),
            dia_diem_du_lich: queryAll('SELECT * FROM dia_diem_du_lich'),
            dac_san_am_thuc: queryAll('SELECT * FROM dac_san_am_thuc'),
            quan_an: queryAll('SELECT * FROM quan_an'),
            mon_an_quan_an: queryAll('SELECT * FROM mon_an_quan_an'),
            sample_itineraries: queryAll('SELECT * FROM sample_itineraries ORDER BY is_featured DESC, id DESC').map(serializeSampleItinerary),
            rating_summary
        });
    } catch (error) {
        console.error('Lỗi truy vấn:', error);
        res.status(500).json({ error: 'Lỗi truy vấn dữ liệu', details: error.message });
    }
});

app.get('/api/sheet-status', (req, res) => {
    res.json(sheetSyncState);
});

// ======================= BÌNH LUẬN & ĐÁNH GIÁ =======================
const COMMENT_TARGETS = {
    place: { table: 'dia_diem_du_lich', pk: 'id_dia_diem' },
    food: { table: 'dac_san_am_thuc', pk: 'id_mon_an' },
    restaurant: { table: 'quan_an', pk: 'id_quan_an' },
    itinerary: { table: 'sample_itineraries', pk: 'id' }
};

function validateCommentTarget(type, id) {
    const cfg = Object.prototype.hasOwnProperty.call(COMMENT_TARGETS, type) ? COMMENT_TARGETS[type] : null;
    const itemId = Number.parseInt(id, 10);
    if (!cfg || !Number.isInteger(itemId)) throw httpError(400, 'Đối tượng bình luận không hợp lệ.');
    if (!getOne(`SELECT 1 FROM ${cfg.table} WHERE ${cfg.pk} = ?`, [itemId])) {
        throw httpError(404, 'Không tìm thấy nội dung để bình luận.');
    }
    return { type, itemId };
}

app.get('/api/comments', optionalAuthenticate, (req, res) => {
    const type = String(req.query.item_type || '');
    const itemId = Number.parseInt(req.query.item_id, 10);
    if (!Object.prototype.hasOwnProperty.call(COMMENT_TARGETS, type) || !Number.isInteger(itemId)) {
        throw httpError(400, 'Tham số bình luận không hợp lệ.');
    }
    const uid = req.user ? req.user.id : -1;
    const comments = queryAll(`
        SELECT c.id, c.user_id, u.username, u.display_name, u.avatar_url, c.item_type, c.item_id, c.rating, c.content, c.status, c.created_at
        FROM comments c
        JOIN users u ON u.id = c.user_id
        WHERE c.item_type = ? AND c.item_id = ?
          AND (c.status = 'approved' OR (c.status = 'pending' AND c.user_id = ?))
        ORDER BY c.id DESC
    `, [type, itemId, uid]);
    res.json({ comments });
});

app.post('/api/comments', authenticate, (req, res) => {
    const { type, itemId } = validateCommentTarget(req.body.item_type, req.body.item_id);
    const rating = Number.parseInt(req.body.rating, 10);
    const content = String(req.body.content || '').trim();
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
        throw httpError(400, 'Đánh giá sao phải từ 1 đến 5.');
    }
    if (content.length < 3 || content.length > 1000) {
        throw httpError(400, 'Nội dung bình luận phải từ 3 đến 1000 ký tự.');
    }
    // Admin đăng bình luận thì duyệt luôn; Thành viên đăng sẽ ở trạng thái chờ kiểm duyệt
    const initialStatus = req.user.role === 'Admin' ? 'approved' : 'pending';
    const created = runTx(() => {
        db.run(
            'INSERT INTO comments (user_id, item_type, item_id, rating, content, status) VALUES (?, ?, ?, ?, ?, ?)',
            [req.user.id, type, itemId, rating, content, initialStatus]
        );
        return getOne(`
            SELECT c.id, c.user_id, u.username, u.display_name, u.avatar_url, c.item_type, c.item_id, c.rating, c.content, c.status, c.created_at
            FROM comments c JOIN users u ON u.id = c.user_id
            ORDER BY c.id DESC LIMIT 1
        `);
    });
    res.status(201).json({
        message: initialStatus === 'approved'
            ? 'Đã đăng đánh giá thành công.'
            : 'Đã gửi bình luận! Bình luận đang chờ quản trị viên duyệt.',
        comment: created
    });
});

// ======================= LỊCH TRÌNH YÊU THÍCH (THEO TÀI KHOẢN) =======================
app.get('/api/saved-itineraries', authenticate, (req, res) => {
    const rows = queryAll(
        'SELECT id, signature, title, duration, budget, interests, payload_json, created_at FROM saved_itineraries WHERE user_id = ? ORDER BY id DESC',
        [req.user.id]
    );
    const itineraries = rows.map(r => {
        let payload = {};
        try { payload = JSON.parse(r.payload_json || '{}'); } catch (e) {}
        return {
            ...payload,
            id: String(r.id),
            dbId: r.id,
            signature: r.signature,
            title: r.title,
            duration: r.duration,
            budget: r.budget,
            interests: r.interests,
            savedAt: r.created_at
        };
    });
    res.json({ itineraries });
});

app.post('/api/saved-itineraries', authenticate, (req, res) => {
    const body = req.body || {};
    const title = String(body.title || '').trim();
    const signature = String(body.signature || title).trim().slice(0, 500);
    if (!title) throw httpError(400, 'Thiếu tiêu đề lịch trình.');
    const existing = getOne('SELECT id FROM saved_itineraries WHERE user_id = ? AND signature = ?', [req.user.id, signature]);
    if (existing) {
        return res.json({ duplicate: true, message: 'Lịch trình này đã được lưu trước đó.', id: String(existing.id) });
    }
    const payload = {
        provinceNames: body.provinceNames || '',
        places: Array.isArray(body.places) ? body.places : [],
        foods: Array.isArray(body.foods) ? body.foods : [],
        restaurants: Array.isArray(body.restaurants) ? body.restaurants : [],
        description: body.description || ''
    };
    const row = runTx(() => {
        db.run(
            `INSERT INTO saved_itineraries (user_id, signature, title, duration, budget, interests, payload_json)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
                req.user.id,
                signature,
                title.slice(0, 255),
                String(body.duration || '').slice(0, 100),
                String(body.budget || '').slice(0, 100),
                String(body.interests || '').slice(0, 255),
                JSON.stringify(payload)
            ]
        );
        return getOne('SELECT * FROM saved_itineraries WHERE user_id = ? AND signature = ?', [req.user.id, signature]);
    });
    res.status(201).json({
        duplicate: false,
        message: 'Đã lưu lịch trình vào tài khoản.',
        itinerary: {
            ...payload,
            id: String(row.id),
            dbId: row.id,
            signature: row.signature,
            title: row.title,
            duration: row.duration,
            budget: row.budget,
            interests: row.interests,
            savedAt: row.created_at
        }
    });
});

app.delete('/api/saved-itineraries/:id', authenticate, (req, res) => {
    const id = parseId(req.params.id);
    db.run('DELETE FROM saved_itineraries WHERE id = ? AND user_id = ?', [id, req.user.id]);
    saveDatabase();
    res.json({ message: 'Đã xóa lịch trình đã lưu.' });
});

app.post('/api/auth/register', async (req, res) => {
    try {
        const username = String(req.body.username || '').trim();
        const email = String(req.body.email || '').trim().toLowerCase();
        const password = String(req.body.password || '');
        const confirmPassword = String(req.body.confirmPassword || '');

        if (!username || !email || !password || !confirmPassword) {
            return res.status(400).json({ error: 'Vui lòng nhập đầy đủ các trường bắt buộc.' });
        }
        if (!/^\S{3,30}$/.test(username)) {
            return res.status(400).json({ error: 'Tên đăng nhập phải từ 3–30 ký tự và không chứa khoảng trắng.' });
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return res.status(400).json({ error: 'Email không đúng định dạng.' });
        }
        if (password.length < 8) {
            return res.status(400).json({ error: 'Mật khẩu phải có ít nhất 8 ký tự.' });
        }
        if (password !== confirmPassword) {
            return res.status(400).json({ error: 'Mật khẩu xác nhận không khớp.' });
        }

        const stmtUser = db.prepare('SELECT id FROM users WHERE username = ? OR email = ?');
        stmtUser.bind([username, email]);
        if (stmtUser.step()) {
            stmtUser.free();
            return res.status(409).json({ error: 'Tên đăng nhập hoặc email đã tồn tại.' });
        }
        stmtUser.free();

        const passwordHash = await bcrypt.hash(password, 12);
        db.run('INSERT INTO users (username, email, password_hash, role) VALUES (?, ?, ?, ?)', [username, email, passwordHash, 'User']);
        saveDatabase();

        const stmtResult = db.prepare(`SELECT ${USER_PUBLIC_COLS} FROM users WHERE email = ?`);
        stmtResult.bind([email]);
        stmtResult.step();
        const user = stmtResult.getAsObject();
        stmtResult.free();
        return res.status(201).json({ message: 'Đăng ký tài khoản thành công.', user, token: signToken(user.id) });
    } catch (error) {
        console.error('Lỗi đăng ký:', error);
        return res.status(500).json({ error: 'Không thể đăng ký tài khoản.' });
    }
});

app.post('/api/auth/login', async (req, res) => {
    try {
        const identity = String(req.body.identity || req.body.username || '').trim().toLowerCase();
        const password = String(req.body.password || '');
        if (!identity || !password) {
            return res.status(400).json({ error: 'Vui lòng nhập tên đăng nhập/email và mật khẩu.' });
        }

        const attemptKey = loginKey(req, identity);
        if (isLoginLocked(attemptKey)) {
            return res.status(429).json({ error: 'Bạn đã nhập sai quá nhiều lần. Vui lòng thử lại sau 15 phút.' });
        }

        const stmt = db.prepare(`SELECT ${USER_PUBLIC_COLS}, password_hash FROM users WHERE lower(username) = lower(?) OR lower(email) = lower(?)`);
        stmt.bind([identity, identity]);
        if (!stmt.step()) {
            stmt.free();
            recordLoginFailure(attemptKey);
            return res.status(401).json({ error: 'Tên đăng nhập/email hoặc mật khẩu không đúng.' });
        }
        const user = stmt.getAsObject();
        stmt.free();

        const validPassword = await bcrypt.compare(password, user.password_hash);
        if (!validPassword) {
            recordLoginFailure(attemptKey);
            return res.status(401).json({ error: 'Tên đăng nhập/email hoặc mật khẩu không đúng.' });
        }

        loginAttempts.delete(attemptKey);
        delete user.password_hash;
        return res.json({ message: 'Đăng nhập thành công.', user, token: signToken(user.id) });
    } catch (error) {
        console.error('Lỗi đăng nhập:', error);
        return res.status(500).json({ error: 'Không thể đăng nhập.' });
    }
});

app.get('/api/auth/me', authenticate, (req, res) => {
    res.json({ user: req.user });
});

// ======================= QUÊN MẬT KHẨU & ĐẶT LẠI QUA MÃ EMAIL (OTP) =======================
const RESET_TTL_MS = 10 * 60 * 1000; // 10 phút
const RESET_MAX_ATTEMPTS = 5;
const RESET_COOLDOWN_MS = 45 * 1000; // 45 giây giữa các lần gửi lại
const resetRequestTracker = new Map();

function hashResetCode(email, code) {
    return crypto
        .createHmac('sha256', AUTH_SECRET)
        .update(`${String(email).toLowerCase()}|${String(code).trim()}`)
        .digest('hex');
}

function isEmailServiceConfigured() {
    return Boolean(
        process.env.EMAIL_WEBHOOK_URL ||
        process.env.BREVO_API_KEY ||
        process.env.RESEND_API_KEY ||
        (process.env.SMTP_USER && process.env.SMTP_PASS)
    );
}

let cachedTransporter = null;
function getMailTransporter() {
    if (!process.env.SMTP_USER || !process.env.SMTP_PASS) return null;
    if (cachedTransporter) return cachedTransporter;
    const host = process.env.SMTP_HOST || 'smtp.gmail.com';
    const port = Number(process.env.SMTP_PORT || 465);
    const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465;
    cachedTransporter = nodemailer.createTransport({
        host,
        port,
        secure,
        connectionTimeout: 8000,
        greetingTimeout: 8000,
        socketTimeout: 10000,
        auth: {
            user: String(process.env.SMTP_USER).trim(),
            pass: String(process.env.SMTP_PASS).replace(/\s+/g, '')
        }
    });
    return cachedTransporter;
}

function buildResetEmailContent(displayName, code) {
    const safeName = String(displayName || 'bạn').replace(/[<>&"]/g, '');
    const subject = `[Vị Việt & Ẩm Thực] Mã xác nhận đặt lại mật khẩu: ${code}`;
    const text = `Xin chào ${safeName},\n\nMã xác nhận đặt lại mật khẩu của bạn là: ${code}\nMã có hiệu lực trong 10 phút.\n\nNếu bạn không yêu cầu đổi mật khẩu, vui lòng bỏ qua email này.\n— Vị Việt & Ẩm Thực`;
    const html = `
        <div style="font-family:'Be Vietnam Pro',Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;background:#f4f8fc;border-radius:16px">
            <div style="background:#ffffff;border:1px solid #dbeafe;border-radius:14px;padding:28px">
                <div style="font-size:20px;font-weight:800;color:#072742;margin-bottom:6px">Vị Việt <span style="color:#0066CC">&amp; Ẩm Thực</span></div>
                <p style="color:#334155;font-size:14px;line-height:1.6;margin:12px 0">Xin chào <strong>${safeName}</strong>,</p>
                <p style="color:#334155;font-size:14px;line-height:1.6;margin:0 0 18px">Bạn vừa yêu cầu lấy lại mật khẩu. Hãy nhập mã xác nhận 6 chữ số dưới đây trên trang web:</p>
                <div style="text-align:center;margin:20px 0">
                    <span style="display:inline-block;padding:14px 28px;border-radius:12px;background:#eff6ff;border:1px solid #93c5fd;color:#0052a3;font-size:30px;font-weight:800;letter-spacing:8px">${code}</span>
                </div>
                <p style="color:#64748b;font-size:12.5px;line-height:1.6;margin:16px 0 0">Mã có hiệu lực trong <strong>10 phút</strong> và chỉ dùng 1 lần. Nếu bạn không thực hiện yêu cầu này, hãy bỏ qua email này.</p>
            </div>
        </div>`;
    return { subject, text, html };
}

async function sendPasswordResetEmail(toEmail, displayName, code) {
    const { subject, text, html } = buildResetEmailContent(displayName, code);

    // 1. Ưu tiên Google Apps Script Webhook (gửi bằng Gmail qua cổng HTTPS 443 — không bao giờ bị Render Free chặn!)
    if (process.env.EMAIL_WEBHOOK_URL) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12000);
        try {
            const res = await fetch(process.env.EMAIL_WEBHOOK_URL.trim(), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    secret: process.env.EMAIL_WEBHOOK_SECRET || '',
                    to: toEmail,
                    subject,
                    text,
                    html
                }),
                signal: controller.signal
            });
            const raw = await res.text();
            let parsed = null;
            try { parsed = JSON.parse(raw); } catch (e) {}
            if (!res.ok || (parsed && parsed.ok === false)) {
                throw new Error(parsed?.error || `Webhook phản hồi lỗi ${res.status}`);
            }
            return { sent: true, provider: 'webhook' };
        } finally {
            clearTimeout(timer);
        }
    }

    // 2. Brevo HTTP API (miễn phí 300 mail/ngày qua HTTPS 443)
    if (process.env.BREVO_API_KEY) {
        const senderEmail = process.env.SMTP_USER || process.env.MAIL_FROM || '';
        const res = await fetch('https://api.brevo.com/v3/smtp/email', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'api-key': process.env.BREVO_API_KEY.trim()
            },
            body: JSON.stringify({
                sender: { name: 'Vị Việt & Ẩm Thực', email: senderEmail },
                to: [{ email: toEmail }],
                subject,
                htmlContent: html,
                textContent: text
            })
        });
        if (!res.ok) throw new Error(`Brevo API lỗi ${res.status}: ${await res.text()}`);
        return { sent: true, provider: 'brevo' };
    }

    // 3. Resend HTTP API (qua HTTPS 443)
    if (process.env.RESEND_API_KEY) {
        const from = process.env.SMTP_FROM || 'Vị Việt & Ẩm Thực <onboarding@resend.dev>';
        const res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${process.env.RESEND_API_KEY.trim()}`
            },
            body: JSON.stringify({ from, to: [toEmail], subject, html, text })
        });
        if (!res.ok) throw new Error(`Resend API lỗi ${res.status}: ${await res.text()}`);
        return { sent: true, provider: 'resend' };
    }

    // 4. SMTP trực tiếp (chạy mượt ở localhost; lưu ý Render Free chặn cổng SMTP 25/465/587)
    const transporter = getMailTransporter();
    if (!transporter) return { sent: false };
    const from = process.env.SMTP_FROM || `"Vị Việt & Ẩm Thực" <${process.env.SMTP_USER}>`;
    await transporter.sendMail({ from, to: toEmail, subject, text, html });
    return { sent: true, provider: 'smtp' };
}

app.post('/api/auth/forgot-password', async (req, res) => {
    try {
        const email = String(req.body.email || '').trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return res.status(400).json({ error: 'Vui lòng nhập địa chỉ email hợp lệ.' });
        }

        const now = Date.now();
        const key = `${req.ip}|${email}`;
        const prev = resetRequestTracker.get(key);
        if (prev) {
            if (now - prev.lastAt < RESET_COOLDOWN_MS) {
                const waitSec = Math.ceil((RESET_COOLDOWN_MS - (now - prev.lastAt)) / 1000);
                return res.status(429).json({ error: `Vui lòng đợi ${waitSec} giây trước khi yêu cầu gửi lại mã.` });
            }
            if (now - prev.firstAt < 15 * 60 * 1000 && prev.count >= 5) {
                return res.status(429).json({ error: 'Bạn đã gửi yêu cầu quá nhiều lần. Vui lòng thử lại sau 15 phút.' });
            }
            if (now - prev.firstAt >= 15 * 60 * 1000) {
                resetRequestTracker.set(key, { firstAt: now, lastAt: now, count: 1 });
            } else {
                prev.lastAt = now;
                prev.count += 1;
            }
        } else {
            resetRequestTracker.set(key, { firstAt: now, lastAt: now, count: 1 });
        }

        const user = getOne('SELECT id, username, email, display_name FROM users WHERE lower(email) = lower(?)', [email]);
        if (!user) {
            if (isEmailServiceConfigured()) {
                return res.json({
                    message: 'Nếu email này đã được đăng ký, mã xác nhận 6 số đã được gửi tới hộp thư của bạn.',
                    emailSent: true,
                    expiresInMinutes: 10
                });
            }
            return res.status(404).json({ error: 'Không tìm thấy tài khoản nào đăng ký với email này.' });
        }

        const code = String(crypto.randomInt(100000, 1000000));
        const codeHash = hashResetCode(email, code);
        const expiresAt = now + RESET_TTL_MS;

        runTx(() => {
            db.run('UPDATE password_resets SET used = 1 WHERE user_id = ? AND used = 0', [user.id]);
            db.run(
                'INSERT INTO password_resets (user_id, email, code_hash, expires_at) VALUES (?, ?, ?, ?)',
                [user.id, email, codeHash, expiresAt]
            );
        });

        if (isEmailServiceConfigured()) {
            try {
                await sendPasswordResetEmail(email, user.display_name || user.username, code);
                return res.json({
                    message: 'Đã gửi mã xác nhận 6 số tới email của bạn. Vui lòng kiểm tra Hộp thư đến (hoặc mục Spam).',
                    emailSent: true,
                    expiresInMinutes: 10
                });
            } catch (mailErr) {
                console.error('Lỗi gửi email OTP:', mailErr);
                resetRequestTracker.delete(key);
                return res.status(502).json({
                    error: 'Gói Render Free chặn cổng SMTP (465/587). Hãy dùng EMAIL_WEBHOOK_URL (Google Apps Script) để gửi Gmail qua HTTPS.'
                });
            }
        }

        console.log(`[OTP Quên mật khẩu - Chế độ Demo] Email: ${email} | Mã: ${code} (hiệu lực 10 phút)`);
        return res.json({
            message: 'Máy chủ chưa cấu hình SMTP gửi mail thật nên đang hiển thị mã xác nhận ở chế độ dùng thử.',
            emailSent: false,
            demoMode: true,
            demoCode: code,
            expiresInMinutes: 10
        });
    } catch (error) {
        console.error('Lỗi forgot-password:', error);
        return res.status(500).json({ error: 'Không thể tạo mã xác nhận lúc này.' });
    }
});

app.post('/api/auth/reset-password', async (req, res) => {
    try {
        const email = String(req.body.email || '').trim().toLowerCase();
        const code = String(req.body.code || '').trim();
        const newPassword = String(req.body.newPassword || '');
        const confirmPassword = String(req.body.confirmPassword || '');

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return res.status(400).json({ error: 'Email không hợp lệ.' });
        }
        if (!/^\d{6}$/.test(code)) {
            return res.status(400).json({ error: 'Mã xác nhận phải gồm đúng 6 chữ số.' });
        }
        if (newPassword.length < 8) {
            return res.status(400).json({ error: 'Mật khẩu mới phải có ít nhất 8 ký tự.' });
        }
        if (newPassword !== confirmPassword) {
            return res.status(400).json({ error: 'Mật khẩu xác nhận không khớp.' });
        }

        const record = getOne(
            'SELECT * FROM password_resets WHERE lower(email) = lower(?) AND used = 0 ORDER BY id DESC LIMIT 1',
            [email]
        );
        if (!record) {
            return res.status(400).json({ error: 'Mã xác nhận không tồn tại hoặc đã được sử dụng. Vui lòng yêu cầu mã mới.' });
        }
        if (Date.now() > Number(record.expires_at)) {
            db.run('UPDATE password_resets SET used = 1 WHERE id = ?', [record.id]);
            saveDatabase();
            return res.status(400).json({ error: 'Mã xác nhận đã hết hạn (quá 10 phút). Vui lòng gửi lại mã mới.' });
        }
        if (Number(record.attempts) >= RESET_MAX_ATTEMPTS) {
            db.run('UPDATE password_resets SET used = 1 WHERE id = ?', [record.id]);
            saveDatabase();
            return res.status(400).json({ error: 'Bạn đã nhập sai mã quá số lần cho phép. Vui lòng yêu cầu mã mới.' });
        }

        const expectedBuf = Buffer.from(record.code_hash, 'hex');
        const actualBuf = Buffer.from(hashResetCode(email, code), 'hex');
        const isMatch = expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);
        if (!isMatch) {
            const nextAttempts = Number(record.attempts) + 1;
            const remain = Math.max(0, RESET_MAX_ATTEMPTS - nextAttempts);
            db.run('UPDATE password_resets SET attempts = ?, used = ? WHERE id = ?', [nextAttempts, remain === 0 ? 1 : 0, record.id]);
            saveDatabase();
            return res.status(400).json({
                error: remain > 0
                    ? `Mã xác nhận không đúng (còn ${remain} lần thử).`
                    : 'Bạn đã nhập sai quá 5 lần. Mã đã bị hủy, vui lòng yêu cầu mã mới.'
            });
        }

        const user = getOne('SELECT id, username, email FROM users WHERE id = ?', [record.user_id]);
        if (!user) {
            return res.status(404).json({ error: 'Tài khoản không còn tồn tại.' });
        }

        const passwordHash = await bcrypt.hash(newPassword, 12);
        runTx(() => {
            db.run('UPDATE users SET password_hash = ? WHERE id = ?', [passwordHash, user.id]);
            db.run('UPDATE password_resets SET used = 1 WHERE user_id = ? AND used = 0', [user.id]);
        });

        // Xóa khóa đăng nhập sai (nếu có)
        loginAttempts.delete(loginKey(req, user.email.toLowerCase()));
        loginAttempts.delete(loginKey(req, user.username.toLowerCase()));

        return res.json({ message: 'Đặt lại mật khẩu thành công! Bạn có thể đăng nhập bằng mật khẩu mới.' });
    } catch (error) {
        console.error('Lỗi reset-password:', error);
        return res.status(500).json({ error: 'Không thể đặt lại mật khẩu lúc này.' });
    }
});

// Cập nhật hồ sơ cá nhân: ảnh đại diện, tên hiển thị và ghi chú đầu trang cá nhân
app.put('/api/auth/profile', authenticate, (req, res) => {
    const body = req.body || {};
    const updates = [];
    const params = [];

    if ('display_name' in body) {
        const displayName = String(body.display_name ?? '').trim();
        if (displayName.length > 60) throw httpError(400, 'Tên hiển thị tối đa 60 ký tự.');
        updates.push('display_name = ?');
        params.push(displayName || null);
    }

    if ('bio' in body) {
        const bio = String(body.bio ?? '').trim();
        if (bio.length > 300) throw httpError(400, 'Ghi chú cá nhân tối đa 300 ký tự.');
        updates.push('bio = ?');
        params.push(bio || null);
    }

    if ('avatar_url' in body) {
        const avatar = body.avatar_url === null || body.avatar_url === '' ? null : String(body.avatar_url).trim();
        if (avatar !== null) {
            if (!/^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(avatar)) {
                throw httpError(400, 'Định dạng ảnh đại diện không hợp lệ (chỉ hỗ trợ JPG, PNG, WEBP, GIF).');
            }
            if (avatar.length > 420000) {
                throw httpError(400, 'Ảnh đại diện sau khi nén vẫn quá lớn. Vui lòng chọn ảnh khác nhỏ hơn.');
            }
        }
        updates.push('avatar_url = ?');
        params.push(avatar);
    }

    if ('cover_url' in body) {
        const cover = body.cover_url === null || body.cover_url === '' ? null : String(body.cover_url).trim();
        if (cover !== null) {
            if (!/^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(cover)) {
                throw httpError(400, 'Định dạng ảnh bìa không hợp lệ (chỉ hỗ trợ JPG, PNG, WEBP, GIF).');
            }
            if (cover.length > 900000) {
                throw httpError(400, 'Ảnh bìa sau khi nén vẫn quá lớn. Vui lòng chọn ảnh khác nhỏ hơn.');
            }
        }
        updates.push('cover_url = ?');
        params.push(cover);
    }

    if (!updates.length) {
        throw httpError(400, 'Không có thông tin hồ sơ nào cần cập nhật.');
    }

    params.push(req.user.id);
    db.run(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`, params);
    saveDatabase();
    const updatedUser = getOne(`SELECT ${USER_PUBLIC_COLS} FROM users WHERE id = ?`, [req.user.id]);
    res.json({ message: 'Đã cập nhật hồ sơ cá nhân.', user: updatedUser });
});

app.get('/api/auth/profile-stats', authenticate, (req, res) => {
    const favoritesCount = getOne('SELECT COUNT(*) AS c FROM favorites WHERE user_id = ?', [req.user.id]).c;
    const itinerariesCount = getOne('SELECT COUNT(*) AS c FROM saved_itineraries WHERE user_id = ?', [req.user.id]).c;
    const commentsCount = getOne('SELECT COUNT(*) AS c FROM comments WHERE user_id = ?', [req.user.id]).c;
    const recentComments = queryAll(`
        SELECT c.id, c.item_type, c.item_id, c.rating, c.content, c.status, c.created_at,
               COALESCE(p.ten_dia_diem, d.ten_mon, q.ten_quan, s.title) AS item_name
        FROM comments c
        LEFT JOIN dia_diem_du_lich p ON c.item_type = 'place' AND p.id_dia_diem = c.item_id
        LEFT JOIN dac_san_am_thuc d ON c.item_type = 'food' AND d.id_mon_an = c.item_id
        LEFT JOIN quan_an q ON c.item_type = 'restaurant' AND q.id_quan_an = c.item_id
        LEFT JOIN sample_itineraries s ON c.item_type = 'itinerary' AND s.id = c.item_id
        WHERE c.user_id = ?
        ORDER BY c.id DESC
        LIMIT 8
    `, [req.user.id]);
    res.json({ favoritesCount, itinerariesCount, commentsCount, recentComments });
});

// Trang cá nhân công khai của một người dùng bất kỳ (không lộ email / mật khẩu)
app.get('/api/users/:id/profile', (req, res) => {
    const id = parseId(req.params.id);
    const user = getOne('SELECT id, username, role, display_name, bio, avatar_url, cover_url FROM users WHERE id = ?', [id]);
    if (!user) throw httpError(404, 'Không tìm thấy người dùng này.');

    const favoritesCount = getOne('SELECT COUNT(*) AS c FROM favorites WHERE user_id = ?', [id]).c;
    const itinerariesCount = getOne('SELECT COUNT(*) AS c FROM saved_itineraries WHERE user_id = ?', [id]).c;
    const commentsCount = getOne("SELECT COUNT(*) AS c FROM comments WHERE user_id = ? AND status = 'approved'", [id]).c;
    const recentComments = queryAll(`
        SELECT c.id, c.item_type, c.item_id, c.rating, c.content, c.created_at,
               COALESCE(p.ten_dia_diem, d.ten_mon, q.ten_quan, s.title) AS item_name
        FROM comments c
        LEFT JOIN dia_diem_du_lich p ON c.item_type = 'place' AND p.id_dia_diem = c.item_id
        LEFT JOIN dac_san_am_thuc d ON c.item_type = 'food' AND d.id_mon_an = c.item_id
        LEFT JOIN quan_an q ON c.item_type = 'restaurant' AND q.id_quan_an = c.item_id
        LEFT JOIN sample_itineraries s ON c.item_type = 'itinerary' AND s.id = c.item_id
        WHERE c.user_id = ? AND c.status = 'approved'
        ORDER BY c.id DESC
        LIMIT 10
    `, [id]);

    res.json({ user, stats: { favoritesCount, itinerariesCount, commentsCount }, recentComments });
});

// ======================= CHỨC NĂNG 6: DANH SÁCH YÊU THÍCH =======================
const FAVORITE_TYPES = {
    place: { table: 'dia_diem_du_lich', pk: 'id_dia_diem' },
    food: { table: 'dac_san_am_thuc', pk: 'id_mon_an' },
    restaurant: { table: 'quan_an', pk: 'id_quan_an' }
};

function parseFavoriteTarget(type, id) {
    const config = Object.prototype.hasOwnProperty.call(FAVORITE_TYPES, type) ? FAVORITE_TYPES[type] : null;
    const itemId = Number.parseInt(id, 10);
    if (!config || !Number.isInteger(itemId)) throw httpError(400, 'Mục yêu thích không hợp lệ.');
    if (!getOne(`SELECT 1 FROM ${config.table} WHERE ${config.pk} = ?`, [itemId])) {
        throw httpError(404, 'Không tìm thấy mục này trong dữ liệu.');
    }
    return { type, itemId };
}

app.get('/api/favorites', authenticate, (req, res) => {
    res.json({
        favorites: queryAll(
            'SELECT item_type, item_id, created_at FROM favorites WHERE user_id = ? ORDER BY id DESC',
            [req.user.id]
        )
    });
});

app.post('/api/favorites', authenticate, (req, res) => {
    const { type, itemId } = parseFavoriteTarget(req.body.item_type, req.body.item_id);
    db.run('INSERT OR IGNORE INTO favorites (user_id, item_type, item_id) VALUES (?, ?, ?)', [req.user.id, type, itemId]);
    saveDatabase();
    res.status(201).json({ favorited: true, item_type: type, item_id: itemId });
});

app.delete('/api/favorites/:type/:id', authenticate, (req, res) => {
    const itemId = Number.parseInt(req.params.id, 10);
    if (!Object.prototype.hasOwnProperty.call(FAVORITE_TYPES, req.params.type) || !Number.isInteger(itemId)) {
        throw httpError(400, 'Mục yêu thích không hợp lệ.');
    }
    db.run('DELETE FROM favorites WHERE user_id = ? AND item_type = ? AND item_id = ?', [req.user.id, req.params.type, itemId]);
    saveDatabase();
    res.json({ favorited: false, item_type: req.params.type, item_id: itemId });
});

// ======================= CHỨC NĂNG 7: CMS & QUẢN LÝ NGƯỜI DÙNG =======================
// Khai báo 1 lần, CRUD dùng chung cho cả 4 bảng nội dung (chỉ cho phép ghi các cột nằm trong danh sách).
const CMS_RESOURCES = {
    provinces: {
        table: 'tinh_thanh', pk: 'id_tinh', favoriteType: null,
        fields: {
            ten_tinh: { type: 'str', required: true, max: 100, label: 'Tên tỉnh' },
            vung_mien: { type: 'str', max: 150, label: 'Vùng miền' },
            mo_ta_chung: { type: 'text', label: 'Mô tả chung' },
            link_anh_dai_dien: { type: 'str', max: 500, label: 'Link ảnh' }
        }
    },
    places: {
        table: 'dia_diem_du_lich', pk: 'id_dia_diem', favoriteType: 'place',
        fields: {
            id_tinh: { type: 'fk', required: true, label: 'Tỉnh/Thành' },
            ten_dia_diem: { type: 'str', required: true, max: 255, label: 'Tên địa điểm' },
            vi_do: { type: 'lat', label: 'Vĩ độ' },
            kinh_do: { type: 'lng', label: 'Kinh độ' },
            thoi_gian_phut: { type: 'str', max: 50, label: 'Thời gian (phút)' },
            nhom_phong_cach: { type: 'str', max: 150, label: 'Nhóm phong cách' },
            gia_ve: { type: 'str', max: 255, label: 'Giá vé' },
            dia_chi_cu_the: { type: 'str', max: 500, label: 'Địa chỉ' },
            mo_ta_chi_tiet: { type: 'text', label: 'Mô tả chi tiết' },
            link_anh: { type: 'str', max: 500, label: 'Link ảnh' }
        }
    },
    foods: {
        table: 'dac_san_am_thuc', pk: 'id_mon_an', favoriteType: 'food',
        fields: {
            id_tinh: { type: 'fk', required: true, label: 'Tỉnh/Thành' },
            ten_mon: { type: 'str', required: true, max: 255, label: 'Tên món' },
            nhom_phan_loai: { type: 'str', max: 150, label: 'Phân loại' },
            vai_tro_bua_an: { type: 'str', max: 150, label: 'Vai trò bữa ăn' },
            mua_thoi_diem: { type: 'str', max: 150, label: 'Mùa / thời điểm' },
            gia_tham_khao: { type: 'str', max: 255, label: 'Giá tham khảo' },
            nguyen_lieu_mui_vi: { type: 'text', label: 'Nguyên liệu / mùi vị' },
            link_anh: { type: 'str', max: 500, label: 'Link ảnh' }
        }
    },
    restaurants: {
        table: 'quan_an', pk: 'id_quan_an', favoriteType: 'restaurant',
        fields: {
            ten_quan: { type: 'str', required: true, max: 255, label: 'Tên quán' },
            dia_chi_cu_the: { type: 'str', max: 500, label: 'Địa chỉ' },
            vi_do: { type: 'lat', label: 'Vĩ độ' },
            kinh_do: { type: 'lng', label: 'Kinh độ' },
            link_anh: { type: 'str', max: 500, label: 'Link ảnh' }
        }
    }
};

function getResource(name) {
    if (!Object.prototype.hasOwnProperty.call(CMS_RESOURCES, name)) throw httpError(404, 'Không tìm thấy loại dữ liệu.');
    return CMS_RESOURCES[name];
}

function parseId(value) {
    const id = Number.parseInt(value, 10);
    if (!Number.isInteger(id)) throw httpError(400, 'Mã không hợp lệ.');
    return id;
}

function cleanField(key, rule, raw) {
    const label = rule.label || key;
    if (rule.type === 'str' || rule.type === 'text') {
        const text = raw === null || raw === undefined ? '' : String(raw).trim();
        if (!text) {
            if (rule.required) throw httpError(400, `${label} không được để trống.`);
            return null;
        }
        const max = rule.type === 'text' ? 20000 : rule.max;
        if (text.length > max) throw httpError(400, `${label} tối đa ${max} ký tự.`);
        return text;
    }
    if (rule.type === 'fk') {
        const id = Number.parseInt(raw, 10);
        if (!Number.isInteger(id) || !getOne('SELECT 1 FROM tinh_thanh WHERE id_tinh = ?', [id])) {
            throw httpError(400, `${label} không hợp lệ.`);
        }
        return id;
    }
    // lat / lng: để trống = NULL
    if (raw === null || raw === undefined || String(raw).trim() === '') return null;
    const num = Number(String(raw).replace(',', '.'));
    const limit = rule.type === 'lat' ? 90 : 180;
    if (!Number.isFinite(num) || Math.abs(num) > limit) throw httpError(400, `${label} phải là số trong khoảng −${limit} đến ${limit}.`);
    return num;
}

function cleanPayload(resource, body, partial) {
    const values = {};
    Object.entries(resource.fields).forEach(([key, rule]) => {
        if (partial && !(key in body)) return;
        values[key] = cleanField(key, rule, body[key]);
    });
    if (!Object.keys(values).length) throw httpError(400, 'Không có dữ liệu để cập nhật.');
    return values;
}

const admin = express.Router();
admin.use(authenticate, requireAdmin);

admin.get('/stats', (req, res) => {
    const count = (table) => getOne(`SELECT COUNT(*) AS c FROM ${table}`).c;
    res.json({
        provinces: count('tinh_thanh'),
        places: count('dia_diem_du_lich'),
        foods: count('dac_san_am_thuc'),
        restaurants: count('quan_an'),
        links: count('mon_an_quan_an'),
        itineraries: count('sample_itineraries'),
        comments: count('comments'),
        pendingComments: getOne("SELECT COUNT(*) AS c FROM comments WHERE status = 'pending'").c,
        users: count('users'),
        admins: getOne("SELECT COUNT(*) AS c FROM users WHERE role = 'Admin'").c,
        favorites: count('favorites'),
        sheetSync: sheetSyncState,
        topFavorites: queryAll(`
            SELECT f.item_type, f.item_id, COUNT(*) AS total,
                   COALESCE(p.ten_dia_diem, d.ten_mon, q.ten_quan) AS name
            FROM favorites f
            LEFT JOIN dia_diem_du_lich p ON f.item_type = 'place' AND p.id_dia_diem = f.item_id
            LEFT JOIN dac_san_am_thuc d ON f.item_type = 'food' AND d.id_mon_an = f.item_id
            LEFT JOIN quan_an q ON f.item_type = 'restaurant' AND q.id_quan_an = f.item_id
            GROUP BY f.item_type, f.item_id
            ORDER BY total DESC, f.item_id
            LIMIT 5`)
    });
});

admin.post('/sync-sheet', async (req, res, next) => {
    try {
        const summary = await syncFromGoogleSheet();
        res.json({ message: 'Đã đồng bộ dữ liệu mới nhất từ Google Sheet.', ...summary });
    } catch (error) {
        sheetSyncState.lastError = error.message;
        next(httpError(502, `Không thể đồng bộ Google Sheet: ${error.message}`));
    }
});

// ---- Quản lý lịch trình mẫu (tạo, sửa, xóa) ----
function cleanItineraryPayload(body) {
    const title = String(body.title || '').trim();
    const duration = String(body.duration || '').trim();
    const budget_label = String(body.budget_label || '').trim();
    if (!title) throw httpError(400, 'Tiêu đề lịch trình không được để trống.');
    if (!duration) throw httpError(400, 'Thời gian lịch trình không được để trống.');
    if (!budget_label) throw httpError(400, 'Mức ngân sách không được để trống.');

    let id_tinh = null;
    if (body.id_tinh !== null && body.id_tinh !== undefined && String(body.id_tinh).trim() !== '') {
        id_tinh = parseId(body.id_tinh);
        if (!getOne('SELECT 1 FROM tinh_thanh WHERE id_tinh = ?', [id_tinh])) {
            throw httpError(400, 'Tỉnh/Thành không hợp lệ.');
        }
    }
    const estimated_cost = Math.max(0, Number.parseInt(body.estimated_cost, 10) || 0);
    const interests = String(body.interests || '').trim() || null;
    const description = String(body.description || '').trim() || null;
    const parseIdList = (val) => {
        if (Array.isArray(val)) return [...new Set(val.map(x => Number.parseInt(x, 10)).filter(Number.isInteger))];
        return [...new Set(String(val || '').split(/[,\s]+/).map(x => Number.parseInt(x, 10)).filter(Number.isInteger))];
    };
    const place_ids = parseIdList(body.place_ids);
    const food_ids = parseIdList(body.food_ids);
    const is_featured = body.is_featured === false || body.is_featured === 0 || body.is_featured === '0' ? 0 : 1;

    return {
        title: title.slice(0, 255),
        id_tinh,
        duration: duration.slice(0, 100),
        budget_label: budget_label.slice(0, 100),
        estimated_cost,
        interests: interests ? interests.slice(0, 255) : null,
        description: description ? description.slice(0, 5000) : null,
        place_ids: JSON.stringify(place_ids),
        food_ids: JSON.stringify(food_ids),
        is_featured
    };
}

admin.get('/itineraries', (req, res) => {
    const itineraries = queryAll('SELECT * FROM sample_itineraries ORDER BY is_featured DESC, id DESC').map(serializeSampleItinerary);
    res.json({ itineraries });
});

admin.post('/itineraries', (req, res) => {
    const v = cleanItineraryPayload(req.body || {});
    const item = runTx(() => {
        db.run(
            `INSERT INTO sample_itineraries (title, id_tinh, duration, budget_label, estimated_cost, interests, description, place_ids, food_ids, is_featured)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [v.title, v.id_tinh, v.duration, v.budget_label, v.estimated_cost, v.interests, v.description, v.place_ids, v.food_ids, v.is_featured]
        );
        return serializeSampleItinerary(getOne('SELECT * FROM sample_itineraries ORDER BY id DESC LIMIT 1'));
    });
    res.status(201).json({ message: 'Đã tạo lịch trình mẫu.', item });
});

admin.put('/itineraries/:id', (req, res) => {
    const id = parseId(req.params.id);
    if (!getOne('SELECT 1 FROM sample_itineraries WHERE id = ?', [id])) throw httpError(404, 'Không tìm thấy lịch trình mẫu.');
    const v = cleanItineraryPayload(req.body || {});
    db.run(
        `UPDATE sample_itineraries
         SET title = ?, id_tinh = ?, duration = ?, budget_label = ?, estimated_cost = ?, interests = ?, description = ?, place_ids = ?, food_ids = ?, is_featured = ?
         WHERE id = ?`,
        [v.title, v.id_tinh, v.duration, v.budget_label, v.estimated_cost, v.interests, v.description, v.place_ids, v.food_ids, v.is_featured, id]
    );
    saveDatabase();
    res.json({ message: 'Đã cập nhật lịch trình mẫu.', item: serializeSampleItinerary(getOne('SELECT * FROM sample_itineraries WHERE id = ?', [id])) });
});

admin.delete('/itineraries/:id', (req, res) => {
    const id = parseId(req.params.id);
    if (!getOne('SELECT 1 FROM sample_itineraries WHERE id = ?', [id])) throw httpError(404, 'Không tìm thấy lịch trình mẫu.');
    runTx(() => {
        db.run("DELETE FROM comments WHERE item_type = 'itinerary' AND item_id = ?", [id]);
        db.run('DELETE FROM sample_itineraries WHERE id = ?', [id]);
    });
    res.json({ message: 'Đã xoá lịch trình mẫu.' });
});

// ---- Kiểm duyệt bình luận (duyệt, ẩn, xóa) ----
admin.get('/comments', (req, res) => {
    const status = String(req.query.status || 'all');
    const whereClause = ['pending', 'approved', 'hidden'].includes(status) ? 'WHERE c.status = ?' : '';
    const params = whereClause ? [status] : [];
    const comments = queryAll(`
        SELECT c.id, c.user_id, u.username, u.display_name, u.avatar_url, u.email, c.item_type, c.item_id, c.rating, c.content, c.status, c.created_at,
               COALESCE(p.ten_dia_diem, d.ten_mon, q.ten_quan, s.title) AS item_name
        FROM comments c
        JOIN users u ON u.id = c.user_id
        LEFT JOIN dia_diem_du_lich p ON c.item_type = 'place' AND p.id_dia_diem = c.item_id
        LEFT JOIN dac_san_am_thuc d ON c.item_type = 'food' AND d.id_mon_an = c.item_id
        LEFT JOIN quan_an q ON c.item_type = 'restaurant' AND q.id_quan_an = c.item_id
        LEFT JOIN sample_itineraries s ON c.item_type = 'itinerary' AND s.id = c.item_id
        ${whereClause}
        ORDER BY (c.status = 'pending') DESC, c.id DESC
    `, params);
    res.json({ comments });
});

admin.patch('/comments/:id/status', (req, res) => {
    const id = parseId(req.params.id);
    const status = String(req.body.status || '');
    if (!['approved', 'hidden', 'pending'].includes(status)) {
        throw httpError(400, 'Trạng thái bình luận không hợp lệ.');
    }
    if (!getOne('SELECT 1 FROM comments WHERE id = ?', [id])) throw httpError(404, 'Không tìm thấy bình luận.');
    db.run('UPDATE comments SET status = ? WHERE id = ?', [status, id]);
    saveDatabase();
    const labels = { approved: 'Đã duyệt bình luận.', hidden: 'Đã ẩn bình luận.', pending: 'Đã chuyển về chờ duyệt.' };
    res.json({ message: labels[status], id, status });
});

admin.delete('/comments/:id', (req, res) => {
    const id = parseId(req.params.id);
    if (!getOne('SELECT 1 FROM comments WHERE id = ?', [id])) throw httpError(404, 'Không tìm thấy bình luận.');
    db.run('DELETE FROM comments WHERE id = ?', [id]);
    saveDatabase();
    res.json({ message: 'Đã xoá bình luận.' });
});

// ---- Người dùng ----
admin.get('/users', (req, res) => {
    res.json({
        users: queryAll(`
            SELECT u.id, u.username, u.display_name, u.bio, u.avatar_url, u.email, u.role,
                   (SELECT COUNT(*) FROM favorites f WHERE f.user_id = u.id) AS favorites_count
            FROM users u
            ORDER BY (u.role = 'Admin') DESC, u.id`)
    });
});

admin.patch('/users/:id/role', (req, res) => {
    const id = parseId(req.params.id);
    const role = req.body.role;
    if (!['User', 'Admin'].includes(role)) throw httpError(400, 'Vai trò chỉ có thể là User hoặc Admin.');
    if (id === req.user.id) throw httpError(400, 'Bạn không thể tự đổi vai trò của chính mình.');
    const target = getOne('SELECT id, role FROM users WHERE id = ?', [id]);
    if (!target) throw httpError(404, 'Không tìm thấy người dùng.');
    db.run('UPDATE users SET role = ? WHERE id = ?', [role, id]);
    saveDatabase();
    res.json({ message: 'Đã cập nhật vai trò.', user: getOne('SELECT id, username, email, role FROM users WHERE id = ?', [id]) });
});

admin.delete('/users/:id', (req, res) => {
    const id = parseId(req.params.id);
    if (id === req.user.id) throw httpError(400, 'Bạn không thể xoá chính tài khoản đang đăng nhập.');
    if (!getOne('SELECT id FROM users WHERE id = ?', [id])) throw httpError(404, 'Không tìm thấy người dùng.');
    runTx(() => {
        db.run('DELETE FROM favorites WHERE user_id = ?', [id]);
        db.run('DELETE FROM comments WHERE user_id = ?', [id]);
        db.run('DELETE FROM saved_itineraries WHERE user_id = ?', [id]);
        db.run('DELETE FROM password_resets WHERE user_id = ?', [id]);
        db.run('DELETE FROM users WHERE id = ?', [id]);
    });
    res.json({ message: 'Đã xoá người dùng.' });
});

// ---- Liên kết món ăn – quán ăn (khai báo trước route /:resource) ----
function linkRow(foodId, restaurantId) {
    return getOne('SELECT * FROM mon_an_quan_an WHERE id_mon_an = ? AND id_quan_an = ?', [foodId, restaurantId]);
}

admin.post('/links', (req, res) => {
    const foodId = parseId(req.body.id_mon_an);
    const restaurantId = parseId(req.body.id_quan_an);
    if (!getOne('SELECT 1 FROM dac_san_am_thuc WHERE id_mon_an = ?', [foodId])) throw httpError(400, 'Món ăn không tồn tại.');
    if (!getOne('SELECT 1 FROM quan_an WHERE id_quan_an = ?', [restaurantId])) throw httpError(400, 'Quán ăn không tồn tại.');
    if (linkRow(foodId, restaurantId)) throw httpError(409, 'Món ăn này đã được liên kết với quán.');
    const experience = cleanField('hinh_thuc_trai_nghiem', { type: 'str', max: 255, label: 'Hình thức trải nghiệm' }, req.body.hinh_thuc_trai_nghiem);
    db.run('INSERT INTO mon_an_quan_an (id_mon_an, id_quan_an, hinh_thuc_trai_nghiem) VALUES (?, ?, ?)', [foodId, restaurantId, experience]);
    saveDatabase();
    res.status(201).json({ link: linkRow(foodId, restaurantId) });
});

admin.put('/links/:foodId/:restaurantId', (req, res) => {
    const foodId = parseId(req.params.foodId);
    const restaurantId = parseId(req.params.restaurantId);
    if (!linkRow(foodId, restaurantId)) throw httpError(404, 'Không tìm thấy liên kết.');
    const experience = cleanField('hinh_thuc_trai_nghiem', { type: 'str', max: 255, label: 'Hình thức trải nghiệm' }, req.body.hinh_thuc_trai_nghiem);
    db.run('UPDATE mon_an_quan_an SET hinh_thuc_trai_nghiem = ? WHERE id_mon_an = ? AND id_quan_an = ?', [experience, foodId, restaurantId]);
    saveDatabase();
    res.json({ link: linkRow(foodId, restaurantId) });
});

admin.delete('/links/:foodId/:restaurantId', (req, res) => {
    const foodId = parseId(req.params.foodId);
    const restaurantId = parseId(req.params.restaurantId);
    if (!linkRow(foodId, restaurantId)) throw httpError(404, 'Không tìm thấy liên kết.');
    db.run('DELETE FROM mon_an_quan_an WHERE id_mon_an = ? AND id_quan_an = ?', [foodId, restaurantId]);
    saveDatabase();
    res.json({ message: 'Đã xoá liên kết.' });
});

// ---- CRUD dùng chung: provinces | places | foods | restaurants ----
admin.post('/:resource', (req, res) => {
    const resource = getResource(req.params.resource);
    const values = cleanPayload(resource, req.body || {}, false);
    const row = runTx(() => {
        // Cột khoá chính là INT (không tự tăng) nên tự cấp mã = lớn nhất + 1
        const nextId = (getOne(`SELECT COALESCE(MAX(${resource.pk}), 0) + 1 AS id FROM ${resource.table}`)).id;
        const columns = [resource.pk, ...Object.keys(values)];
        db.run(
            `INSERT INTO ${resource.table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
            [nextId, ...Object.values(values)]
        );
        return getOne(`SELECT * FROM ${resource.table} WHERE ${resource.pk} = ?`, [nextId]);
    });
    res.status(201).json({ message: 'Đã thêm mới.', item: row });
});

admin.put('/:resource/:id', (req, res) => {
    const resource = getResource(req.params.resource);
    const id = parseId(req.params.id);
    if (!getOne(`SELECT 1 FROM ${resource.table} WHERE ${resource.pk} = ?`, [id])) throw httpError(404, 'Không tìm thấy dữ liệu cần sửa.');
    const values = cleanPayload(resource, req.body || {}, true);
    db.run(
        `UPDATE ${resource.table} SET ${Object.keys(values).map((key) => `${key} = ?`).join(', ')} WHERE ${resource.pk} = ?`,
        [...Object.values(values), id]
    );
    saveDatabase();
    res.json({ message: 'Đã cập nhật.', item: getOne(`SELECT * FROM ${resource.table} WHERE ${resource.pk} = ?`, [id]) });
});

admin.delete('/:resource/:id', (req, res) => {
    const resourceName = req.params.resource;
    const resource = getResource(resourceName);
    const id = parseId(req.params.id);
    if (!getOne(`SELECT 1 FROM ${resource.table} WHERE ${resource.pk} = ?`, [id])) throw httpError(404, 'Không tìm thấy dữ liệu cần xoá.');

    if (resourceName === 'provinces') {
        const places = getOne('SELECT COUNT(*) AS c FROM dia_diem_du_lich WHERE id_tinh = ?', [id]).c;
        const foods = getOne('SELECT COUNT(*) AS c FROM dac_san_am_thuc WHERE id_tinh = ?', [id]).c;
        if (places || foods) {
            throw httpError(409, `Tỉnh này còn ${places} địa điểm và ${foods} đặc sản. Hãy xoá hoặc chuyển chúng sang tỉnh khác trước.`);
        }
    }

    runTx(() => {
        if (resource.favoriteType) db.run('DELETE FROM favorites WHERE item_type = ? AND item_id = ?', [resource.favoriteType, id]);
        if (resourceName === 'foods') db.run('DELETE FROM mon_an_quan_an WHERE id_mon_an = ?', [id]);
        if (resourceName === 'restaurants') db.run('DELETE FROM mon_an_quan_an WHERE id_quan_an = ?', [id]);
        db.run(`DELETE FROM ${resource.table} WHERE ${resource.pk} = ?`, [id]);
    });
    res.json({ message: 'Đã xoá.' });
});

app.use('/api/admin', admin);

app.use('/api', (req, res) => res.status(404).json({ error: 'API không tồn tại.' }));

app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err.type === 'entity.parse.failed' ? 400 : (err.status || 500);
    if (status >= 500) console.error('Lỗi máy chủ:', err);
    const message = err.type === 'entity.parse.failed'
        ? 'Dữ liệu gửi lên không hợp lệ.'
        : (status < 500 ? err.message : 'Lỗi máy chủ, vui lòng thử lại.');
    res.status(status).json({ error: message });
});

initDatabase()
    .then(() => {
        app.listen(PORT, () => {
            console.log(`Server đang chạy tại: http://localhost:${PORT}`);
        });
    })
    .catch((err) => {
        console.error('Lỗi khởi tạo CSDL:', err);
    });
