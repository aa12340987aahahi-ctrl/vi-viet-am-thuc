/* Chức năng 7: CMS quản trị nội dung + quản lý người dùng (chỉ vai trò Admin) */

const PAGE_SIZE = 12;

// Mỗi bảng nội dung chỉ cần khai báo 1 lần: cột hiển thị + trường của form
const CMS = {
    provinces: {
        label: 'Tỉnh thành', icon: 'fa-map', data: 'tinh_thanh', pk: 'id_tinh', title: 'ten_tinh', img: 'link_anh_dai_dien',
        search: ['ten_tinh', 'vung_mien'], columns: [['ten_tinh', 'Tên tỉnh'], ['vung_mien', 'Vùng miền'], ['mo_ta_chung', 'Mô tả']],
        fields: [
            { key: 'ten_tinh', label: 'Tên tỉnh', required: true },
            { key: 'vung_mien', label: 'Vùng miền', type: 'region' },
            { key: 'link_anh_dai_dien', label: 'Link ảnh đại diện', full: true },
            { key: 'mo_ta_chung', label: 'Mô tả chung', type: 'textarea', full: true }
        ]
    },
    places: {
        label: 'Địa điểm', icon: 'fa-mountain-sun', data: 'dia_diem_du_lich', pk: 'id_dia_diem', title: 'ten_dia_diem', img: 'link_anh', province: true,
        search: ['ten_dia_diem', 'dia_chi_cu_the', 'nhom_phong_cach'],
        columns: [['ten_dia_diem', 'Tên địa điểm'], ['id_tinh', 'Tỉnh', 'province'], ['nhom_phong_cach', 'Phong cách'], ['gia_ve', 'Giá vé']],
        fields: [
            { key: 'ten_dia_diem', label: 'Tên địa điểm', required: true, full: true },
            { key: 'id_tinh', label: 'Tỉnh/Thành', type: 'province', required: true },
            { key: 'nhom_phong_cach', label: 'Nhóm phong cách' },
            { key: 'thoi_gian_phut', label: 'Thời gian (phút)' },
            { key: 'gia_ve', label: 'Giá vé' },
            { key: 'vi_do', label: 'Vĩ độ', type: 'number' },
            { key: 'kinh_do', label: 'Kinh độ', type: 'number' },
            { key: 'dia_chi_cu_the', label: 'Địa chỉ', full: true },
            { key: 'link_anh', label: 'Link ảnh', full: true },
            { key: 'mo_ta_chi_tiet', label: 'Mô tả chi tiết', type: 'textarea', full: true }
        ]
    },
    foods: {
        label: 'Đặc sản', icon: 'fa-bowl-rice', data: 'dac_san_am_thuc', pk: 'id_mon_an', title: 'ten_mon', img: 'link_anh', province: true,
        search: ['ten_mon', 'nhom_phan_loai', 'nguyen_lieu_mui_vi'],
        columns: [['ten_mon', 'Tên món'], ['id_tinh', 'Tỉnh', 'province'], ['nhom_phan_loai', 'Phân loại'], ['gia_tham_khao', 'Giá']],
        fields: [
            { key: 'ten_mon', label: 'Tên món', required: true, full: true },
            { key: 'id_tinh', label: 'Tỉnh/Thành', type: 'province', required: true },
            { key: 'nhom_phan_loai', label: 'Phân loại' },
            { key: 'vai_tro_bua_an', label: 'Vai trò bữa ăn' },
            { key: 'mua_thoi_diem', label: 'Mùa / thời điểm' },
            { key: 'gia_tham_khao', label: 'Giá tham khảo' },
            { key: 'link_anh', label: 'Link ảnh', full: true },
            { key: 'nguyen_lieu_mui_vi', label: 'Nguyên liệu / mùi vị', type: 'textarea', full: true }
        ]
    },
    restaurants: {
        label: 'Quán ăn', icon: 'fa-store', data: 'quan_an', pk: 'id_quan_an', title: 'ten_quan', img: 'link_anh',
        search: ['ten_quan', 'dia_chi_cu_the'],
        columns: [['ten_quan', 'Tên quán'], ['dia_chi_cu_the', 'Địa chỉ']],
        fields: [
            { key: 'ten_quan', label: 'Tên quán', required: true, full: true },
            { key: 'dia_chi_cu_the', label: 'Địa chỉ', full: true },
            { key: 'vi_do', label: 'Vĩ độ', type: 'number' },
            { key: 'kinh_do', label: 'Kinh độ', type: 'number' },
            { key: 'link_anh', label: 'Link ảnh', full: true }
        ]
    }
};

const ADMIN_NAV = [
    ['dashboard', 'Tổng quan', 'fa-chart-pie'],
    ...Object.entries(CMS).map(([key, cfg]) => [key, cfg.label, cfg.icon]),
    ['links', 'Món – Quán', 'fa-link'],
    ['itineraries', 'Lịch trình mẫu', 'fa-route'],
    ['comments', 'Kiểm duyệt bình luận', 'fa-comments'],
    ['users', 'Người dùng', 'fa-users']
];

const adminState = { tab: 'dashboard', page: 1, q: '', province: 'ALL', commentStatus: 'all', stats: null, users: [], comments: [] };
const REGIONS = ['Tây Bắc Bộ', 'Trung du và miền núi Bắc Bộ', 'Đồng bằng sông Hồng'];

function currentUser() {
    try { return JSON.parse(sessionStorage.getItem(USER_KEY)); } catch (e) { return null; }
}

function normalizeText(value) {
    return String(value ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
}

function ensureAdminShell() {
    if (document.getElementById('admin-panel')) return;
    document.body.insertAdjacentHTML('beforeend', `
        <div id="admin-panel" class="admin-panel is-hidden" role="dialog" aria-modal="true" aria-label="Quản trị CMS">
            <div class="admin-top">
                <h2><img src="assets/logo.png" alt="Logo" style="width:28px;height:28px;object-fit:contain;border-radius:6px"> Quản trị CMS</h2>
                <button type="button" class="admin-btn ghost" onclick="closeAdminPanel()"><i class="fa-solid fa-xmark"></i> Đóng</button>
            </div>
            <div class="admin-body">
                <nav id="admin-nav" class="admin-nav"></nav>
                <main id="admin-main" class="admin-main"></main>
            </div>
        </div>
        <div id="admin-form-modal" class="admin-form-modal is-hidden">
            <div class="admin-form-card">
                <header><span id="admin-form-title">Thêm mới</span>
                    <button type="button" class="admin-btn ghost" onclick="closeAdminForm()"><i class="fa-solid fa-xmark"></i></button>
                </header>
                <form id="admin-form" novalidate></form>
            </div>
        </div>`);
    document.getElementById('admin-form').addEventListener('submit', submitAdminForm);
    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        if (!document.getElementById('admin-form-modal').classList.contains('is-hidden')) closeAdminForm();
    });
}

async function openAdminPanel() {
    const user = currentUser();
    if (!getAuthToken() || !user || user.role !== 'Admin') {
        showToast('Bạn không có quyền truy cập khu vực quản trị.', 'error');
        return;
    }
    ensureAdminShell();
    document.getElementById('main-account-menu')?.classList.add('is-hidden');
    document.getElementById('admin-panel').classList.remove('is-hidden');
    document.body.style.overflow = 'hidden';
    await switchAdminTab(adminState.tab);
}

function closeAdminPanel() {
    document.getElementById('admin-panel')?.classList.add('is-hidden');
    document.body.style.overflow = '';
}

async function switchAdminTab(tab) {
    adminState.tab = tab;
    adminState.page = 1;
    adminState.q = '';
    adminState.province = 'ALL';
    renderAdminNav();
    await renderAdminTab();
}

function renderAdminNav() {
    document.getElementById('admin-nav').innerHTML = ADMIN_NAV.map(([key, label, icon]) =>
        `<button type="button" class="${key === adminState.tab ? 'is-active' : ''}" onclick="switchAdminTab('${key}')"><i class="fa-solid ${icon}"></i>${label}</button>`).join('');
}

async function renderAdminTab() {
    const main = document.getElementById('admin-main');
    main.innerHTML = '<p class="text-slate-400 text-sm">Đang tải...</p>';
    try {
        if (adminState.tab === 'dashboard') return await renderDashboard(main);
        if (adminState.tab === 'users') return await renderUsers(main);
        if (adminState.tab === 'links') return renderLinks(main);
        if (adminState.tab === 'itineraries') return renderItineraries(main);
        if (adminState.tab === 'comments') return await renderCommentsAdmin(main);
        renderResourceTable(main);
    } catch (error) {
        main.innerHTML = `<p class="text-rose-600 text-sm">${esc(error.message)}</p>`;
    }
}

/* ---------- Tổng quan ---------- */
async function renderDashboard(main) {
    const s = await apiFetch('/api/admin/stats');
    const card = (icon, color, value, label) => `
        <div class="admin-card admin-stat"><div class="ic" style="background:${color}1a;color:${color}"><i class="fa-solid ${icon}"></i></div>
        <div><b>${value}</b><span>${label}</span></div></div>`;
    const typeLabel = { place: 'Địa danh', food: 'Món ăn', restaurant: 'Quán ăn' };
    const syncInfo = s.sheetSync || {};
    const syncedText = syncInfo.lastSyncedAt
        ? new Date(syncInfo.lastSyncedAt).toLocaleString('vi-VN')
        : 'Chưa đồng bộ trong phiên này';
    main.innerHTML = `
        <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
            <h3 class="text-lg font-bold">Tổng quan hệ thống</h3>
            <button type="button" id="btn-sync-sheet" class="admin-btn primary" onclick="syncGoogleSheetFromCms()">
                <i class="fa-solid fa-arrows-rotate"></i> Đồng bộ từ Google Sheet
            </button>
        </div>
        <div class="admin-card p-4 mb-6 flex flex-wrap items-center justify-between gap-3 text-sm">
            <div>
                <div class="font-semibold text-slate-800"><i class="fa-solid fa-table text-emerald-600 mr-1.5"></i>Nguồn dữ liệu Google Sheet</div>
                <div class="text-xs text-slate-500 mt-1">
                    Lần đồng bộ gần nhất: <strong>${esc(syncedText)}</strong>
                    ${syncInfo.lastError ? `<span class="text-rose-600 ml-2">(${esc(syncInfo.lastError)})</span>` : ''}
                </div>
            </div>
            ${syncInfo.sheetUrl ? `<a href="${esc(syncInfo.sheetUrl)}" target="_blank" rel="noopener" class="text-xs font-semibold text-blue-600 hover:underline">Mở file Google Sheet <i class="fa-solid fa-arrow-up-right-from-square ml-1"></i></a>` : ''}
        </div>
        <div class="grid gap-3 grid-cols-2 lg:grid-cols-4 mb-6">
            ${card('fa-map', '#0066CC', s.provinces, 'Tỉnh thành')}
            ${card('fa-mountain-sun', '#0284c7', s.places, 'Địa điểm')}
            ${card('fa-bowl-rice', '#0ea5e9', s.foods, 'Đặc sản')}
            ${card('fa-store', '#2563eb', s.restaurants, 'Quán ăn')}
            ${card('fa-route', '#0369a1', s.itineraries ?? 0, 'Lịch trình mẫu')}
            ${card('fa-comments', '#0891b2', s.comments ?? 0, `Bình luận (${s.pendingComments ?? 0} chờ duyệt)`)}
            ${card('fa-users', '#4f46e5', s.users, `Người dùng (${s.admins} Admin)`)}
            ${card('fa-heart', '#e11d48', s.favorites, 'Lượt yêu thích')}
        </div>
        <div class="admin-card p-4">
            <h4 class="font-bold mb-3 text-sm"><i class="fa-solid fa-fire text-orange-500 mr-1.5"></i>Được yêu thích nhất</h4>
            ${s.topFavorites.length ? `<ol class="space-y-2 text-sm">${s.topFavorites.map((t, i) =>
                `<li class="flex items-center justify-between gap-3"><span><b class="text-slate-400 mr-2">${i + 1}.</b>${esc(t.name || '(đã xoá)')}
                <span class="text-xs text-slate-400 ml-1">${typeLabel[t.item_type]}</span></span>
                <span class="text-rose-600 font-semibold"><i class="fa-solid fa-heart mr-1"></i>${t.total}</span></li>`).join('')}</ol>`
                : '<p class="text-sm text-slate-400">Chưa có lượt yêu thích nào.</p>'}
        </div>`;
}

async function syncGoogleSheetFromCms() {
    const btn = document.getElementById('btn-sync-sheet');
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang đồng bộ...';
    }
    try {
        const res = await apiFetch('/api/admin/sync-sheet', { method: 'POST' });
        await loadDatabase();
        await renderAdminTab();
        showToast(`Đã đồng bộ: ${res.provinces} tỉnh, ${res.places} địa điểm, ${res.foods} đặc sản, ${res.restaurants} quán ăn.`, 'success');
    } catch (error) {
        showToast(error.message || 'Không thể đồng bộ Google Sheet.', 'error');
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i class="fa-solid fa-arrows-rotate"></i> Đồng bộ từ Google Sheet';
        }
    }
}

/* ---------- Bảng nội dung dùng chung ---------- */
function getFilteredRows(cfg) {
    const q = normalizeText(adminState.q.trim());
    return DB[cfg.data].filter(row => {
        if (cfg.province && adminState.province !== 'ALL' && String(row.id_tinh) !== adminState.province) return false;
        return !q || cfg.search.some(key => normalizeText(row[key]).includes(q));
    });
}

function cellValue(row, column) {
    const [key, , kind] = column;
    return kind === 'province' ? getProvinceName(row[key]) : (row[key] ?? '');
}

function toolbarHtml(cfg, addAction, addLabel) {
    const provinceFilter = cfg && cfg.province ? `
        <select class="admin-select" style="max-width:200px" onchange="setAdminProvince(this.value)">
            <option value="ALL">Tất cả tỉnh</option>
            ${DB.tinh_thanh.map(p => `<option value="${p.id_tinh}" ${String(p.id_tinh) === adminState.province ? 'selected' : ''}>${esc(p.ten_tinh)}</option>`).join('')}
        </select>` : '';
    return `<div class="flex flex-wrap gap-2 items-center mb-4">
        <div class="relative flex-1" style="min-width:200px"><i class="fa-solid fa-magnifying-glass absolute left-3 top-3 text-slate-400 text-sm"></i>
            <input id="admin-search" class="admin-input" style="padding-left:34px" placeholder="Tìm kiếm..." value="${esc(adminState.q)}" oninput="setAdminSearch(this.value)"></div>
        ${provinceFilter}
        <button type="button" class="admin-btn primary" onclick="${addAction}"><i class="fa-solid fa-plus"></i>${addLabel}</button>
    </div>`;
}

let adminSearchTimer = null;
function setAdminSearch(value) {
    adminState.q = value;
    adminState.page = 1;
    clearTimeout(adminSearchTimer);
    adminSearchTimer = setTimeout(rerenderTableBody, 180);
}
function setAdminProvince(value) {
    adminState.province = value;
    adminState.page = 1;
    rerenderTableBody();
}
function setAdminPage(page) {
    adminState.page = page;
    rerenderTableBody();
}

function rerenderTableBody() {
    const holder = document.getElementById('admin-table-holder');
    if (!holder) return;
    holder.innerHTML = adminState.tab === 'links' ? linksTableHtml() : resourceTableHtml(CMS[adminState.tab]);
}

function paginationHtml(total) {
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (adminState.page > pages) adminState.page = pages;
    return `<div class="flex items-center justify-between px-3 py-3 text-xs text-slate-500">
        <span>${total} kết quả</span>
        <div class="flex items-center gap-2">
            <button class="admin-btn ghost" ${adminState.page <= 1 ? 'disabled' : ''} onclick="setAdminPage(${adminState.page - 1})"><i class="fa-solid fa-chevron-left"></i></button>
            <span>Trang ${adminState.page}/${pages}</span>
            <button class="admin-btn ghost" ${adminState.page >= pages ? 'disabled' : ''} onclick="setAdminPage(${adminState.page + 1})"><i class="fa-solid fa-chevron-right"></i></button>
        </div></div>`;
}

function resourceTableHtml(cfg) {
    const rows = getFilteredRows(cfg);
    const pageRows = rows.slice((adminState.page - 1) * PAGE_SIZE, adminState.page * PAGE_SIZE);
    const head = `<tr><th>Mã</th>${cfg.img ? '<th>Ảnh</th>' : ''}${cfg.columns.map(c => `<th>${c[1]}</th>`).join('')}<th style="text-align:right">Thao tác</th></tr>`;
    const body = pageRows.map(row => `<tr>
        <td class="text-slate-400">${row[cfg.pk]}</td>
        ${cfg.img ? `<td><img class="admin-thumb" loading="lazy" src="${esc(resolveImageUrl(row[cfg.img], row[cfg.title]))}" alt="" onerror="this.style.visibility='hidden'"></td>` : ''}
        ${cfg.columns.map(c => `<td><div class="cell-clip" title="${esc(cellValue(row, c))}">${esc(cellValue(row, c))}</div></td>`).join('')}
        <td style="text-align:right;white-space:nowrap">
            <button class="admin-btn ghost" onclick="openAdminForm('${adminState.tab}', ${row[cfg.pk]})"><i class="fa-solid fa-pen"></i>Sửa</button>
            <button class="admin-btn danger" onclick="deleteAdminRow('${adminState.tab}', ${row[cfg.pk]})"><i class="fa-solid fa-trash-can"></i></button>
        </td></tr>`).join('');
    return `<div class="overflow-x-auto"><table class="admin-table"><thead>${head}</thead>
        <tbody>${body || `<tr><td colspan="9" class="text-center text-slate-400" style="padding:28px">Không có dữ liệu phù hợp.</td></tr>`}</tbody></table></div>${paginationHtml(rows.length)}`;
}

function renderResourceTable(main) {
    const cfg = CMS[adminState.tab];
    main.innerHTML = `<h3 class="text-lg font-bold mb-4">${cfg.label}</h3>${toolbarHtml(cfg, `openAdminForm('${adminState.tab}')`, 'Thêm mới')}
        <div class="admin-card overflow-hidden" id="admin-table-holder">${resourceTableHtml(cfg)}</div>`;
}

/* ---------- Form thêm / sửa ---------- */
let adminFormContext = null;

function fieldHtml(field, value) {
    const id = `af-${field.key}`;
    const label = `<label for="${id}">${field.label}${field.required ? ' <em>*</em>' : ''}</label>`;
    let input;
    if (field.type === 'textarea') {
        input = `<textarea id="${id}" name="${field.key}" class="admin-textarea">${esc(value ?? '')}</textarea>`;
    } else if (field.type === 'province') {
        input = `<select id="${id}" name="${field.key}" class="admin-select"><option value="">-- Chọn tỉnh --</option>${DB.tinh_thanh.map(p =>
            `<option value="${p.id_tinh}" ${String(p.id_tinh) === String(value) ? 'selected' : ''}>${esc(p.ten_tinh)}</option>`).join('')}</select>`;
    } else if (field.type === 'region') {
        const options = value && !REGIONS.includes(value) ? [...REGIONS, value] : REGIONS;
        input = `<select id="${id}" name="${field.key}" class="admin-select"><option value="">-- Chọn vùng --</option>${options.map(r =>
            `<option ${r === value ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select>`;
    } else {
        input = `<input id="${id}" name="${field.key}" class="admin-input" ${field.type === 'number' ? 'inputmode="decimal"' : ''} value="${esc(value ?? '')}">`;
    }
    return `<div class="${field.full ? 'full' : ''}">${label}${input}</div>`;
}

function openAdminForm(resourceKey, id = null) {
    const cfg = CMS[resourceKey];
    const row = id === null ? {} : DB[cfg.data].find(r => r[cfg.pk] === id) || {};
    adminFormContext = { resourceKey, id };
    document.getElementById('admin-form-title').textContent = id === null ? `Thêm ${cfg.label.toLowerCase()}` : `Sửa ${cfg.label.toLowerCase()} #${id}`;
    document.getElementById('admin-form').innerHTML = `
        ${cfg.fields.map(f => fieldHtml(f, row[f.key])).join('')}
        <p class="admin-form-error" id="admin-form-error" role="alert"></p>
        <div class="admin-form-actions">
            <button type="button" class="admin-btn ghost" onclick="closeAdminForm()">Huỷ</button>
            <button type="submit" class="admin-btn primary" id="admin-form-submit"><i class="fa-solid fa-floppy-disk"></i>Lưu</button>
        </div>`;
    document.getElementById('admin-form-modal').classList.remove('is-hidden');
    document.querySelector('#admin-form input, #admin-form select')?.focus();
}

function closeAdminForm() {
    document.getElementById('admin-form-modal').classList.add('is-hidden');
    adminFormContext = null;
}

async function reloadAfterChange() {
    await loadDatabase(); // làm mới luôn dữ liệu ở trang người dùng
    refreshFavoriteButtons();
    await renderAdminTab();
}

async function submitAdminForm(event) {
    event.preventDefault();
    if (!adminFormContext) return;
    const { resourceKey, id } = adminFormContext;
    const form = event.currentTarget;
    const errorBox = document.getElementById('admin-form-error');
    const submit = document.getElementById('admin-form-submit');
    errorBox.textContent = '';
    const payload = {};
    new FormData(form).forEach((value, key) => { payload[key] = value; });

    const isLink = resourceKey === 'links';
    const isItinerary = resourceKey === 'itineraries';
    let path;
    let method;
    if (isLink) {
        if (id) { path = `/api/admin/links/${id.food}/${id.restaurant}`; method = 'PUT'; }
        else {
            const food = parseDatalistId(payload.food_text, DB.dac_san_am_thuc, 'id_mon_an', 'ten_mon');
            const restaurant = parseDatalistId(payload.restaurant_text, DB.quan_an, 'id_quan_an', 'ten_quan');
            if (!food || !restaurant) { errorBox.textContent = 'Hãy chọn món ăn và quán ăn từ danh sách gợi ý.'; return; }
            payload.id_mon_an = food;
            payload.id_quan_an = restaurant;
            path = '/api/admin/links'; method = 'POST';
        }
    } else if (isItinerary) {
        payload.place_ids = [...form.querySelectorAll('input[name="place_ids"]:checked')].map(el => Number(el.value));
        payload.food_ids = [...form.querySelectorAll('input[name="food_ids"]:checked')].map(el => Number(el.value));
        payload.is_featured = form.querySelector('input[name="is_featured"]')?.checked ? 1 : 0;
        path = id === null ? '/api/admin/itineraries' : `/api/admin/itineraries/${id}`;
        method = id === null ? 'POST' : 'PUT';
    } else {
        path = id === null ? `/api/admin/${resourceKey}` : `/api/admin/${resourceKey}/${id}`;
        method = id === null ? 'POST' : 'PUT';
    }

    submit.disabled = true;
    try {
        await apiFetch(path, { method, body: JSON.stringify(payload) });
        closeAdminForm();
        showToast(id === null || (isLink && !id) ? 'Đã thêm mới.' : 'Đã lưu thay đổi.', 'success');
        await reloadAfterChange();
    } catch (error) {
        errorBox.textContent = error.message;
    } finally {
        submit.disabled = false;
    }
}

async function deleteAdminRow(resourceKey, id) {
    const cfg = CMS[resourceKey];
    const row = DB[cfg.data].find(r => r[cfg.pk] === id);
    let warning = '';
    if (resourceKey === 'foods' || resourceKey === 'restaurants') warning = '\nCác liên kết món – quán và lượt yêu thích liên quan cũng sẽ bị xoá.';
    if (resourceKey === 'places') warning = '\nLượt yêu thích liên quan cũng sẽ bị xoá.';
    if (!confirm(`Xoá "${row ? row[cfg.title] : id}"?${warning}\nThao tác này không thể hoàn tác.`)) return;
    try {
        await apiFetch(`/api/admin/${resourceKey}/${id}`, { method: 'DELETE' });
        showToast('Đã xoá.', 'success');
        await reloadAfterChange();
    } catch (error) {
        showToast(error.message, 'error');
    }
}

/* ---------- Liên kết món – quán ---------- */
function linkRows() {
    const q = normalizeText(adminState.q.trim());
    return DB.mon_an_quan_an.map(l => ({
        ...l,
        food: DB.dac_san_am_thuc.find(f => f.id_mon_an === l.id_mon_an),
        restaurant: DB.quan_an.find(r => r.id_quan_an === l.id_quan_an)
    })).filter(l => !q || normalizeText(`${l.food?.ten_mon} ${l.restaurant?.ten_quan} ${l.hinh_thuc_trai_nghiem}`).includes(q));
}

function linksTableHtml() {
    const rows = linkRows();
    const pageRows = rows.slice((adminState.page - 1) * PAGE_SIZE, adminState.page * PAGE_SIZE);
    const body = pageRows.map(l => `<tr>
        <td><div class="cell-clip" title="${esc(l.food?.ten_mon)}">${esc(l.food?.ten_mon || `#${l.id_mon_an}`)}</div></td>
        <td><div class="cell-clip" title="${esc(l.restaurant?.ten_quan)}">${esc(l.restaurant?.ten_quan || `#${l.id_quan_an}`)}</div></td>
        <td><div class="cell-clip">${esc(l.hinh_thuc_trai_nghiem || '')}</div></td>
        <td style="text-align:right;white-space:nowrap">
            <button class="admin-btn ghost" onclick="openLinkForm(${l.id_mon_an}, ${l.id_quan_an})"><i class="fa-solid fa-pen"></i>Sửa</button>
            <button class="admin-btn danger" onclick="deleteLink(${l.id_mon_an}, ${l.id_quan_an})"><i class="fa-solid fa-trash-can"></i></button>
        </td></tr>`).join('');
    return `<div class="overflow-x-auto"><table class="admin-table"><thead><tr><th>Món ăn</th><th>Quán ăn</th><th>Hình thức trải nghiệm</th><th style="text-align:right">Thao tác</th></tr></thead>
        <tbody>${body || `<tr><td colspan="4" class="text-center text-slate-400" style="padding:28px">Không có dữ liệu phù hợp.</td></tr>`}</tbody></table></div>${paginationHtml(rows.length)}`;
}

function renderLinks(main) {
    main.innerHTML = `<h3 class="text-lg font-bold mb-4">Liên kết món ăn – quán ăn</h3>${toolbarHtml(null, 'openLinkForm()', 'Thêm liên kết')}
        <div class="admin-card overflow-hidden" id="admin-table-holder">${linksTableHtml()}</div>`;
}

function parseDatalistId(text, list, pk, nameKey) {
    const raw = String(text || '').trim();
    const match = /^#(\d+)\b/.exec(raw);
    if (match) return Number(match[1]);
    const found = list.filter(item => item[nameKey] === raw);
    return found.length === 1 ? found[0][pk] : null;
}

function openLinkForm(foodId = null, restaurantId = null) {
    const editing = foodId !== null;
    adminFormContext = { resourceKey: 'links', id: editing ? { food: foodId, restaurant: restaurantId } : null };
    const link = editing ? DB.mon_an_quan_an.find(l => l.id_mon_an === foodId && l.id_quan_an === restaurantId) : {};
    const food = DB.dac_san_am_thuc.find(f => f.id_mon_an === foodId);
    const restaurant = DB.quan_an.find(r => r.id_quan_an === restaurantId);
    document.getElementById('admin-form-title').textContent = editing ? 'Sửa liên kết' : 'Thêm liên kết món – quán';
    const pick = (name, label, listId, items, pk, nameKey, current) => editing
        ? `<div class="full"><label>${label}</label><input class="admin-input" value="${esc(current)}" disabled></div>`
        : `<div class="full"><label for="af-${name}">${label} <em>*</em></label>
            <input id="af-${name}" name="${name}" class="admin-input" list="${listId}" placeholder="Gõ để tìm..." autocomplete="off">
            <datalist id="${listId}">${items.map(i => `<option value="#${i[pk]} – ${esc(i[nameKey])}"></option>`).join('')}</datalist></div>`;
    document.getElementById('admin-form').innerHTML = `
        ${pick('food_text', 'Món ăn', 'dl-foods', DB.dac_san_am_thuc, 'id_mon_an', 'ten_mon', food?.ten_mon || '')}
        ${pick('restaurant_text', 'Quán ăn', 'dl-restaurants', DB.quan_an, 'id_quan_an', 'ten_quan', restaurant?.ten_quan || '')}
        <div class="full"><label for="af-hinh_thuc_trai_nghiem">Hình thức trải nghiệm</label>
            <input id="af-hinh_thuc_trai_nghiem" name="hinh_thuc_trai_nghiem" class="admin-input" placeholder="Ví dụ: Ăn tại chỗ" value="${esc(link?.hinh_thuc_trai_nghiem || '')}"></div>
        <p class="admin-form-error" id="admin-form-error" role="alert"></p>
        <div class="admin-form-actions">
            <button type="button" class="admin-btn ghost" onclick="closeAdminForm()">Huỷ</button>
            <button type="submit" class="admin-btn primary" id="admin-form-submit"><i class="fa-solid fa-floppy-disk"></i>Lưu</button>
        </div>`;
    document.getElementById('admin-form-modal').classList.remove('is-hidden');
}

async function deleteLink(foodId, restaurantId) {
    if (!confirm('Xoá liên kết món ăn – quán ăn này?')) return;
    try {
        await apiFetch(`/api/admin/links/${foodId}/${restaurantId}`, { method: 'DELETE' });
        showToast('Đã xoá liên kết.', 'success');
        await reloadAfterChange();
    } catch (error) {
        showToast(error.message, 'error');
    }
}

/* ---------- Người dùng ---------- */
async function renderUsers(main) {
    const data = await apiFetch('/api/admin/users');
    adminState.users = data.users;
    const me = currentUser();
    main.innerHTML = `<h3 class="text-lg font-bold mb-4">Người dùng (${data.users.length})</h3>
        <div class="admin-card overflow-hidden"><div class="overflow-x-auto"><table class="admin-table">
        <thead><tr><th>Mã</th><th>Người dùng</th><th>Email &amp; Ghi chú</th><th>Vai trò</th><th>Yêu thích</th><th style="text-align:right">Thao tác</th></tr></thead>
        <tbody>${data.users.map(u => {
            const self = me && me.id === u.id;
            const avatar = u.avatar_url
                ? `<img src="${esc(u.avatar_url)}" alt="" class="admin-user-avatar">`
                : '<span class="admin-user-avatar"><i class="fa-solid fa-user"></i></span>';
            const shownName = u.display_name || u.username;
            return `<tr><td class="text-slate-400">${u.id}</td>
                <td><div class="flex items-center gap-2.5">${avatar}<div><b>${esc(shownName)}</b>${self ? ' <span class="text-xs text-sky-600">(Bạn)</span>' : ''}<div class="text-[11px] text-slate-400">@${esc(u.username)}</div></div></div></td>
                <td><div>${esc(u.email)}</div>${u.bio ? `<div class="cell-clip text-[11px] text-slate-400" title="${esc(u.bio)}">${esc(u.bio)}</div>` : ''}</td>
                <td>${self ? `<span class="role-badge ${u.role}">${u.role}</span>` :
                    `<select class="admin-select" style="width:110px;padding:6px 8px" onchange="changeUserRole(${u.id}, this)">
                        <option ${u.role === 'User' ? 'selected' : ''}>User</option><option ${u.role === 'Admin' ? 'selected' : ''}>Admin</option></select>`}</td>
                <td><i class="fa-solid fa-heart text-rose-500 mr-1"></i>${u.favorites_count}</td>
                <td style="text-align:right"><button class="admin-btn danger" ${self ? 'disabled title="Không thể xoá chính bạn"' : ''} onclick="deleteUser(${u.id})"><i class="fa-solid fa-trash-can"></i>Xoá</button></td></tr>`;
        }).join('')}</tbody></table></div></div>`;
}

async function changeUserRole(id, select) {
    const user = adminState.users.find(u => u.id === id);
    const role = select.value;
    if (!confirm(`Đổi vai trò của "${user.username}" thành ${role}?`)) { select.value = user.role; return; }
    try {
        await apiFetch(`/api/admin/users/${id}/role`, { method: 'PATCH', body: JSON.stringify({ role }) });
        showToast('Đã cập nhật vai trò.', 'success');
    } catch (error) {
        select.value = user.role;
        showToast(error.message, 'error');
        return;
    }
    renderAdminTab();
}

async function deleteUser(id) {
    const user = adminState.users.find(u => u.id === id);
    if (!confirm(`Xoá tài khoản "${user.username}"? Danh sách yêu thích và bình luận của người này cũng sẽ bị xoá.`)) return;
    try {
        await apiFetch(`/api/admin/users/${id}`, { method: 'DELETE' });
        showToast('Đã xoá người dùng.', 'success');
        renderAdminTab();
    } catch (error) {
        showToast(error.message, 'error');
    }
}

/* ---------- Quản lý lịch trình mẫu (tạo, sửa, xóa) ---------- */
function renderItineraries(main) {
    const rows = DB.sample_itineraries || [];
    const body = rows.map(item => `<tr>
        <td class="text-slate-400">${item.id}</td>
        <td>
            <div class="font-semibold text-slate-800">${esc(item.title)}</div>
            <div class="text-xs text-slate-400">${item.is_featured ? '<span class="text-sky-600 font-semibold">★ Nổi bật</span> · ' : ''}${esc(item.interests || '')}</div>
        </td>
        <td>${item.id_tinh ? esc(getProvinceName(item.id_tinh)) : 'Liên tỉnh'}</td>
        <td>${esc(item.duration)}</td>
        <td><span class="font-semibold text-sky-700">${esc(item.budget_label)}</span></td>
        <td class="text-xs text-slate-500">${(item.place_ids || []).length} điểm · ${(item.food_ids || []).length} món</td>
        <td style="text-align:right;white-space:nowrap">
            <button class="admin-btn ghost" onclick="openItineraryForm(${item.id})"><i class="fa-solid fa-pen"></i>Sửa</button>
            <button class="admin-btn danger" onclick="deleteItinerary(${item.id})"><i class="fa-solid fa-trash-can"></i></button>
        </td></tr>`).join('');

    main.innerHTML = `
        <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
            <h3 class="text-lg font-bold">Quản lý lịch trình mẫu (${rows.length})</h3>
            <button type="button" class="admin-btn primary" onclick="openItineraryForm()"><i class="fa-solid fa-plus"></i>Tạo lịch trình mẫu</button>
        </div>
        <div class="admin-card overflow-hidden">
            <div class="overflow-x-auto"><table class="admin-table">
                <thead><tr><th>Mã</th><th>Tiêu đề</th><th>Tỉnh thành</th><th>Thời gian</th><th>Ngân sách</th><th>Nội dung</th><th style="text-align:right">Thao tác</th></tr></thead>
                <tbody>${body || '<tr><td colspan="7" class="text-center text-slate-400" style="padding:28px">Chưa có lịch trình mẫu nào.</td></tr>'}</tbody>
            </table></div>
        </div>`;
}

function renderItineraryPickers(provId, selectedPlaces, selectedFoods) {
    const placeSet = new Set((selectedPlaces || []).map(Number));
    const foodSet = new Set((selectedFoods || []).map(Number));
    const places = provId ? DB.dia_diem_du_lich.filter(p => String(p.id_tinh) === String(provId)) : DB.dia_diem_du_lich.slice(0, 40);
    const foods = provId ? DB.dac_san_am_thuc.filter(f => String(f.id_tinh) === String(provId)) : DB.dac_san_am_thuc.slice(0, 40);

    const placeBox = document.getElementById('itin-place-picker');
    const foodBox = document.getElementById('itin-food-picker');
    if (placeBox) {
        placeBox.innerHTML = places.length
            ? places.map(p => `<label class="flex items-center gap-2 text-xs py-1 cursor-pointer"><input type="checkbox" name="place_ids" value="${p.id_dia_diem}" ${placeSet.has(p.id_dia_diem) ? 'checked' : ''}><span>${esc(p.ten_dia_diem)}</span></label>`).join('')
            : '<span class="text-xs text-slate-400">Không có địa điểm cho tỉnh này.</span>';
    }
    if (foodBox) {
        foodBox.innerHTML = foods.length
            ? foods.map(f => `<label class="flex items-center gap-2 text-xs py-1 cursor-pointer"><input type="checkbox" name="food_ids" value="${f.id_mon_an}" ${foodSet.has(f.id_mon_an) ? 'checked' : ''}><span>${esc(f.ten_mon)}</span></label>`).join('')
            : '<span class="text-xs text-slate-400">Không có đặc sản cho tỉnh này.</span>';
    }
}

function openItineraryForm(id = null) {
    const item = id === null ? {} : (DB.sample_itineraries || []).find(x => x.id === id) || {};
    adminFormContext = { resourceKey: 'itineraries', id };
    const durations = ['1 ngày', '2 ngày 1 đêm', '3 ngày 2 đêm', '4 ngày trở lên'];
    const budgets = ['Dưới 2.000.000đ', '2.000.000 – 5.000.000đ', '5.000.000 – 10.000.000đ', 'Trên 10.000.000đ'];

    document.getElementById('admin-form-title').textContent = id === null ? 'Tạo lịch trình mẫu' : `Sửa lịch trình mẫu #${id}`;
    document.getElementById('admin-form').innerHTML = `
        <div class="full"><label for="af-title">Tiêu đề lịch trình <em>*</em></label>
            <input id="af-title" name="title" class="admin-input" required placeholder="VD: Khám phá Điện Biên 2 ngày 1 đêm" value="${esc(item.title || '')}"></div>
        <div><label for="af-id_tinh">Tỉnh / Thành phố</label>
            <select id="af-id_tinh" name="id_tinh" class="admin-select" onchange="renderItineraryPickers(this.value, [], [])">
                <option value="">-- Chọn tỉnh --</option>
                ${DB.tinh_thanh.map(p => `<option value="${p.id_tinh}" ${String(p.id_tinh) === String(item.id_tinh ?? '') ? 'selected' : ''}>${esc(p.ten_tinh)}</option>`).join('')}
            </select></div>
        <div><label for="af-duration">Thời gian <em>*</em></label>
            <select id="af-duration" name="duration" class="admin-select">
                ${durations.map(d => `<option ${d === item.duration ? 'selected' : ''}>${d}</option>`).join('')}
            </select></div>
        <div><label for="af-budget_label">Mức ngân sách <em>*</em></label>
            <select id="af-budget_label" name="budget_label" class="admin-select">
                ${budgets.map(b => `<option ${b === item.budget_label ? 'selected' : ''}>${b}</option>`).join('')}
            </select></div>
        <div><label for="af-estimated_cost">Chi phí ước tính (VNĐ)</label>
            <input id="af-estimated_cost" name="estimated_cost" type="number" min="0" step="50000" class="admin-input" placeholder="1500000" value="${esc(item.estimated_cost ?? 1500000)}"></div>
        <div class="full"><label for="af-interests">Chủ đề / Sở thích</label>
            <input id="af-interests" name="interests" class="admin-input" placeholder="VD: Di sản lịch sử, Ẩm thực đặc sản" value="${esc(item.interests || '')}"></div>
        <div class="full"><label for="af-description">Mô tả lịch trình</label>
            <textarea id="af-description" name="description" class="admin-textarea" placeholder="Tóm tắt hành trình...">${esc(item.description || '')}</textarea></div>
        <div><label>Chọn địa điểm trong lịch trình</label>
            <div id="itin-place-picker" class="border border-slate-200 rounded-lg p-2.5 bg-slate-50 max-h-40 overflow-y-auto"></div></div>
        <div><label>Chọn đặc sản nên thử</label>
            <div id="itin-food-picker" class="border border-slate-200 rounded-lg p-2.5 bg-slate-50 max-h-40 overflow-y-auto"></div></div>
        <div class="full"><label class="flex items-center gap-2 cursor-pointer text-sm">
            <input type="checkbox" name="is_featured" ${item.is_featured !== false ? 'checked' : ''}>
            <span>Hiển thị trong mục <strong>Gợi ý nổi bật</strong></span>
        </label></div>
        <p class="admin-form-error" id="admin-form-error" role="alert"></p>
        <div class="admin-form-actions">
            <button type="button" class="admin-btn ghost" onclick="closeAdminForm()">Huỷ</button>
            <button type="submit" class="admin-btn primary" id="admin-form-submit"><i class="fa-solid fa-floppy-disk"></i>Lưu</button>
        </div>`;

    renderItineraryPickers(item.id_tinh || '', item.place_ids || [], item.food_ids || []);
    document.getElementById('admin-form-modal').classList.remove('is-hidden');
}

async function deleteItinerary(id) {
    if (!confirm('Xoá lịch trình mẫu này?')) return;
    try {
        await apiFetch(`/api/admin/itineraries/${id}`, { method: 'DELETE' });
        showToast('Đã xoá lịch trình mẫu.', 'success');
        await reloadAfterChange();
    } catch (error) {
        showToast(error.message, 'error');
    }
}

/* ---------- Kiểm duyệt bình luận (duyệt, ẩn, xóa) ---------- */
async function renderCommentsAdmin(main) {
    const data = await apiFetch(`/api/admin/comments?status=${encodeURIComponent(adminState.commentStatus)}`);
    adminState.comments = data.comments || [];
    const typeLabels = { place: 'Địa điểm', food: 'Đặc sản', restaurant: 'Quán ăn', itinerary: 'Lịch trình' };
    const statusLabels = { pending: 'Chờ duyệt', approved: 'Đã duyệt', hidden: 'Đang ẩn' };
    const filters = [
        ['all', 'Tất cả'],
        ['pending', 'Chờ duyệt'],
        ['approved', 'Đã duyệt'],
        ['hidden', 'Đang ẩn']
    ];

    const body = adminState.comments.map(c => `<tr>
        <td class="text-slate-400">${c.id}</td>
        <td>
            <div class="flex items-center gap-2">
                ${c.avatar_url ? `<img src="${esc(c.avatar_url)}" alt="" class="comment-avatar">` : '<i class="fa-solid fa-circle-user text-sky-600"></i>'}
                <div>
                    <div class="font-semibold text-slate-800">${esc(c.display_name || c.username)}</div>
                    <div class="text-[11px] text-slate-400">@${esc(c.username)} · ${esc(c.created_at || '')}</div>
                </div>
            </div>
        </td>
        <td>
            <div class="text-xs font-semibold text-sky-700">${typeLabels[c.item_type] || c.item_type}</div>
            <div class="cell-clip text-xs text-slate-600" title="${esc(c.item_name || `#${c.item_id}`)}">${esc(c.item_name || `#${c.item_id}`)}</div>
        </td>
        <td><span class="comment-stars whitespace-nowrap">${renderStarsHtml(c.rating)}</span></td>
        <td><div style="max-width:280px;white-space:pre-line" class="text-xs text-slate-700">${esc(c.content)}</div></td>
        <td><span class="status-badge ${c.status}">${statusLabels[c.status] || c.status}</span></td>
        <td style="text-align:right;white-space:nowrap">
            ${c.status !== 'approved' ? `<button class="admin-btn success" onclick="updateCommentStatus(${c.id}, 'approved')"><i class="fa-solid fa-check"></i>Duyệt</button>` : ''}
            ${c.status !== 'hidden' ? `<button class="admin-btn ghost" onclick="updateCommentStatus(${c.id}, 'hidden')"><i class="fa-solid fa-eye-slash"></i>Ẩn</button>` : ''}
            <button class="admin-btn danger" onclick="deleteCommentAdmin(${c.id})"><i class="fa-solid fa-trash-can"></i></button>
        </td></tr>`).join('');

    main.innerHTML = `
        <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
            <h3 class="text-lg font-bold">Kiểm duyệt bình luận (${adminState.comments.length})</h3>
            <div class="flex flex-wrap gap-2">
                ${filters.map(([key, label]) => `<button type="button" class="quick-chip ${adminState.commentStatus === key ? 'is-active' : ''}" onclick="setCommentFilter('${key}')">${label}</button>`).join('')}
            </div>
        </div>
        <div class="admin-card overflow-hidden">
            <div class="overflow-x-auto"><table class="admin-table">
                <thead><tr><th>Mã</th><th>Thành viên</th><th>Nội dung đánh giá</th><th>Sao</th><th>Bình luận</th><th>Trạng thái</th><th style="text-align:right">Thao tác</th></tr></thead>
                <tbody>${body || '<tr><td colspan="7" class="text-center text-slate-400" style="padding:28px">Chưa có bình luận nào trong mục này.</td></tr>'}</tbody>
            </table></div>
        </div>`;
}

function setCommentFilter(status) {
    adminState.commentStatus = status;
    renderAdminTab();
}

async function updateCommentStatus(id, status) {
    try {
        const res = await apiFetch(`/api/admin/comments/${id}/status`, {
            method: 'PATCH',
            body: JSON.stringify({ status })
        });
        showToast(res.message || 'Đã cập nhật trạng thái bình luận.', 'success');
        await reloadAfterChange();
    } catch (error) {
        showToast(error.message, 'error');
    }
}

async function deleteCommentAdmin(id) {
    if (!confirm('Xoá vĩnh viễn bình luận này?')) return;
    try {
        await apiFetch(`/api/admin/comments/${id}`, { method: 'DELETE' });
        showToast('Đã xoá bình luận.', 'success');
        await reloadAfterChange();
    } catch (error) {
        showToast(error.message, 'error');
    }
}
