// Cấu hình video nền Landing
const LANDING_VIDEO_URL = 'assets/Vi_viet_video.mp4';

function openAuthModal(mode) {
    const modal = document.getElementById('auth-modal');
    const title = document.getElementById('auth-title');
    const subtitle = document.getElementById('auth-subtitle');
    const submit = document.getElementById('auth-submit');
    const form = document.getElementById('auth-form');
    const usernameField = document.getElementById('username-field');
    const confirmField = document.getElementById('confirm-field');
    const switchText = document.getElementById('auth-switch-text');

    form.dataset.mode = mode;
    document.getElementById('auth-error').textContent = '';
    form.reset();

    if (mode === 'register') {
        title.textContent = 'Tạo tài khoản';
        subtitle.textContent = 'Bắt đầu hành trình khám phá miền Bắc';
        submit.textContent = 'Đăng ký';
        usernameField.hidden = false;
        confirmField.hidden = false;
        switchText.innerHTML = 'Đã có tài khoản? <button type="button" data-switch="login" onclick="openAuthModal(\'login\')">Đăng nhập</button>';
        document.getElementById('login-email-label').textContent = '';
    } else {
        title.textContent = 'Đăng nhập';
        subtitle.textContent = 'Chào mừng bạn trở lại Vị Việt & Ẩm Thực';
        submit.textContent = 'Đăng nhập';
        usernameField.hidden = true;
        confirmField.hidden = true;
        switchText.innerHTML = 'Chưa có tài khoản? <button type="button" data-switch="register" onclick="openAuthModal(\'register\')">Đăng ký</button>';
        document.getElementById('login-email-label').textContent = 'hoặc tên đăng nhập';
    }
    modal.classList.remove('is-hidden');
}

function closeAuthModal() {
    document.getElementById('auth-modal').classList.add('is-hidden');
}

function enterWebsite() {
    document.getElementById('landing-screen').classList.add('is-hidden');
    document.body.classList.remove('landing-open');
}

function showLanding() {
    document.getElementById('landing-screen').classList.remove('is-hidden');
    document.body.classList.add('landing-open');
    document.getElementById('main-account-menu')?.classList.add('is-hidden');
}

async function submitAuth(event) {
    event.preventEvent?.();
    event.preventDefault();
    const form = event.currentTarget;
    const mode = form.dataset.mode;
    const errorBox = document.getElementById('auth-error');
    errorBox.textContent = '';

    const password = document.getElementById('auth-password').value;
    const payload = { password };

    if (mode === 'register') {
        payload.username = document.getElementById('auth-username').value.trim();
        payload.email = document.getElementById('auth-email').value.trim();
        payload.confirmPassword = document.getElementById('auth-confirm').value;
    } else {
        payload.identity = document.getElementById('auth-email').value.trim();
    }

    try {
        const response = await fetch(mode === 'register' ? '/api/auth/register' : '/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await response.json();
        if (!response.ok) {
            errorBox.textContent = data.error || 'Không thể xử lý yêu cầu.';
            return;
        }

        sessionStorage.setItem('vi-viet-user', JSON.stringify(data.user));
        sessionStorage.setItem('vi-viet-token', data.token);
        window.updateMainHeaderAuth?.();
        closeAuthModal();
        enterWebsite();
    } catch (error) {
        errorBox.textContent = 'Không thể kết nối máy chủ. Vui lòng kiểm tra server.';
    }
}

window.addEventListener('DOMContentLoaded', () => {
    document.body.classList.add('landing-open');
    const video = document.getElementById('landing-video');
    if (video && LANDING_VIDEO_URL) {
        video.muted = true;
        video.playsInline = true;
        video.loop = true;
        video.preload = 'auto';
        video.addEventListener('canplay', () => video.classList.add('is-ready'), { once: true });
        video.innerHTML = `<source src="${LANDING_VIDEO_URL}" type="video/mp4">`;
        video.load();
        video.play().catch(() => {});
    }

    document.getElementById('auth-modal').addEventListener('click', event => {
        if (event.target.id === 'auth-modal') closeAuthModal();
    });
    document.getElementById('auth-switch-text').addEventListener('click', event => {
        if (event.target.dataset.switch) openAuthModal(event.target.dataset.switch);
    });
});
