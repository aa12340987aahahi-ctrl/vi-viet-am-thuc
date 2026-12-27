/* Yêu thích, Lịch trình đã lưu (SQLite) & Bình luận đánh giá */

const USER_KEY = 'vi-viet-user';
const TOKEN_KEY = 'vi-viet-token';

function getAuthToken() {
    return sessionStorage.getItem(TOKEN_KEY);
}

function clearSession() {
    sessionStorage.removeItem(USER_KEY);
    sessionStorage.removeItem(TOKEN_KEY);
    favoriteKeys.clear();
    savedItineraries = [];
}

function showToast(message, kind = '') {
    let wrap = document.getElementById('app-toast-wrap');
    if (!wrap) {
        wrap = document.createElement('div');
        wrap.id = 'app-toast-wrap';
        wrap.className = 'app-toast-wrap';
        document.body.appendChild(wrap);
    }
    const toast = document.createElement('div');
    toast.className = `app-toast ${kind}`;
    toast.textContent = message;
    wrap.appendChild(toast);
    setTimeout(() => toast.remove(), 3400);
}

async function apiFetch(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    const token = getAuthToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    let response;
    try {
        response = await fetch(path, { ...options, headers });
    } catch (error) {
        throw new Error('Không thể kết nối máy chủ.');
    }
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 && token) {
        clearSession();
        window.updateMainHeaderAuth?.();
        showToast('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.', 'error');
    }
    if (!response.ok) throw new Error(data.error || 'Yêu cầu không thành công.');
    return data;
}

/* ---------------- Yêu thích ---------------- */
const favoriteKeys = new Map();
const FAV_META = {
    place: { label: 'Địa danh', icon: 'fa-mountain-sun' },
    food: { label: 'Món ăn', icon: 'fa-bowl-rice' },
    restaurant: { label: 'Quán ăn', icon: 'fa-store' },
    itinerary: { label: 'Lịch trình', icon: 'fa-route' }
};
let favoriteTab = 'place';
let savedItineraries = [];

function favKey(type, id) { return `${type}:${id}`; }
function isFavorite(type, id) { return favoriteKeys.has(favKey(type, id)); }

function favoriteButton(type, id, extraClass = '') {
    const active = isFavorite(type, id);
    return `<button type="button" class="fav-btn ${extraClass} ${active ? 'is-active' : ''}" data-fav-type="${type}" data-fav-id="${id}"
        aria-pressed="${active}" aria-label="Lưu vào yêu thích" title="${active ? 'Bỏ khỏi yêu thích' : 'Lưu vào yêu thích'}"
        onclick="event.stopPropagation(); toggleFavorite('${type}', ${id})"><i class="${active ? 'fa-solid' : 'fa-regular'} fa-heart"></i></button>`;
}

function refreshFavoriteButtons() {
    document.querySelectorAll('[data-fav-type]').forEach(btn => {
        const active = isFavorite(btn.dataset.favType, Number(btn.dataset.favId));
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active);
        btn.title = active ? 'Bỏ khỏi yêu thích' : 'Lưu vào yêu thích';
        const icon = btn.querySelector('i');
        if (icon) icon.className = `${active ? 'fa-solid' : 'fa-regular'} fa-heart`;
    });
    const aggregateCount = favoriteKeys.size + savedItineraries.length;
    const menu = document.getElementById('main-favorites');
    if (menu) {
        menu.innerHTML = `<i class="fa-solid fa-heart"></i>Yêu thích${aggregateCount ? `<span class="fav-count">${aggregateCount}</span>` : ''}`;
    }
    const fabCount = document.getElementById('favorites-fab-count');
    if (fabCount) {
        fabCount.textContent = aggregateCount;
        fabCount.hidden = aggregateCount === 0;
    }
    if (document.getElementById('fav-view')) renderFavoritesView();
}

async function loadFavorites() {
    favoriteKeys.clear();
    savedItineraries = [];
    if (getAuthToken()) {
        try {
            const [favData, tripData] = await Promise.all([
                apiFetch('/api/favorites'),
                apiFetch('/api/saved-itineraries')
            ]);
            (favData.favorites || []).forEach(f => favoriteKeys.set(favKey(f.item_type, f.item_id), f.created_at));
            savedItineraries = Array.isArray(tripData.itineraries) ? tripData.itineraries : [];
        } catch (error) { /* phiên hết hạn đã được xử lý */ }
    }
    refreshFavoriteButtons();
}

async function toggleFavorite(type, id) {
    if (!getAuthToken()) {
        showToast('Hãy đăng nhập để lưu mục yêu thích.');
        openAuthModal('login');
        return;
    }
    const key = favKey(type, id);
    const wasActive = favoriteKeys.has(key);
    if (wasActive) favoriteKeys.delete(key); else favoriteKeys.set(key, new Date().toISOString());
    refreshFavoriteButtons();
    try {
        if (wasActive) await apiFetch(`/api/favorites/${type}/${id}`, { method: 'DELETE' });
        else await apiFetch('/api/favorites', { method: 'POST', body: JSON.stringify({ item_type: type, item_id: id }) });
        showToast(wasActive ? 'Đã bỏ khỏi yêu thích.' : 'Đã lưu vào yêu thích ❤', wasActive ? '' : 'success');
    } catch (error) {
        if (wasActive) favoriteKeys.set(key, new Date().toISOString()); else favoriteKeys.delete(key);
        refreshFavoriteButtons();
        if (getAuthToken()) showToast(error.message, 'error');
    }
}

function setModalFavorite(type, id) {
    const holder = document.getElementById('modal-fav-holder');
    if (holder) holder.innerHTML = favoriteButton(type, id, 'inline');
}
function hideModalFavorite() {
    const holder = document.getElementById('modal-fav-holder');
    if (holder) holder.innerHTML = '';
}

function getFavoriteEntries(type) {
    if (type === 'itinerary') return savedItineraries;
    const lookups = {
        place: { list: () => DB.dia_diem_du_lich, pk: 'id_dia_diem' },
        food: { list: () => DB.dac_san_am_thuc, pk: 'id_mon_an' },
        restaurant: { list: () => DB.quan_an, pk: 'id_quan_an' }
    }[type];
    return [...favoriteKeys.entries()].filter(([key]) => key.startsWith(type + ':'))
        .sort((a, b) => String(b[1]).localeCompare(String(a[1])))
        .map(([key]) => lookups.list().find(item => item[lookups.pk] === Number(key.split(':')[1])))
        .filter(Boolean);
}

function openFavorites() {
    if (!getAuthToken()) {
        showToast('Hãy đăng nhập để xem danh sách yêu thích.');
        openAuthModal('login');
        return;
    }
    document.getElementById('main-account-menu')?.classList.add('is-hidden');
    tripDetailReturnState = null;
    const firstFilled = ['place', 'food', 'restaurant', 'itinerary'].find(t => getFavoriteEntries(t).length);
    if (!getFavoriteEntries(favoriteTab).length && firstFilled) favoriteTab = firstFilled;
    renderFavoritesView();
    document.getElementById('detail-modal').classList.remove('hidden');
}

function setFavoriteTab(type) { favoriteTab = type; renderFavoritesView(); }

function renderFavoriteRow(type, item) {
    if (type === 'itinerary') {
        return `<div class="saved-itinerary-card">
            <strong>${esc(item.title)}</strong>
            <small>${esc(item.duration || '')} · ${esc(item.budget || '')}${item.interests ? ` · ${esc(item.interests)}` : ''}</small>
            <div class="saved-itinerary-actions">
                <button type="button" class="saved-itinerary-detail" onclick="openSavedItinerary('${esc(item.id)}')"><i class="fa-solid fa-route"></i> Xem lịch trình</button>
                <button type="button" class="fav-remove" onclick="removeSavedItinerary('${esc(item.id)}')" aria-label="Xóa lịch trình"><i class="fa-solid fa-trash-can"></i></button>
            </div>
        </div>`;
    }
    if (type === 'place') {
        return favRowHtml(type, item.id_dia_diem, item.ten_dia_diem, resolveImageUrl(item.link_anh, item.ten_dia_diem),
            `${getProvinceName(item.id_tinh)} · ${item.nhom_phong_cach || 'Địa danh du lịch'}`,
            `<button type="button" class="fav-link" onclick="openPlaceModal(${item.id_dia_diem}, true)"><i class="fa-solid fa-circle-info"></i>Chi tiết</button>`);
    }
    if (type === 'food') {
        return favRowHtml(type, item.id_mon_an, item.ten_mon, resolveImageUrl(item.link_anh, item.ten_mon),
            `${getProvinceName(item.id_tinh)} · ${item.gia_tham_khao || 'Liên hệ'}`,
            `<button type="button" class="fav-link" onclick="openFoodModal(${item.id_mon_an}, true)"><i class="fa-solid fa-store"></i>Quán ăn</button>`);
    }
    return favRowHtml(type, item.id_quan_an, item.ten_quan, resolveImageUrl(item.link_anh, item.ten_quan),
        item.dia_chi_cu_the || 'Đang cập nhật địa chỉ',
        `<button type="button" class="fav-link" onclick="openRestaurantModal(${item.id_quan_an}, true)"><i class="fa-solid fa-circle-info"></i>Chi tiết</button>`);
}

function favRowHtml(type, id, name, img, sub, openAction) {
    return `<div class="fav-item">
        <img src="${esc(img)}" alt="" onerror="this.src='https://placehold.co/128x128/dbeafe/0066cc?text=%E2%99%A5'">
        <div class="fav-meta"><strong>${esc(name)}</strong><small title="${esc(sub)}">${esc(sub)}</small></div>
        <div class="fav-actions">${openAction}
            <button type="button" class="fav-remove" onclick="removeFavoriteFromList('${type}', ${id})" aria-label="Bỏ yêu thích" title="Bỏ yêu thích"><i class="fa-solid fa-trash-can"></i></button>
        </div>
    </div>`;
}

function renderFavoritesView() {
    hideModalFavorite();
    document.getElementById('modal-title').textContent = 'Yêu thích của bạn';
    const tabs = Object.entries(FAV_META).map(([type, meta]) =>
        `<button type="button" class="fav-tab ${type === favoriteTab ? 'is-active' : ''}" onclick="setFavoriteTab('${type}')">
            <i class="fa-solid ${meta.icon} mr-1"></i>${meta.label} (${getFavoriteEntries(type).length})</button>`).join('');
    const entries = getFavoriteEntries(favoriteTab);
    const body = entries.length
        ? `<div class="space-y-2">${entries.map(item => renderFavoriteRow(favoriteTab, item)).join('')}</div>`
        : `<div class="text-center py-10 text-slate-400"><i class="fa-regular fa-heart text-3xl mb-3 block"></i>
            Chưa có ${FAV_META[favoriteTab].label.toLowerCase()} nào. Bấm biểu tượng trái tim trên thẻ hoặc Lưu lịch trình nhé!</div>`;
    document.getElementById('modal-body').innerHTML = `<div id="fav-view"><div class="fav-tabs">${tabs}</div>${body}</div>`;
}

function removeFavoriteFromList(type, id) {
    return toggleFavorite(type, id);
}

window.afterModalRestore = function () {
    hideModalFavorite();
    if (document.getElementById('fav-view')) renderFavoritesView();
};

/* Đồng bộ phiên đăng nhập với server */
async function syncSession() {
    if (!getAuthToken()) {
        if (sessionStorage.getItem(USER_KEY)) { clearSession(); window.updateMainHeaderAuth?.(); }
        return;
    }
    try {
        const data = await apiFetch('/api/auth/me');
        sessionStorage.setItem(USER_KEY, JSON.stringify(data.user));
        window.updateMainHeaderAuth?.();
    } catch (error) { /* đã xử lý */ }
}

let lastAuthUserId = null;
window.onAuthStateChanged = function (user) {
    const id = user ? user.id : null;
    if (id === lastAuthUserId) return;
    lastAuthUserId = id;
    loadFavorites();
};

/* ---------------- Lịch trình yêu thích (SQLite) ---------------- */
let currentTripSuggestion = null;

async function saveTripPayload(payload, triggerBtn) {
    if (!getAuthToken()) {
        showToast('Hãy đăng nhập để lưu lịch trình.');
        openAuthModal('login');
        return;
    }
    try {
        const res = await apiFetch('/api/saved-itineraries', {
            method: 'POST',
            body: JSON.stringify(payload)
        });
        if (res.duplicate) {
            showToast('Lịch trình này đã có trong mục Yêu thích.', 'success');
        } else {
            if (res.itinerary) savedItineraries.unshift(res.itinerary);
            refreshFavoriteButtons();
            showToast('Đã lưu lịch trình vào tài khoản.', 'success');
        }
        if (triggerBtn) {
            triggerBtn.classList.add('is-saved');
            triggerBtn.innerHTML = '<i class="fa-solid fa-check"></i>Đã lưu lịch trình';
        }
    } catch (error) {
        showToast(error.message || 'Không thể lưu lịch trình.', 'error');
    }
}

async function saveCurrentTripSuggestion(btn) {
    if (!currentTripSuggestion) return;
    const targetBtn = btn || document.getElementById('btn-save-trip');
    await saveTripPayload(currentTripSuggestion, targetBtn);
}

async function saveSampleItinerary(sampleId, btn) {
    const sample = (DB.sample_itineraries || []).find(s => s.id === sampleId);
    if (!sample) return;
    const places = (sample.place_ids || [])
        .map(id => DB.dia_diem_du_lich.find(p => p.id_dia_diem === id))
        .filter(Boolean)
        .map(p => ({ id: p.id_dia_diem, name: p.ten_dia_diem, province: getProvinceName(p.id_tinh), style: p.nhom_phong_cach || 'Địa danh du lịch' }));
    const foods = (sample.food_ids || [])
        .map(id => DB.dac_san_am_thuc.find(f => f.id_mon_an === id))
        .filter(Boolean)
        .map(f => ({ id: f.id_mon_an, name: f.ten_mon }));
    await saveTripPayload({
        signature: `sample:${sample.id}`,
        title: sample.title,
        provinceNames: sample.id_tinh ? getProvinceName(sample.id_tinh) : 'Miền Bắc',
        duration: sample.duration,
        budget: sample.budget_label,
        interests: sample.interests || 'Lịch trình mẫu',
        description: sample.description || '',
        places,
        foods
    }, btn);
}

async function removeSavedItinerary(id) {
    try {
        await apiFetch(`/api/saved-itineraries/${id}`, { method: 'DELETE' });
        savedItineraries = savedItineraries.filter(item => String(item.id) !== String(id));
        refreshFavoriteButtons();
        showToast('Đã xóa lịch trình đã lưu.');
    } catch (error) {
        showToast(error.message || 'Không thể xóa lịch trình.', 'error');
    }
}

function openSavedItinerary(id) {
    const trip = savedItineraries.find(item => String(item.id) === String(id));
    if (!trip) return;
    tripDetailReturnState = {
        title: document.getElementById('modal-title').textContent,
        body: document.getElementById('modal-body').innerHTML
    };
    const placeHtml = (trip.places || []).map((p, index) => `
        <div class="quiz-result-place">
            <span class="quiz-result-day">${index + 1}</span>
            <div>
                <strong>${esc(p.name)}</strong>
                <small>${esc(p.province || '')} · ${esc(p.style || 'Địa danh du lịch')}</small>
                ${p.id ? `<button type="button" class="quiz-result-link" onclick="openPlaceModal(${p.id}, true)"><i class="fa-solid fa-location-dot"></i> Xem địa điểm</button>` : ''}
            </div>
        </div>`).join('');
    const foodHtml = (trip.foods || []).map(f => `<button type="button" class="quiz-result-food" onclick="openFoodModal(${f.id}, true)"><i class="fa-solid fa-bowl-rice"></i>${esc(f.name)}</button>`).join('');
    document.getElementById('modal-title').textContent = trip.title;
    document.getElementById('modal-body').innerHTML = `
        <div class="quiz-result-summary">
            <div><i class="fa-regular fa-calendar"></i><span><small>Thời gian</small><strong>${esc(trip.duration || 'Linh hoạt')}</strong></span></div>
            <div><i class="fa-solid fa-wallet"></i><span><small>Ngân sách</small><strong>${esc(trip.budget || 'Tham khảo')}</strong></span></div>
            <div><i class="fa-solid fa-heart"></i><span><small>Trải nghiệm</small><strong>${esc(trip.interests || 'Tổng hợp')}</strong></span></div>
        </div>
        ${trip.description ? `<p class="text-xs text-slate-600 mb-3">${esc(trip.description)}</p>` : ''}
        <div class="quiz-result-section"><h4><i class="fa-solid fa-route"></i> Địa danh đề xuất</h4><div class="quiz-result-list">${placeHtml || '<p class="quiz-empty">Chưa có địa điểm.</p>'}</div></div>
        ${foodHtml ? `<div class="quiz-result-section"><h4><i class="fa-solid fa-bowl-rice"></i> Đặc sản nên thử</h4><div class="quiz-result-tags">${foodHtml}</div></div>` : ''}`;
}

/* ---------------- Bình luận & Đánh giá (Thành viên) ---------------- */
let selectedReviewRating = 5;

function renderStarsHtml(rating) {
    const r = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
    return Array.from({ length: 5 }, (_, i) => `<i class="${i < r ? 'fa-solid' : 'fa-regular'} fa-star"></i>`).join('');
}

function getRatingBadge(type, id) {
    const summary = DB.rating_summary?.[`${type}:${id}`];
    if (!summary || !summary.count) return '';
    return `<span class="inline-flex items-center gap-1 text-[11px] font-bold text-amber-500 bg-amber-50 px-2 py-0.5 rounded-full">
        <i class="fa-solid fa-star"></i>${summary.avg} <span class="text-slate-400 font-normal">(${summary.count})</span>
    </span>`;
}

function commentsSectionHtml(type, id) {
    selectedReviewRating = 5;
    const isLoggedIn = Boolean(getAuthToken());
    const formHtml = isLoggedIn ? `
        <form class="review-form" onsubmit="submitComment(event, '${type}', ${id})">
            <div class="flex items-center justify-between flex-wrap gap-2 mb-2">
                <span class="text-xs font-bold text-slate-700">Đánh giá của bạn:</span>
                <div class="star-picker" id="review-star-picker">
                    ${[1, 2, 3, 4, 5].map(n => `<button type="button" class="is-on" data-star="${n}" onclick="selectReviewRating(${n})" aria-label="${n} sao"><i class="fa-solid fa-star"></i></button>`).join('')}
                </div>
            </div>
            <textarea id="review-content" class="review-textarea" placeholder="Chia sẻ cảm nhận thực tế về trải nghiệm, giá cả, hương vị..." maxlength="1000" required></textarea>
            <div class="flex items-center justify-between gap-2 mt-2">
                <span class="text-[11px] text-slate-500">Bình luận của thành viên sẽ được quản trị viên kiểm duyệt.</span>
                <button type="submit" id="review-submit-btn" class="admin-btn primary"><i class="fa-solid fa-paper-plane"></i>Gửi đánh giá</button>
            </div>
        </form>` : `
        <div class="review-form flex items-center justify-between gap-3 flex-wrap">
            <span class="text-xs text-slate-600"><i class="fa-solid fa-lock text-sky-600 mr-1.5"></i>Đăng nhập tài khoản thành viên để bình luận & đánh giá sao.</span>
            <button type="button" class="admin-btn primary" onclick="openAuthModal('login')"><i class="fa-solid fa-right-to-bracket"></i>Đăng nhập</button>
        </div>`;

    return `
        <div class="review-section" id="review-section" data-item-type="${type}" data-item-id="${id}">
            <div class="review-header">
                <h4><i class="fa-solid fa-comments text-sky-600"></i>Bình luận & Đánh giá <span id="review-count-label" class="text-xs font-normal text-slate-400"></span></h4>
            </div>
            ${formHtml}
            <div id="review-list" class="review-list">
                <p class="text-xs text-slate-400">Đang tải bình luận...</p>
            </div>
        </div>`;
}

function selectReviewRating(stars) {
    selectedReviewRating = stars;
    document.querySelectorAll('#review-star-picker button').forEach(btn => {
        btn.classList.toggle('is-on', Number(btn.dataset.star) <= stars);
    });
}

async function loadComments(type, id) {
    const listEl = document.getElementById('review-list');
    const countEl = document.getElementById('review-count-label');
    if (!listEl) return;
    try {
        const headers = {};
        const token = getAuthToken();
        if (token) headers.Authorization = `Bearer ${token}`;
        const res = await fetch(`/api/comments?item_type=${encodeURIComponent(type)}&item_id=${encodeURIComponent(id)}`, { headers });
        const data = await res.json();
        const comments = data.comments || [];
        if (countEl) countEl.textContent = comments.length ? `(${comments.length})` : '';
        if (!comments.length) {
            listEl.innerHTML = '<p class="text-xs text-slate-400 italic">Chưa có bình luận nào. Hãy là người đầu tiên chia sẻ trải nghiệm!</p>';
            return;
        }
        listEl.innerHTML = comments.map(c => {
            const authorName = c.display_name || c.username;
            const avatarHtml = c.avatar_url
                ? `<img src="${esc(c.avatar_url)}" alt="" class="comment-avatar">`
                : '<i class="fa-solid fa-circle-user text-sky-600 text-base"></i>';
            return `
            <div class="comment-item ${c.status === 'pending' ? 'is-pending' : ''}">
                <div class="comment-top">
                    <span class="comment-author">
                        <a href="#user-${c.user_id}" class="comment-author-link" onclick="event.preventDefault(); openUserProfile(${c.user_id}, true)" title="Xem trang cá nhân của ${esc(authorName)}">
                            ${avatarHtml}
                            <span>${esc(authorName)}</span>
                        </a>
                        ${c.status === 'pending' ? '<span class="status-badge pending">Chờ duyệt</span>' : ''}
                    </span>
                    <span class="comment-stars">${renderStarsHtml(c.rating)}</span>
                </div>
                <div class="comment-content">${esc(c.content)}</div>
                <div class="comment-time">${esc(c.created_at || '')}</div>
            </div>`;
        }).join('');
    } catch (error) {
        listEl.innerHTML = '<p class="text-xs text-rose-500">Không tải được danh sách bình luận.</p>';
    }
}

async function submitComment(event, type, id) {
    event.preventDefault();
    const textarea = document.getElementById('review-content');
    const btn = document.getElementById('review-submit-btn');
    const content = textarea ? textarea.value.trim() : '';
    if (content.length < 3) {
        showToast('Vui lòng nhập ít nhất 3 ký tự.', 'error');
        return;
    }
    if (btn) btn.disabled = true;
    try {
        const res = await apiFetch('/api/comments', {
            method: 'POST',
            body: JSON.stringify({ item_type: type, item_id: id, rating: selectedReviewRating, content })
        });
        if (textarea) textarea.value = '';
        showToast(res.message || 'Đã gửi bình luận.', 'success');
        await loadComments(type, id);
        if (res.comment?.status === 'approved') await loadDatabase();
    } catch (error) {
        showToast(error.message || 'Không thể gửi bình luận.', 'error');
    } finally {
        if (btn) btn.disabled = false;
    }
}

/* ---------------- Trang cá nhân: Ảnh bìa, Ảnh đại diện, Tên hiển thị & Ghi chú ---------------- */
let profileDraftAvatar = undefined; // undefined = không đổi, null = xóa ảnh, string = data URL mới
let profileDraftCover = undefined;  // undefined = không đổi, null = xóa ảnh bìa, string = data URL mới
let profileEditOpen = false;
let profileStatsCache = null;

function getCurrentProfileUser() {
    try { return JSON.parse(sessionStorage.getItem(USER_KEY) || 'null'); }
    catch (e) { return null; }
}

async function openProfile(startEditing = false, fromNested = false) {
    if (!getAuthToken()) {
        showToast('Hãy đăng nhập để xem trang cá nhân.');
        openAuthModal('login');
        return;
    }
    document.getElementById('main-account-menu')?.classList.add('is-hidden');
    if (fromNested && typeof pushModalHistory === 'function') {
        pushModalHistory(true);
    } else {
        tripDetailReturnState = null;
    }
    profileEditOpen = Boolean(startEditing);
    profileDraftAvatar = undefined;
    profileDraftCover = undefined;
    hideModalFavorite();

    renderProfileModal(null);
    document.getElementById('detail-modal').classList.remove('hidden');

    try {
        const [meData, stats] = await Promise.all([
            apiFetch('/api/auth/me'),
            apiFetch('/api/auth/profile-stats')
        ]);
        if (meData?.user) {
            sessionStorage.setItem(USER_KEY, JSON.stringify(meData.user));
            window.updateMainHeaderAuth?.();
        }
        profileStatsCache = stats;
        renderProfileModal(stats);
    } catch (error) {
        /* lỗi đã được thông báo bởi apiFetch */
    }
}

function openCommentTarget(itemType, itemId) {
    if (itemType === 'place') return openPlaceModal(itemId, true);
    if (itemType === 'food') return openFoodModal(itemId, true);
    if (itemType === 'restaurant') return openRestaurantModal(itemId, true);
    if (itemType === 'itinerary') return openSampleItineraryModal(itemId, true);
}

function copyUserProfileLink(userId) {
    const url = `${location.origin}${location.pathname}#user-${userId}`;
    if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(url).then(() => showToast('Đã sao chép đường dẫn trang cá nhân!', 'success')).catch(() => showToast(url));
    } else {
        showToast(url);
    }
}

async function openUserProfile(userId, fromNested = false) {
    const me = getCurrentProfileUser();
    if (me && Number(me.id) === Number(userId) && getAuthToken()) {
        return openProfile(false, fromNested);
    }

    if (fromNested && typeof pushModalHistory === 'function') {
        pushModalHistory(true);
    } else {
        tripDetailReturnState = null;
    }
    hideModalFavorite();
    document.getElementById('modal-title').textContent = 'Trang cá nhân';
    document.getElementById('modal-body').innerHTML = '<p class="text-sm text-slate-400 py-8 text-center">Đang tải trang cá nhân...</p>';
    document.getElementById('detail-modal').classList.remove('hidden');

    try {
        const res = await fetch(`/api/users/${encodeURIComponent(userId)}/profile`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Không tìm thấy trang cá nhân.');

        const u = data.user;
        const st = data.stats || { favoritesCount: 0, itinerariesCount: 0, commentsCount: 0 };
        const shownName = u.display_name || u.username;
        const avatarInner = u.avatar_url
            ? `<img src="${esc(u.avatar_url)}" alt="${esc(shownName)}">`
            : '<i class="fa-solid fa-user"></i>';
        const bioText = (u.bio || '').trim();
        const typeLabels = { place: 'Địa điểm', food: 'Đặc sản', restaurant: 'Quán ăn', itinerary: 'Lịch trình' };

        const reviewsHtml = data.recentComments?.length
            ? `<div class="mt-4">
                <h4 class="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2"><i class="fa-solid fa-comments text-[#0066CC] mr-1"></i>Đánh giá của ${esc(shownName)} (${data.recentComments.length})</h4>
                <div class="space-y-2">${data.recentComments.map(c => `
                    <div class="comment-item">
                        <div class="comment-top">
                            <button type="button" class="text-xs font-bold text-[#0066CC] hover:underline text-left bg-transparent border-0 p-0 cursor-pointer" onclick="openCommentTarget('${c.item_type}', ${c.item_id})">
                                ${typeLabels[c.item_type] || ''}: ${esc(c.item_name || `#${c.item_id}`)} →
                            </button>
                            <span class="comment-stars">${renderStarsHtml(c.rating)}</span>
                        </div>
                        <div class="comment-content">${esc(c.content)}</div>
                        <div class="comment-time">${esc(c.created_at || '')}</div>
                    </div>`).join('')}</div>
              </div>`
            : '<p class="text-xs text-slate-400 italic mt-4">Người dùng này chưa có đánh giá công khai nào.</p>';

        document.getElementById('modal-title').textContent = `Trang cá nhân – ${shownName}`;
        document.getElementById('modal-body').innerHTML = `
            <div id="public-profile-view">
                <div class="profile-cover ${u.cover_url ? 'has-cover' : ''}">
                    ${u.cover_url ? `<img src="${esc(u.cover_url)}" alt="Ảnh bìa" class="profile-cover-img">` : ''}
                </div>
                <div class="profile-top-row">
                    <div class="profile-identity">
                        <div class="profile-avatar-box" style="cursor:default">${avatarInner}</div>
                        <div class="profile-name-wrap">
                            <h4 class="profile-display-name">${esc(shownName)}</h4>
                            <div class="profile-handle">
                                <span>@${esc(u.username)}</span>
                                <span>•</span>
                                <span class="role-badge ${esc(u.role || 'User')}">${esc(u.role || 'User')}</span>
                            </div>
                        </div>
                    </div>
                    <button type="button" class="admin-btn ghost" onclick="copyUserProfileLink(${u.id})">
                        <i class="fa-solid fa-link text-[#0066CC]"></i>Sao chép link
                    </button>
                </div>

                <div class="profile-bio-card">
                    <div class="profile-bio-label"><i class="fa-solid fa-note-sticky"></i> Ghi chú cá nhân</div>
                    ${bioText
                        ? `<p class="profile-bio-text">${esc(bioText)}</p>`
                        : `<p class="profile-bio-empty">Người dùng này chưa thêm ghi chú cá nhân.</p>`}
                </div>

                <div class="profile-stats-grid">
                    <div class="profile-stat-box"><b>${st.favoritesCount}</b><span>Mục yêu thích</span></div>
                    <div class="profile-stat-box"><b>${st.itinerariesCount}</b><span>Lịch trình đã lưu</span></div>
                    <div class="profile-stat-box"><b>${st.commentsCount}</b><span>Đánh giá công khai</span></div>
                </div>
                ${reviewsHtml}
            </div>`;
    } catch (error) {
        document.getElementById('modal-body').innerHTML = `<p class="text-sm text-rose-600 py-8 text-center">${esc(error.message)}</p>`;
    }
}

function toggleProfileEdit(open) {
    profileEditOpen = open;
    profileDraftAvatar = undefined;
    profileDraftCover = undefined;
    renderProfileModal(profileStatsCache);
}

function triggerAvatarPicker() {
    if (!profileEditOpen) {
        profileEditOpen = true;
        renderProfileModal(profileStatsCache);
    }
    setTimeout(() => document.getElementById('profile-avatar-input')?.click(), 30);
}

function triggerCoverPicker() {
    if (!profileEditOpen) {
        profileEditOpen = true;
        renderProfileModal(profileStatsCache);
    }
    setTimeout(() => document.getElementById('profile-cover-input')?.click(), 30);
}

function compressCroppedImage(file, targetW, targetH, quality = 0.85) {
    return new Promise((resolve, reject) => {
        if (!file || !/^image\/(jpeg|jpg|png|webp|gif)$/i.test(file.type)) {
            reject(new Error('Vui lòng chọn tệp ảnh JPG, PNG, WEBP hoặc GIF.'));
            return;
        }
        if (file.size > 12 * 1024 * 1024) {
            reject(new Error('Ảnh gốc quá lớn (tối đa 12MB).'));
            return;
        }
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Không đọc được tệp ảnh.'));
        reader.onload = () => {
            const img = new Image();
            img.onerror = () => reject(new Error('Tệp ảnh bị lỗi hoặc không hợp lệ.'));
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = targetW;
                canvas.height = targetH;
                const ctx = canvas.getContext('2d');
                const targetRatio = targetW / targetH;
                const srcRatio = img.width / img.height;
                let sx = 0, sy = 0, sw = img.width, sh = img.height;
                if (srcRatio > targetRatio) {
                    sw = img.height * targetRatio;
                    sx = (img.width - sw) / 2;
                } else {
                    sh = img.width / targetRatio;
                    sy = (img.height - sh) / 2;
                }
                ctx.fillStyle = '#072742';
                ctx.fillRect(0, 0, targetW, targetH);
                ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);
                resolve(canvas.toDataURL('image/jpeg', quality));
            };
            img.src = reader.result;
        };
        reader.readAsDataURL(file);
    });
}

async function handleAvatarFileChange(input) {
    const file = input.files?.[0];
    if (!file) return;
    try {
        const dataUrl = await compressCroppedImage(file, 256, 256, 0.85);
        profileDraftAvatar = dataUrl;
        const preview = document.getElementById('profile-avatar-preview');
        const bigAvatar = document.getElementById('profile-big-avatar');
        if (preview) preview.innerHTML = `<img src="${dataUrl}" alt="Xem trước ảnh đại diện">`;
        if (bigAvatar) {
            bigAvatar.innerHTML = `<img src="${dataUrl}" alt="Ảnh đại diện"><span class="profile-avatar-cam"><i class="fa-solid fa-camera"></i></span>`;
        }
        const removeBtn = document.getElementById('profile-remove-avatar-btn');
        if (removeBtn) removeBtn.hidden = false;
        showToast('Đã chọn ảnh đại diện mới. Bấm "Lưu hồ sơ" để áp dụng.', 'success');
    } catch (error) {
        showToast(error.message, 'error');
    }
}

async function handleCoverFileChange(input) {
    const file = input.files?.[0];
    if (!file) return;
    try {
        const dataUrl = await compressCroppedImage(file, 960, 320, 0.84);
        profileDraftCover = dataUrl;
        const preview = document.getElementById('profile-cover-preview');
        const coverBox = document.getElementById('profile-cover-box');
        if (preview) preview.innerHTML = `<img src="${dataUrl}" alt="Xem trước ảnh bìa">`;
        if (coverBox) {
            coverBox.classList.add('has-cover');
            coverBox.innerHTML = `<img src="${dataUrl}" alt="Ảnh bìa" class="profile-cover-img">
                <button type="button" class="profile-cover-btn" onclick="triggerCoverPicker()"><i class="fa-solid fa-image"></i> Đổi ảnh bìa</button>`;
        }
        const removeBtn = document.getElementById('profile-remove-cover-btn');
        if (removeBtn) removeBtn.hidden = false;
        showToast('Đã chọn ảnh bìa mới. Bấm "Lưu hồ sơ" để áp dụng.', 'success');
    } catch (error) {
        showToast(error.message, 'error');
    }
}

function clearDraftAvatar() {
    profileDraftAvatar = null;
    const preview = document.getElementById('profile-avatar-preview');
    const bigAvatar = document.getElementById('profile-big-avatar');
    if (preview) preview.innerHTML = '<i class="fa-solid fa-user"></i>';
    if (bigAvatar) {
        bigAvatar.innerHTML = '<i class="fa-solid fa-user"></i><span class="profile-avatar-cam"><i class="fa-solid fa-camera"></i></span>';
    }
    const input = document.getElementById('profile-avatar-input');
    if (input) input.value = '';
    const removeBtn = document.getElementById('profile-remove-avatar-btn');
    if (removeBtn) removeBtn.hidden = true;
}

function clearDraftCover() {
    profileDraftCover = null;
    const preview = document.getElementById('profile-cover-preview');
    const coverBox = document.getElementById('profile-cover-box');
    if (preview) preview.innerHTML = '<span>Nền xanh mặc định</span>';
    if (coverBox) {
        coverBox.classList.remove('has-cover');
        coverBox.innerHTML = `<button type="button" class="profile-cover-btn" onclick="triggerCoverPicker()"><i class="fa-solid fa-image"></i> Đổi ảnh bìa</button>`;
    }
    const input = document.getElementById('profile-cover-input');
    if (input) input.value = '';
    const removeBtn = document.getElementById('profile-remove-cover-btn');
    if (removeBtn) removeBtn.hidden = true;
}

function updateBioCounter(el) {
    const counter = document.getElementById('profile-bio-counter');
    if (counter) counter.textContent = `${el.value.length}/300`;
}

async function saveProfileForm(event) {
    event.preventDefault();
    const displayName = document.getElementById('profile-display-name')?.value.trim() ?? '';
    const bio = document.getElementById('profile-bio-input')?.value.trim() ?? '';
    const submitBtn = document.getElementById('profile-save-btn');
    const payload = { display_name: displayName, bio };
    if (profileDraftAvatar !== undefined) payload.avatar_url = profileDraftAvatar;
    if (profileDraftCover !== undefined) payload.cover_url = profileDraftCover;

    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang lưu...';
    }
    try {
        const res = await apiFetch('/api/auth/profile', {
            method: 'PUT',
            body: JSON.stringify(payload)
        });
        sessionStorage.setItem(USER_KEY, JSON.stringify(res.user));
        profileDraftAvatar = undefined;
        profileDraftCover = undefined;
        profileEditOpen = false;
        window.updateMainHeaderAuth?.();
        renderProfileModal(profileStatsCache);
        showToast(res.message || 'Đã cập nhật hồ sơ cá nhân.', 'success');
    } catch (error) {
        showToast(error.message || 'Không thể lưu hồ sơ.', 'error');
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Lưu hồ sơ';
        }
    }
}

function renderProfileModal(stats) {
    const user = getCurrentProfileUser();
    if (!user) return;

    const shownName = user.display_name || user.username;
    const activeAvatar = profileDraftAvatar !== undefined ? profileDraftAvatar : user.avatar_url;
    const activeCover = profileDraftCover !== undefined ? profileDraftCover : user.cover_url;
    const avatarInner = activeAvatar
        ? `<img src="${esc(activeAvatar)}" alt="${esc(shownName)}">`
        : '<i class="fa-solid fa-user"></i>';

    const bioText = (user.bio || '').trim();
    const bioBlock = `
        <div class="profile-bio-card">
            <div class="profile-bio-label"><i class="fa-solid fa-note-sticky"></i> Ghi chú cá nhân</div>
            ${bioText
                ? `<p class="profile-bio-text">${esc(bioText)}</p>`
                : `<p class="profile-bio-empty">Chưa có ghi chú cá nhân. Bấm "Chỉnh sửa hồ sơ" để viết đôi dòng giới thiệu ở đầu trang cá nhân của bạn!</p>`}
        </div>`;

    const editFormHtml = profileEditOpen ? `
        <form class="profile-edit-form" onsubmit="saveProfileForm(event)">
            <div class="font-bold text-sm text-[#072742] flex items-center justify-between">
                <span><i class="fa-solid fa-user-pen text-[#0066CC] mr-1.5"></i>Chỉnh sửa trang cá nhân</span>
                <button type="button" class="text-xs text-slate-500 hover:text-slate-800 font-semibold" onclick="toggleProfileEdit(false)">Đóng</button>
            </div>
            <div>
                <div class="text-xs font-bold text-slate-700 mb-1.5">Ảnh bìa trang cá nhân</div>
                <div class="profile-cover-preview mb-2" id="profile-cover-preview">
                    ${activeCover ? `<img src="${esc(activeCover)}" alt="Xem trước ảnh bìa">` : '<span>Nền xanh mặc định</span>'}
                </div>
                <input type="file" id="profile-cover-input" accept="image/jpeg,image/png,image/webp,image/gif" hidden onchange="handleCoverFileChange(this)">
                <div class="flex flex-wrap gap-2">
                    <button type="button" class="admin-btn primary" onclick="document.getElementById('profile-cover-input').click()">
                        <i class="fa-solid fa-image"></i> Tải ảnh bìa / Đổi ảnh bìa
                    </button>
                    <button type="button" id="profile-remove-cover-btn" class="admin-btn danger" ${activeCover ? '' : 'hidden'} onclick="clearDraftCover()">
                        <i class="fa-solid fa-trash-can"></i> Gỡ ảnh bìa
                    </button>
                </div>
            </div>
            <div class="profile-upload-row pt-2 border-t border-slate-200">
                <div class="profile-upload-preview" id="profile-avatar-preview">${avatarInner}</div>
                <div class="flex-1 min-w-[180px]">
                    <div class="text-xs font-bold text-slate-700 mb-1.5">Ảnh đại diện</div>
                    <input type="file" id="profile-avatar-input" accept="image/jpeg,image/png,image/webp,image/gif" hidden onchange="handleAvatarFileChange(this)">
                    <div class="flex flex-wrap gap-2">
                        <button type="button" class="admin-btn primary" onclick="document.getElementById('profile-avatar-input').click()">
                            <i class="fa-solid fa-upload"></i> Tải ảnh lên / Đổi ảnh
                        </button>
                        <button type="button" id="profile-remove-avatar-btn" class="admin-btn danger" ${activeAvatar ? '' : 'hidden'} onclick="clearDraftAvatar()">
                            <i class="fa-solid fa-trash-can"></i> Gỡ ảnh
                        </button>
                    </div>
                    <div class="text-[11px] text-slate-400 mt-1">Hỗ trợ JPG, PNG, WEBP, GIF — tự động cắt gọn đẹp.</div>
                </div>
            </div>
            <div>
                <label for="profile-display-name" class="block text-xs font-bold text-slate-700 mb-1">Tên hiển thị</label>
                <input id="profile-display-name" class="admin-input" maxlength="60" placeholder="Nhập tên bạn muốn hiển thị (VD: Minh Anh)" value="${esc(user.display_name || '')}">
                <div class="text-[11px] text-slate-400 mt-1">Để trống sẽ hiển thị tên đăng nhập (<strong>@${esc(user.username)}</strong>).</div>
            </div>
            <div>
                <div class="flex items-center justify-between mb-1">
                    <label for="profile-bio-input" class="text-xs font-bold text-slate-700">Ghi chú đầu trang cá nhân</label>
                    <span id="profile-bio-counter" class="text-[11px] text-slate-400">${(user.bio || '').length}/300</span>
                </div>
                <textarea id="profile-bio-input" class="admin-textarea" style="min-height:84px" maxlength="300" oninput="updateBioCounter(this)" placeholder="VD: Mê xê dịch Tây Bắc, thích săn mây và ẩm thực bản địa...">${esc(user.bio || '')}</textarea>
            </div>
            <div class="flex justify-end gap-2">
                <button type="button" class="admin-btn ghost" onclick="toggleProfileEdit(false)">Huỷ</button>
                <button type="submit" id="profile-save-btn" class="admin-btn primary"><i class="fa-solid fa-floppy-disk"></i> Lưu hồ sơ</button>
            </div>
        </form>` : '';

    const favCount = stats ? stats.favoritesCount : favoriteKeys.size;
    const itinCount = stats ? stats.itinerariesCount : savedItineraries.length;
    const cmtCount = stats ? stats.commentsCount : '…';

    const typeLabels = { place: 'Địa điểm', food: 'Đặc sản', restaurant: 'Quán ăn', itinerary: 'Lịch trình' };
    const statusLabels = { pending: 'Chờ duyệt', approved: 'Đã duyệt', hidden: 'Đã ẩn' };
    const recentCommentsHtml = stats && stats.recentComments?.length
        ? `<div class="mt-4">
            <h4 class="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2"><i class="fa-solid fa-comments text-[#0066CC] mr-1"></i>Đánh giá gần đây của bạn</h4>
            <div class="space-y-2">${stats.recentComments.map(c => `
                <div class="comment-item">
                    <div class="comment-top">
                        <span class="text-xs font-bold text-[#072742]">${typeLabels[c.item_type] || ''}: ${esc(c.item_name || `#${c.item_id}`)}</span>
                        <div class="flex items-center gap-2">
                            <span class="comment-stars">${renderStarsHtml(c.rating)}</span>
                            <span class="status-badge ${c.status}">${statusLabels[c.status] || c.status}</span>
                        </div>
                    </div>
                    <div class="comment-content">${esc(c.content)}</div>
                </div>`).join('')}</div>
          </div>`
        : '';

    document.getElementById('modal-title').textContent = 'Trang cá nhân';
    document.getElementById('modal-body').innerHTML = `
        <div id="profile-view">
            <div id="profile-cover-box" class="profile-cover ${activeCover ? 'has-cover' : ''}">
                ${activeCover ? `<img src="${esc(activeCover)}" alt="Ảnh bìa" class="profile-cover-img">` : ''}
                <button type="button" class="profile-cover-btn" onclick="triggerCoverPicker()"><i class="fa-solid fa-image"></i> Đổi ảnh bìa</button>
            </div>
            <div class="profile-top-row">
                <div class="profile-identity">
                    <button type="button" id="profile-big-avatar" class="profile-avatar-box" onclick="triggerAvatarPicker()" title="Bấm để đổi ảnh đại diện" aria-label="Đổi ảnh đại diện">
                        ${avatarInner}
                        <span class="profile-avatar-cam"><i class="fa-solid fa-camera"></i></span>
                    </button>
                    <div class="profile-name-wrap">
                        <h4 class="profile-display-name">${esc(shownName)}</h4>
                        <div class="profile-handle">
                            <span>@${esc(user.username)}</span>
                            <span>•</span>
                            <span class="role-badge ${esc(user.role || 'User')}">${esc(user.role || 'User')}</span>
                        </div>
                    </div>
                </div>
                <button type="button" class="admin-btn ${profileEditOpen ? 'ghost' : 'primary'}" onclick="toggleProfileEdit(${!profileEditOpen})">
                    <i class="fa-solid ${profileEditOpen ? 'fa-xmark' : 'fa-pen'}"></i>${profileEditOpen ? 'Đóng chỉnh sửa' : 'Chỉnh sửa hồ sơ'}
                </button>
            </div>

            ${bioBlock}
            ${editFormHtml}

            <div class="profile-stats-grid">
                <div class="profile-stat-box"><b>${favCount}</b><span>Mục yêu thích</span></div>
                <div class="profile-stat-box"><b>${itinCount}</b><span>Lịch trình đã lưu</span></div>
                <div class="profile-stat-box"><b>${cmtCount}</b><span>Bình luận &amp; đánh giá</span></div>
            </div>

            <div class="mt-4 flex flex-wrap gap-2">
                <button type="button" class="admin-btn ghost" onclick="openFavorites()"><i class="fa-solid fa-heart text-rose-500"></i>Xem danh sách yêu thích</button>
                <button type="button" class="admin-btn ghost" onclick="triggerCoverPicker()"><i class="fa-solid fa-image text-[#0066CC]"></i>Đổi ảnh bìa</button>
                <button type="button" class="admin-btn ghost" onclick="triggerAvatarPicker()"><i class="fa-solid fa-camera text-[#0066CC]"></i>Đổi ảnh đại diện</button>
                <button type="button" class="admin-btn ghost" onclick="copyUserProfileLink(${user.id})"><i class="fa-solid fa-link text-[#0066CC]"></i>Sao chép link</button>
            </div>
            ${recentCommentsHtml}
        </div>`;
}
