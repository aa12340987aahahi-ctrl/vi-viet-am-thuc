// Cấu hình video nền Landing
const LANDING_VIDEO_URL = 'assets/Vi_viet_video.mp4';

let resetEmailCache = '';
let resendCooldownTimer = null;
let resendCooldownSec = 0;

function stopResendCooldown() {
    if (resendCooldownTimer) {
        clearInterval(resendCooldownTimer);
        resendCooldownTimer = null;
    }
    resendCooldownSec = 0;
    const btn = document.getElementById('auth-resend-otp');
    if (btn) {
        btn.disabled = false;
        btn.textContent = 'Gửi lại mã';
    }
}

function startResendCooldown(seconds = 45) {
    stopResendCooldown();
    resendCooldownSec = seconds;
    const btn = document.getElementById('auth-resend-otp');
    const tick = () => {
        if (!btn) return;
        if (resendCooldownSec <= 0) {
            stopResendCooldown();
            return;
        }
        btn.disabled = true;
        btn.textContent = `Gửi lại (${resendCooldownSec}s)`;
        resendCooldownSec -= 1;
    };
    tick();
    resendCooldownTimer = setInterval(tick, 1000);
}

function openAuthModal(mode, options = {}) {
    const modal = document.getElementById('auth-modal');
    const title = document.getElementById('auth-title');
    const subtitle = document.getElementById('auth-subtitle');
    const submit = document.getElementById('auth-submit');
    const form = document.getElementById('auth-form');
    const usernameField = document.getElementById('username-field');
    const passwordField = document.getElementById('password-field');
    const passwordLabel = document.getElementById('auth-password-label');
    const confirmField = document.getElementById('confirm-field');
    const confirmLabel = document.getElementById('auth-confirm-label');
    const otpField = document.getElementById('otp-field');
    const otpNotice = document.getElementById('otp-notice');
    const forgotLink = document.getElementById('auth-forgot-link');
    const emailInput = document.getElementById('auth-email');
    const switchText = document.getElementById('auth-switch-text');

    form.dataset.mode = mode;
    document.getElementById('auth-error').textContent = '';
    submit.disabled = false;
    form.reset();
    emailInput.readOnly = false;
    otpNotice.hidden = true;
    otpNotice.innerHTML = '';

    if (mode !== 'reset') stopResendCooldown();

    if (mode === 'register') {
        title.textContent = 'Tạo tài khoản';
        subtitle.textContent = 'Bắt đầu hành trình khám phá miền Bắc';
        submit.textContent = 'Đăng ký';
        usernameField.hidden = false;
        otpField.hidden = true;
        passwordField.hidden = false;
        passwordLabel.textContent = 'Mật khẩu';
        forgotLink.hidden = true;
        confirmField.hidden = false;
        confirmLabel.textContent = 'Nhập lại mật khẩu';
        switchText.innerHTML = 'Đã có tài khoản? <button type="button" data-switch="login">Đăng nhập</button>';
        document.getElementById('login-email-label').textContent = '';
    } else if (mode === 'forgot') {
        title.textContent = 'Quên mật khẩu';
        subtitle.textContent = 'Nhập email đã đăng ký để nhận mã xác nhận 6 số';
        submit.textContent = 'Gửi mã xác nhận';
        usernameField.hidden = true;
        otpField.hidden = true;
        passwordField.hidden = true;
        forgotLink.hidden = true;
        confirmField.hidden = true;
        switchText.innerHTML = 'Nhớ mật khẩu rồi? <button type="button" data-switch="login">Quay lại đăng nhập</button>';
        document.getElementById('login-email-label').textContent = 'đã đăng ký';
        if (options.email || resetEmailCache) emailInput.value = options.email || resetEmailCache;
    } else if (mode === 'reset') {
        title.textContent = 'Đặt lại mật khẩu';
        subtitle.textContent = 'Nhập mã 6 chữ số từ email và mật khẩu mới';
        submit.textContent = 'Xác nhận đổi mật khẩu';
        usernameField.hidden = true;
        otpField.hidden = false;
        passwordField.hidden = false;
        passwordLabel.textContent = 'Mật khẩu mới';
        forgotLink.hidden = true;
        confirmField.hidden = false;
        confirmLabel.textContent = 'Nhập lại mật khẩu mới';
        switchText.innerHTML = 'Dùng email khác? <button type="button" data-switch="forgot">Nhập lại email</button>';
        document.getElementById('login-email-label').textContent = '';
        emailInput.value = options.email || resetEmailCache;
        emailInput.readOnly = true;
        if (options.noticeHtml) {
            otpNotice.innerHTML = options.noticeHtml;
            otpNotice.hidden = false;
        }
    } else {
        title.textContent = 'Đăng nhập';
        subtitle.textContent = 'Chào mừng bạn trở lại Vị Việt & Ẩm Thực';
        submit.textContent = 'Đăng nhập';
        usernameField.hidden = true;
        otpField.hidden = true;
        passwordField.hidden = false;
        passwordLabel.textContent = 'Mật khẩu';
        forgotLink.hidden = false;
        confirmField.hidden = true;
        switchText.innerHTML = 'Chưa có tài khoản? <button type="button" data-switch="register">Đăng ký</button>';
        document.getElementById('login-email-label').textContent = 'hoặc tên đăng nhập';
        if (options.email) emailInput.value = options.email;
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

function buildOtpNoticeHtml(data, email) {
    const safeEmail = typeof esc === 'function' ? esc(email) : email;
    if (data.demoMode && data.demoCode) {
        return `<div><strong>Chế độ dùng thử (chưa cấu hình SMTP):</strong> Mã xác nhận cho <strong>${safeEmail}</strong> là:<br><strong class="otp-demo-code">${data.demoCode}</strong><br><span style="font-size:11px;color:#475569">Hiệu lực 10 phút. Cấu hình SMTP_USER &amp; SMTP_PASS trên Render để gửi qua Gmail thật.</span></div>`;
    }
    return `<div><i class="fa-solid fa-envelope-circle-check" style="color:#0066CC;margin-right:6px"></i>Đã gửi mã 6 chữ số đến <strong>${safeEmail}</strong>. Vui lòng kiểm tra Hộp thư đến hoặc mục Spam (hiệu lực ${data.expiresInMinutes || 10} phút).</div>`;
}

async function resendResetOtp() {
    if (!resetEmailCache || resendCooldownSec > 0) return;
    const errorBox = document.getElementById('auth-error');
    const otpNotice = document.getElementById('otp-notice');
    errorBox.textContent = '';
    try {
        const response = await fetch('/api/auth/forgot-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: resetEmailCache })
        });
        const data = await response.json();
        if (!response.ok) {
            errorBox.textContent = data.error || 'Không thể gửi lại mã.';
            return;
        }
        otpNotice.innerHTML = buildOtpNoticeHtml(data, resetEmailCache);
        otpNotice.hidden = false;
        startResendCooldown(45);
        window.showToast?.('Đã gửi lại mã xác nhận mới.', 'success');
    } catch (error) {
        errorBox.textContent = 'Không thể kết nối máy chủ.';
    }
}

async function submitAuth(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const mode = form.dataset.mode;
    const errorBox = document.getElementById('auth-error');
    const submitBtn = document.getElementById('auth-submit');
    errorBox.textContent = '';

    submitBtn.disabled = true;
    const originalLabel = submitBtn.textContent;
    submitBtn.textContent = 'Đang xử lý...';

    try {
        if (mode === 'forgot') {
            const email = document.getElementById('auth-email').value.trim();
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 16000);
            let response;
            try {
                response = await fetch('/api/auth/forgot-password', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email }),
                    signal: controller.signal
                });
            } finally {
                clearTimeout(timer);
            }
            const data = await response.json();
            if (!response.ok) {
                errorBox.textContent = data.error || 'Không thể gửi mã xác nhận.';
                return;
            }
            resetEmailCache = email;
            openAuthModal('reset', { email, noticeHtml: buildOtpNoticeHtml(data, email) });
            startResendCooldown(45);
            return;
        }

        if (mode === 'reset') {
            const payload = {
                email: document.getElementById('auth-email').value.trim(),
                code: document.getElementById('auth-otp').value.trim(),
                newPassword: document.getElementById('auth-password').value,
                confirmPassword: document.getElementById('auth-confirm').value
            };
            const response = await fetch('/api/auth/reset-password', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const data = await response.json();
            if (!response.ok) {
                errorBox.textContent = data.error || 'Không thể đặt lại mật khẩu.';
                return;
            }
            window.showToast?.(data.message || 'Đặt lại mật khẩu thành công!', 'success');
            openAuthModal('login', { email: payload.email });
            return;
        }

        const password = document.getElementById('auth-password').value;
        const payload = { password };
        if (mode === 'register') {
            payload.username = document.getElementById('auth-username').value.trim();
            payload.email = document.getElementById('auth-email').value.trim();
            payload.confirmPassword = document.getElementById('auth-confirm').value;
        } else {
            payload.identity = document.getElementById('auth-email').value.trim();
        }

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
    } finally {
        if (form.dataset.mode === mode) {
            submitBtn.disabled = false;
            submitBtn.textContent = originalLabel;
        }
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
