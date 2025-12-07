document.addEventListener('DOMContentLoaded', async () => {
    await loadHeader();
    await checkLogin();
});

async function loadHeader() {
    const res = await fetch('/components/header.html');
    const html = await res.text();
    const headerDiv = document.getElementById('header');
    if (headerDiv) {
        headerDiv.innerHTML = html;
        const logoutBtn = document.getElementById('logout');
        if (logoutBtn) {
            logoutBtn.addEventListener('click', async (e) => {
                e.preventDefault();
                await fetch('/api/logout');
                location.href = '/login.html';
            });
        }
    }
}

async function checkLogin() {
    const res = await fetch('/api/user');
    const data = await res.json();

    if (data.loggedIn) {
        const authLinks = document.getElementById('auth-links');
        if (authLinks) authLinks.style.display = 'none';

        const userInfo = document.getElementById('user-info');
        const usernameSpan = document.getElementById('username');
        if (userInfo && usernameSpan) {
            usernameSpan.textContent = data.username;
            userInfo.style.display = 'inline';
        }
        updateCartCount();
    } else {
        const path = location.pathname;
        if (!path.includes('login.html') && !path.includes('register.html')) {
            location.href = '/login.html';
        }
    }
}

async function updateCartCount() {
    const res = await fetch('/api/cart');
    const items = await res.json();
    const total = items.reduce((sum, item) => sum + item.quantity, 0);
    const countEl = document.getElementById('cart-count');
    if (countEl) countEl.textContent = total;
}