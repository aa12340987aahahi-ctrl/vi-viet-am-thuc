const DEFAULT_SHEET_ID = '1JABROPB7ka-2VWNAVPu1az2Y4wkLG3NUti1xZKm0cxI';

const FALLBACK_TABS = {
    provinces: '0',
    places: '1802092836',
    foods: '1386379934',
    restaurants: '16627828'
};

function extractSpreadsheetId(input) {
    const raw = String(input || '').trim();
    if (!raw) return DEFAULT_SHEET_ID;
    const match = raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    return match ? match[1] : raw;
}

function getConfiguredSheetId() {
    return extractSpreadsheetId(process.env.GOOGLE_SHEET_URL || process.env.GOOGLE_SHEET_ID || DEFAULT_SHEET_ID);
}

function normalizeHeader(value) {
    return String(value ?? '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
}

function decodeHtmlEntities(str) {
    return String(str ?? '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&#x27;/gi, "'")
        .replace(/&nbsp;/g, ' ')
        .trim();
}

function extractUrlFromCell(cellHtml) {
    const hrefMatch = cellHtml.match(/href="([^"]+)"/i);
    if (!hrefMatch) return null;
    let href = hrefMatch[1].replace(/&amp;/g, '&').trim();
    try {
        const parsed = new URL(href);
        if (parsed.hostname.includes('google.com') && parsed.pathname === '/url' && parsed.searchParams.get('q')) {
            return parsed.searchParams.get('q');
        }
    } catch (e) { /* keep original href */ }
    return href;
}

function parseHtmlSheet(html) {
    const rows = [];
    const trRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    let trMatch;
    while ((trMatch = trRegex.exec(html)) !== null) {
        const trInner = trMatch[1];
        if (!/<th id="\d+R\d+"/i.test(trInner)) continue;
        const cells = [];
        const tdRegex = /<td([^>]*)>([\s\S]*?)<\/td>/gi;
        let tdMatch;
        while ((tdMatch = tdRegex.exec(trInner)) !== null) {
            const attrs = tdMatch[1];
            const inner = tdMatch[2];
            const colspanMatch = attrs.match(/colspan="(\d+)"/i);
            const span = colspanMatch ? Number(colspanMatch[1]) : 1;
            cells.push({
                text: decodeHtmlEntities(inner),
                link: extractUrlFromCell(inner)
            });
            for (let k = 1; k < span; k++) cells.push({ text: '', link: null });
        }
        rows.push(cells);
    }
    return rows;
}

function parseIntId(raw) {
    const cleaned = String(raw ?? '').trim().replace(/[^\d-]/g, '');
    if (!cleaned) return null;
    const num = Number.parseInt(cleaned, 10);
    return Number.isInteger(num) ? num : null;
}

function cleanText(raw) {
    const text = String(raw ?? '').trim();
    return text || null;
}

function parseCoord(raw, kind) {
    if (raw === null || raw === undefined) return null;
    const text = String(raw).trim();
    if (!text) return null;

    const isNegative = /[SW]/i.test(text) || text.startsWith('-');
    const tokenMatch = text.match(/\d[\d.,]*/);
    if (!tokenMatch) return null;
    const token = tokenMatch[0];

    let value = null;
    const dotCount = (token.match(/\./g) || []).length;
    const commaCount = (token.match(/,/g) || []).length;

    if (dotCount === 0 && commaCount === 1) {
        value = Number(token.replace(',', '.'));
    } else if (dotCount <= 1 && commaCount === 0) {
        value = Number(token);
    }

    // Sửa trường hợp Google Sheet tiếng Việt tự định dạng số thập phân thành dấu chấm hàng nghìn
    // Ví dụ: 20.6465 -> "206.465", 106.0518 -> "1.060.518"
    const digitsOnly = token.replace(/[.,]/g, '');
    if (kind === 'lat') {
        if (value === null || !Number.isFinite(value) || value > 25 || value < 5) {
            if (digitsOnly.length >= 4) {
                const twoDigit = Number(`${digitsOnly.slice(0, 2)}.${digitsOnly.slice(2)}`);
                if (twoDigit >= 8 && twoDigit <= 25) value = twoDigit;
                else {
                    const oneDigit = Number(`${digitsOnly.slice(0, 1)}.${digitsOnly.slice(1)}`);
                    if (oneDigit >= 8 && oneDigit <= 25) value = oneDigit;
                }
            }
        }
        if (value !== null && Math.abs(value) > 90) return null;
    } else if (kind === 'lng') {
        if (value === null || !Number.isFinite(value) || value > 115 || value < 100) {
            if (digitsOnly.length >= 5) {
                const threeDigit = Number(`${digitsOnly.slice(0, 3)}.${digitsOnly.slice(3)}`);
                if (threeDigit >= 100 && threeDigit <= 112) value = threeDigit;
            }
        }
        if (value !== null && Math.abs(value) > 180) return null;
    }

    if (value === null || !Number.isFinite(value)) return null;
    return isNegative ? -Math.abs(value) : value;
}

function findColumnIndexes(headerRow, aliases) {
    const normalized = headerRow.map(c => normalizeHeader(c?.text));
    const matches = [];
    normalized.forEach((col, idx) => {
        if (aliases.some(alias => col === alias || col.includes(alias))) {
            matches.push(idx);
        }
    });
    return matches;
}

function cellText(row, indexes, fallbackIdx) {
    const idx = indexes.length ? indexes[0] : fallbackIdx;
    return cleanText(row[idx]?.text);
}

function cellImage(row, indexes, fallbackIdx) {
    const candidates = indexes.length ? indexes : [fallbackIdx];
    // Ưu tiên link URL thực sự (embedded hyperlink hoặc text bắt đầu bằng http)
    for (const idx of candidates) {
        const cell = row[idx];
        if (!cell) continue;
        if (cell.link && /^https?:\/\//i.test(cell.link)) return cell.link;
        if (cell.text && /^https?:\/\//i.test(cell.text)) return cell.text;
    }
    // Nếu không có ở các cột đặt tên Link_Anh, tìm ô nào có link Google Drive trên cùng dòng
    for (const cell of row) {
        if (cell?.link && /drive\.google\.com/i.test(cell.link)) return cell.link;
        if (cell?.text && /drive\.google\.com/i.test(cell.text)) return cell.text;
    }
    for (const idx of candidates) {
        const text = cleanText(row[idx]?.text);
        if (text) return text;
    }
    return null;
}

async function fetchTextWithTimeout(url, timeoutMs = 20000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) {
            throw new Error(`Google Sheet phản hồi mã lỗi ${res.status}. Hãy kiểm tra quyền chia sẻ "Bất kỳ ai có đường liên kết -> Người xem".`);
        }
        return await res.text();
    } finally {
        clearTimeout(timer);
    }
}

async function discoverTabs(sheetId) {
    const html = await fetchTextWithTimeout(`https://docs.google.com/spreadsheets/d/${sheetId}/htmlview`);
    const found = [...html.matchAll(/items\.push\(\{name:\s*"([^"]+)",\s*pageUrl:[^,]+,\s*gid:\s*"(\d+)"/g)]
        .map(m => ({ name: m[1], norm: normalizeHeader(m[1]), gid: m[2] }));

    const pick = (patterns, fallbackGid) => {
        const match = found.find(t => patterns.some(p => t.norm.includes(p)));
        return match ? match.gid : fallbackGid;
    };

    return {
        provinces: pick(['tinh_thanh', 'tinh'], FALLBACK_TABS.provinces),
        places: pick(['dia_diem'], FALLBACK_TABS.places),
        foods: pick(['dac_san', 'mon_an', 'am_thuc'], FALLBACK_TABS.foods),
        restaurants: pick(['quan_an'], FALLBACK_TABS.restaurants)
    };
}

async function fetchGoogleSheetData(sheetId = getConfiguredSheetId()) {
    const tabs = await discoverTabs(sheetId);

    const [provHtml, placeHtml, foodHtml, restHtml] = await Promise.all([
        fetchTextWithTimeout(`https://docs.google.com/spreadsheets/d/${sheetId}/htmlview/sheet?headers=true&gid=${tabs.provinces}`),
        fetchTextWithTimeout(`https://docs.google.com/spreadsheets/d/${sheetId}/htmlview/sheet?headers=true&gid=${tabs.places}`),
        fetchTextWithTimeout(`https://docs.google.com/spreadsheets/d/${sheetId}/htmlview/sheet?headers=true&gid=${tabs.foods}`),
        fetchTextWithTimeout(`https://docs.google.com/spreadsheets/d/${sheetId}/htmlview/sheet?headers=true&gid=${tabs.restaurants}`)
    ]);

    // 1. Tỉnh thành
    const provRows = parseHtmlSheet(provHtml);
    const provHeader = provRows[0] || [];
    const pIdCols = findColumnIndexes(provHeader, ['id_tinh']);
    const pNameCols = findColumnIndexes(provHeader, ['ten_tinh']);
    const pRegionCols = findColumnIndexes(provHeader, ['vung_mien']);
    const pDescCols = findColumnIndexes(provHeader, ['mo_ta_chung', 'mo_ta']);
    const pImgCols = findColumnIndexes(provHeader, ['link_anh']);

    const tinh_thanh = [];
    const provinceIds = new Set();
    for (const row of provRows.slice(1)) {
        const id_tinh = parseIntId(cellText(row, pIdCols, 0));
        const ten_tinh = cellText(row, pNameCols, 1);
        if (!id_tinh || !ten_tinh || provinceIds.has(id_tinh)) continue;
        provinceIds.add(id_tinh);
        tinh_thanh.push({
            id_tinh,
            ten_tinh,
            vung_mien: cellText(row, pRegionCols, 2),
            mo_ta_chung: cellText(row, pDescCols, 3),
            link_anh_dai_dien: cellImage(row, pImgCols, 6)
        });
    }

    // 2. Địa điểm du lịch
    const placeRows = parseHtmlSheet(placeHtml);
    const placeHeader = placeRows[0] || [];
    const ddIdCols = findColumnIndexes(placeHeader, ['id_diadiem', 'id_dia_diem']);
    const ddProvCols = findColumnIndexes(placeHeader, ['id_tinh']);
    const ddNameCols = findColumnIndexes(placeHeader, ['ten_dia_diem']);
    const ddLatCols = findColumnIndexes(placeHeader, ['vi_do', 'lat']);
    const ddLngCols = findColumnIndexes(placeHeader, ['kinh_do', 'lng']);
    const ddTimeCols = findColumnIndexes(placeHeader, ['thoi_gian']);
    const ddStyleCols = findColumnIndexes(placeHeader, ['nhom_phong_cach', 'phong_cach']);
    const ddPriceCols = findColumnIndexes(placeHeader, ['gia_ve']);
    const ddAddrCols = findColumnIndexes(placeHeader, ['dia_chi']);
    const ddDescCols = findColumnIndexes(placeHeader, ['mo_ta']);
    const ddImgCols = findColumnIndexes(placeHeader, ['link_anh']);

    const dia_diem_du_lich = [];
    const placeIds = new Set();
    for (const row of placeRows.slice(1)) {
        const id_dia_diem = parseIntId(cellText(row, ddIdCols, 0));
        const id_tinh = parseIntId(cellText(row, ddProvCols, 1));
        const ten_dia_diem = cellText(row, ddNameCols, 2);
        if (!id_dia_diem || !id_tinh || !ten_dia_diem || !provinceIds.has(id_tinh) || placeIds.has(id_dia_diem)) continue;
        placeIds.add(id_dia_diem);
        dia_diem_du_lich.push({
            id_dia_diem,
            id_tinh,
            ten_dia_diem,
            vi_do: parseCoord(cellText(row, ddLatCols, 3), 'lat'),
            kinh_do: parseCoord(cellText(row, ddLngCols, 4), 'lng'),
            thoi_gian_phut: cellText(row, ddTimeCols, 5),
            nhom_phong_cach: cellText(row, ddStyleCols, 6),
            gia_ve: cellText(row, ddPriceCols, 7),
            dia_chi_cu_the: cellText(row, ddAddrCols, 8),
            mo_ta_chi_tiet: cellText(row, ddDescCols, 9),
            link_anh: cellImage(row, ddImgCols, 10)
        });
    }

    // 3. Đặc sản ẩm thực
    const foodRows = parseHtmlSheet(foodHtml);
    const foodHeader = foodRows[0] || [];
    const fIdCols = findColumnIndexes(foodHeader, ['id_monan', 'id_mon_an']);
    const fProvCols = findColumnIndexes(foodHeader, ['id_tinh']);
    const fNameCols = findColumnIndexes(foodHeader, ['ten_mon']);
    const fCatCols = findColumnIndexes(foodHeader, ['nhom_phan_loai', 'phan_loai']);
    const fMealCols = findColumnIndexes(foodHeader, ['vai_tro_bua_an', 'bua_an']);
    const fSeasonCols = findColumnIndexes(foodHeader, ['mua_thoi_diem', 'thoi_diem']);
    const fPriceCols = findColumnIndexes(foodHeader, ['gia_tham_khao', 'gia']);
    const fDescCols = findColumnIndexes(foodHeader, ['nguyen_lieu_mui_vi', 'nguyen_lieu']);
    const fImgCols = findColumnIndexes(foodHeader, ['link_anh']);

    const dac_san_am_thuc = [];
    const foodIds = new Set();
    for (const row of foodRows.slice(1)) {
        const id_mon_an = parseIntId(cellText(row, fIdCols, 0));
        const id_tinh = parseIntId(cellText(row, fProvCols, 1));
        const ten_mon = cellText(row, fNameCols, 2);
        if (!id_mon_an || !id_tinh || !ten_mon || !provinceIds.has(id_tinh) || foodIds.has(id_mon_an)) continue;
        foodIds.add(id_mon_an);
        dac_san_am_thuc.push({
            id_mon_an,
            id_tinh,
            ten_mon,
            nhom_phan_loai: cellText(row, fCatCols, 3),
            vai_tro_bua_an: cellText(row, fMealCols, 4),
            mua_thoi_diem: cellText(row, fSeasonCols, 5),
            gia_tham_khao: cellText(row, fPriceCols, 6),
            nguyen_lieu_mui_vi: cellText(row, fDescCols, 7),
            link_anh: cellImage(row, fImgCols, 8)
        });
    }

    // 4. Quán ăn & liên kết Món ăn – Quán ăn
    const restRows = parseHtmlSheet(restHtml);
    const restHeader = restRows[0] || [];
    const rIdCols = findColumnIndexes(restHeader, ['id_quanan', 'id_quan_an']);
    const rFoodCols = findColumnIndexes(restHeader, ['id_monan', 'id_mon_an']);
    const rNameCols = findColumnIndexes(restHeader, ['ten_quan']);
    const rAddrCols = findColumnIndexes(restHeader, ['dia_chi']);
    const rLatCols = findColumnIndexes(restHeader, ['vi_do', 'lat']);
    const rLngCols = findColumnIndexes(restHeader, ['kinh_do', 'lng']);
    const rExpCols = findColumnIndexes(restHeader, ['hinh_thuc']);
    const rImgCols = findColumnIndexes(restHeader, ['link_anh']);

    const quanMap = new Map();
    const linkSet = new Set();
    const mon_an_quan_an = [];

    for (const row of restRows.slice(1)) {
        const id_quan_an = parseIntId(cellText(row, rIdCols, 0));
        const ten_quan = cellText(row, rNameCols, 2);
        if (!id_quan_an || !ten_quan) continue;

        const dia_chi_cu_the = cellText(row, rAddrCols, 3);
        const vi_do = parseCoord(cellText(row, rLatCols, 4), 'lat');
        const kinh_do = parseCoord(cellText(row, rLngCols, 5), 'lng');
        const link_anh = cellImage(row, rImgCols, 7);

        if (!quanMap.has(id_quan_an)) {
            quanMap.set(id_quan_an, { id_quan_an, ten_quan, dia_chi_cu_the, vi_do, kinh_do, link_anh });
        } else {
            const existing = quanMap.get(id_quan_an);
            if (!existing.dia_chi_cu_the && dia_chi_cu_the) existing.dia_chi_cu_the = dia_chi_cu_the;
            if (existing.vi_do === null && vi_do !== null) existing.vi_do = vi_do;
            if (existing.kinh_do === null && kinh_do !== null) existing.kinh_do = kinh_do;
            if (!existing.link_anh && link_anh) existing.link_anh = link_anh;
        }

        const id_mon_an = parseIntId(cellText(row, rFoodCols, 1));
        const hinh_thuc_trai_nghiem = cellText(row, rExpCols, 6);
        if (id_mon_an && foodIds.has(id_mon_an)) {
            const pairKey = `${id_mon_an}:${id_quan_an}`;
            if (!linkSet.has(pairKey)) {
                linkSet.add(pairKey);
                mon_an_quan_an.push({ id_mon_an, id_quan_an, hinh_thuc_trai_nghiem });
            }
        }
    }

    const quan_an = [...quanMap.values()];

    if (!tinh_thanh.length) {
        throw new Error('Không đọc được dữ liệu tỉnh thành từ Google Sheet.');
    }

    return {
        sheetId,
        sheetUrl: `https://docs.google.com/spreadsheets/d/${sheetId}/edit`,
        syncedAt: new Date().toISOString(),
        tinh_thanh,
        dia_diem_du_lich,
        dac_san_am_thuc,
        quan_an,
        mon_an_quan_an
    };
}

module.exports = {
    DEFAULT_SHEET_ID,
    getConfiguredSheetId,
    fetchGoogleSheetData
};
