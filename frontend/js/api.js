(function () {
  const TOKEN_KEY = "sv_auth_token";
  const USER_KEY = "sv_user";

  function getApiBase() {
    return (window.SECUREVAULT_CONFIG && window.SECUREVAULT_CONFIG.API_BASE) || "";
  }

  function getToken() {
    return sessionStorage.getItem(TOKEN_KEY) || "";
  }

  function setSession(token, user) {
    sessionStorage.setItem(TOKEN_KEY, token);
    if (user) {
      sessionStorage.setItem(USER_KEY, JSON.stringify(user));
    }
  }

  function clearSession() {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(USER_KEY);
  }

  async function apiFetch(path, options = {}) {
    const url = `${getApiBase()}${path}`;
    const headers = new Headers(options.headers || {});
    const token = getToken();
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }
    if (options.body && !(options.body instanceof FormData) && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    const resp = await fetch(url, { ...options, headers });
    const contentType = resp.headers.get("content-type") || "";
    const payload = contentType.includes("application/json")
      ? await resp.json()
      : null;

    if (!resp.ok) {
      if (resp.status === 401 && !path.startsWith("/api/auth/login") && !path.startsWith("/api/auth/face/login") && !path.startsWith("/api/auth/2fa/verify-login")) {
        clearSession();
        if (window.location.pathname.includes("dashboard")) {
          window.location.href = "/";
        }
      }
      const msg = (payload && payload.error) || `Request failed (${resp.status})`;
      throw new Error(msg);
    }

    return payload;
  }

  function showToast(message, type = "success") {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = message;
    el.className = `toast show ${type}`;
    clearTimeout(el._timer);
    el._timer = setTimeout(() => {
      el.className = "toast";
    }, 3500);
  }

  window.VaultAPI = {
    getApiBase,
    getToken,
    setSession,
    clearSession,
    apiFetch,
    showToast,
  };
})();
