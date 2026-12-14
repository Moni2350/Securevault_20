const API_BASE = (window.SECUREVAULT_CONFIG?.API_BASE_URL || window.location.origin).replace(/\/$/, "");

const state = {
  token: sessionStorage.getItem("sv_token") || null,
  user: null,
  files: [],
  challengeToken: null,
  loginFaceDataUrl: null,
  enrollFaceDataUrl: null,
  streams: {
    login: null,
    enroll: null,
  },
};

// DOM Elements
const statusBanner = document.getElementById("status-banner");
const authView = document.getElementById("auth-view");
const dashboardView = document.getElementById("dashboard-view");
const userNav = document.getElementById("user-nav");
const navUsername = document.getElementById("nav-username");
const logoutBtn = document.getElementById("logout-btn");

// Progressive enhancement fallback for <dialog closedby="any">
if (!("closedBy" in HTMLDialogElement.prototype)) {
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener("pointerdown", (e) => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener("pointerup", (e) => {
      if (pressedOutside && outside(e, dialog)) dialog.close();
    });
  }
}

function showStatus(message, type = "success") {
  statusBanner.textContent = message;
  statusBanner.className = `status-banner ${type}`;
  statusBanner.hidden = false;
}

function clearStatus() {
  statusBanner.hidden = true;
  statusBanner.textContent = "";
}

function formatBytes(bytes) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

async function apiFetch(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (state.token) {
    headers.set("Authorization", `Bearer ${state.token}`);
  }
  if (!(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const contentType = res.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    const data = await res.json();
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }
  if (!res.ok) {
    throw new Error(`Request failed (${res.status})`);
  }
  return res;
}

function setSession(token, user) {
  state.token = token;
  state.user = user;
  if (token) {
    sessionStorage.setItem("sv_token", token);
  } else {
    sessionStorage.removeItem("sv_token");
  }
}

function stopCamera(kind) {
  const stream = state.streams[kind];
  if (stream) {
    for (const track of stream.getTracks()) {
      track.stop();
    }
    state.streams[kind] = null;
  }
}

// Tabs
const tabButtons = document.querySelectorAll(".tab-btn");
const tabPanels = [
  document.getElementById("panel-login"),
  document.getElementById("panel-face"),
  document.getElementById("panel-register"),
];

function switchTab(targetId) {
  clearStatus();
  document.getElementById("panel-otp-challenge").hidden = true;
  tabButtons.forEach((btn) => {
    const active = btn.id === targetId;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  tabPanels.forEach((panel) => {
    panel.hidden = panel.getAttribute("aria-labelledby") !== targetId;
  });
  if (targetId !== "tab-face") {
    stopCamera("login");
  }
}

tabButtons.forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.id));
});

// Password visibility toggles
document.querySelectorAll(".toggle-pw-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const input = document.getElementById(btn.dataset.target);
    const showing = input.type === "text";
    input.type = showing ? "password" : "text";
    btn.setAttribute("aria-pressed", String(!showing));
    btn.setAttribute("aria-label", showing ? "Show password" : "Hide password");
    btn.textContent = showing ? "Show" : "Hide";
  });
});

// Camera / Photo helpers
function setupCameraControls({
  kind,
  startBtnId,
  captureBtnId,
  fileInputId,
  videoId,
  canvasId,
  previewId,
  placeholderId,
  onImageReady,
}) {
  const startBtn = document.getElementById(startBtnId);
  const captureBtn = document.getElementById(captureBtnId);
  const fileInput = document.getElementById(fileInputId);
  const video = document.getElementById(videoId);
  const canvas = document.getElementById(canvasId);
  const preview = document.getElementById(previewId);
  const placeholder = document.getElementById(placeholderId);

  startBtn.addEventListener("click", async () => {
    clearStatus();
    try {
      stopCamera(kind);
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      state.streams[kind] = stream;
      video.srcObject = stream;
      video.hidden = false;
      preview.hidden = true;
      placeholder.hidden = true;
      captureBtn.hidden = false;
    } catch {
      showStatus("Camera unavailable or permission denied. You can upload a photo instead.", "error");
    }
  });

  captureBtn.addEventListener("click", () => {
    const ctx = canvas.getContext("2d");
    canvas.width = video.videoWidth || 320;
    canvas.height = video.videoHeight || 240;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
    preview.src = dataUrl;
    preview.hidden = false;
    video.hidden = true;
    captureBtn.hidden = true;
    stopCamera(kind);
    onImageReady(dataUrl);
  });

  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      stopCamera(kind);
      video.hidden = true;
      captureBtn.hidden = true;
      placeholder.hidden = true;
      preview.src = dataUrl;
      preview.hidden = false;
      onImageReady(dataUrl);
    };
    reader.readAsDataURL(file);
  });
}

setupCameraControls({
  kind: "login",
  startBtnId: "start-login-cam-btn",
  captureBtnId: "capture-login-cam-btn",
  fileInputId: "login-face-file",
  videoId: "login-video",
  canvasId: "login-canvas",
  previewId: "login-face-preview",
  placeholderId: "login-camera-placeholder",
  onImageReady: (dataUrl) => {
    state.loginFaceDataUrl = dataUrl;
  },
});

setupCameraControls({
  kind: "enroll",
  startBtnId: "start-enroll-cam-btn",
  captureBtnId: "capture-enroll-cam-btn",
  fileInputId: "enroll-face-file",
  videoId: "enroll-video",
  canvasId: "enroll-canvas",
  previewId: "enroll-face-preview",
  placeholderId: "enroll-camera-placeholder",
  onImageReady: (dataUrl) => {
    state.enrollFaceDataUrl = dataUrl;
    document.getElementById("save-face-btn").disabled = false;
  },
});

// Auth Forms
document.getElementById("register-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  clearStatus();
  const form = e.currentTarget;
  if (!form.reportValidity()) return;

  const btn = form.querySelector('button[type="submit"]');
  btn.disabled = true;
  try {
    const data = await apiFetch("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({
        username: form.username.value.trim(),
        email: form.email.value.trim(),
        password: form.password.value,
      }),
    });
    setSession(data.token, data.user);
    form.reset();
    await enterDashboard();
    showStatus("Vault created and unlocked!", "success");
  } catch (err) {
    showStatus(err.message, "error");
  } finally {
    btn.disabled = false;
  }
});

document.getElementById("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  clearStatus();
  const form = e.currentTarget;
  if (!form.reportValidity()) return;

  const btn = form.querySelector('button[type="submit"]');
  btn.disabled = true;
  try {
    const data = await apiFetch("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({
        identifier: form.identifier.value.trim(),
        password: form.password.value,
      }),
    });
    if (data.mfa_required) {
      showOtpChallenge(data.challenge_token);
    } else {
      setSession(data.token, data.user);
      form.reset();
      await enterDashboard();
    }
  } catch (err) {
    showStatus(err.message, "error");
  } finally {
    btn.disabled = false;
  }
});

document.getElementById("face-login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  clearStatus();
  const form = e.currentTarget;
  if (!form.reportValidity()) return;
  if (!state.loginFaceDataUrl) {
    showStatus("Please capture a camera frame or upload a face photo first.", "error");
    return;
  }

  const btn = form.querySelector('button[type="submit"]');
  btn.disabled = true;
  try {
    const data = await apiFetch("/api/auth/login/face", {
      method: "POST",
      body: JSON.stringify({
        identifier: form.identifier.value.trim(),
        image: state.loginFaceDataUrl,
      }),
    });
    if (data.mfa_required) {
      showOtpChallenge(data.challenge_token);
    } else {
      setSession(data.token, data.user);
      await enterDashboard();
      showStatus("Face verified. Vault unlocked!", "success");
    }
  } catch (err) {
    showStatus(err.message, "error");
  } finally {
    btn.disabled = false;
  }
});

function showOtpChallenge(challengeToken) {
  state.challengeToken = challengeToken;
  tabPanels.forEach((p) => {
    p.hidden = true;
  });
  document.getElementById("panel-otp-challenge").hidden = false;
  document.getElementById("otp-login-code").focus();
}

document.getElementById("cancel-otp-btn").addEventListener("click", () => {
  state.challengeToken = null;
  switchTab("tab-login");
});

document.getElementById("otp-challenge-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  clearStatus();
  const form = e.currentTarget;
  if (!form.reportValidity()) return;

  const btn = form.querySelector('button[type="submit"]');
  btn.disabled = true;
  try {
    const data = await apiFetch("/api/auth/verify-otp", {
      method: "POST",
      body: JSON.stringify({
        challenge_token: state.challengeToken,
        code: document.getElementById("otp-login-code").value.trim(),
      }),
    });
    state.challengeToken = null;
    form.reset();
    setSession(data.token, data.user);
    await enterDashboard();
  } catch (err) {
    showStatus(err.message, "error");
  } finally {
    btn.disabled = false;
  }
});

// Logout
logoutBtn.addEventListener("click", async () => {
  try {
    if (state.token) {
      await apiFetch("/api/auth/logout", { method: "POST" });
    }
  } catch {
    // Ignore errors during logout cleanup
  } finally {
    setSession(null, null);
    authView.hidden = false;
    dashboardView.hidden = true;
    userNav.hidden = true;
    switchTab("tab-login");
    showStatus("You have been logged out securely.", "success");
  }
});

// Dashboard rendering
async function enterDashboard() {
  stopCamera("login");
  authView.hidden = true;
  dashboardView.hidden = false;
  userNav.hidden = false;
  updateUserUI();
  await loadVaultFiles();
}

function updateUserUI() {
  const user = state.user;
  if (!user) return;
  navUsername.textContent = `@${user.username}`;

  const stat2fa = document.getElementById("stat-2fa");
  const totpBadge = document.getElementById("totp-badge");
  const setupTotpBtn = document.getElementById("setup-totp-btn");
  const disableTotpBtn = document.getElementById("disable-totp-btn");

  if (user.totp_enabled) {
    stat2fa.textContent = "Enabled";
    totpBadge.textContent = "Enabled";
    totpBadge.className = "badge badge-success";
    setupTotpBtn.hidden = true;
    disableTotpBtn.hidden = false;
  } else {
    stat2fa.textContent = "Disabled";
    totpBadge.textContent = "Disabled";
    totpBadge.className = "badge";
    setupTotpBtn.hidden = false;
    disableTotpBtn.hidden = true;
  }

  const statFace = document.getElementById("stat-face");
  const faceBadge = document.getElementById("face-badge");
  const removeFaceBtn = document.getElementById("remove-face-btn");

  if (user.face_enabled) {
    statFace.textContent = "Enrolled";
    faceBadge.textContent = "Enrolled";
    faceBadge.className = "badge badge-success";
    removeFaceBtn.hidden = false;
  } else {
    statFace.textContent = "Not Enrolled";
    faceBadge.textContent = "Not Enrolled";
    faceBadge.className = "badge";
    removeFaceBtn.hidden = true;
  }
}

async function loadVaultFiles() {
  try {
    const data = await apiFetch("/api/vault/files");
    state.files = data.files || [];
    document.getElementById("stat-files").textContent = String(data.stats.total_files);
    document.getElementById("stat-size").textContent = formatBytes(data.stats.total_original_bytes);
    renderFilesTable();
  } catch (err) {
    showStatus(err.message, "error");
  }
}

function renderFilesTable() {
  const query = document.getElementById("file-search-input").value.trim().toLowerCase();
  const filtered = state.files.filter((f) =>
    f.original_name.toLowerCase().includes(query)
  );

  const emptyEl = document.getElementById("files-empty");
  const wrapEl = document.getElementById("files-table-wrap");
  const tbody = document.getElementById("files-tbody");
  tbody.innerHTML = "";

  if (filtered.length === 0) {
    emptyEl.hidden = false;
    wrapEl.hidden = true;
    return;
  }

  emptyEl.hidden = true;
  wrapEl.hidden = false;

  for (const file of filtered) {
    const tr = document.createElement("tr");

    const nameTd = document.createElement("td");
    nameTd.textContent = file.original_name;

    const sizeTd = document.createElement("td");
    sizeTd.textContent = formatBytes(file.original_size);

    const hashTd = document.createElement("td");
    hashTd.className = "hash-cell";
    hashTd.textContent = `${file.sha256_hash.slice(0, 12)}…`;

    const dateTd = document.createElement("td");
    dateTd.textContent = file.created_at ? new Date(file.created_at).toLocaleDateString() : "—";

    const actionsTd = document.createElement("td");
    actionsTd.className = "actions-col";
    const actionsDiv = document.createElement("div");
    actionsDiv.className = "row-actions";

    const dlBtn = document.createElement("button");
    dlBtn.type = "button";
    dlBtn.className = "btn btn-secondary btn-sm";
    dlBtn.textContent = "Decrypt";
    dlBtn.addEventListener("click", () => downloadVaultFile(file));

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn btn-danger btn-sm";
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", () => confirmDeleteFile(file));

    actionsDiv.append(dlBtn, delBtn);
    actionsTd.appendChild(actionsDiv);

    tr.append(nameTd, sizeTd, hashTd, dateTd, actionsTd);
    tbody.appendChild(tr);
  }
}

document.getElementById("file-search-input").addEventListener("input", renderFilesTable);
document.getElementById("file-search-form").addEventListener("submit", (e) => e.preventDefault());

// File Upload + Drag & Drop
const fileInput = document.getElementById("vault-file-input");
const dropzone = document.getElementById("dropzone");
const selectedFileLabel = document.getElementById("selected-file-name");

fileInput.addEventListener("change", () => {
  const f = fileInput.files?.[0];
  selectedFileLabel.textContent = f
    ? `${f.name} (${formatBytes(f.size)})`
    : "Max 25 MB. Encrypted with Fernet before saving.";
});

dropzone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropzone.classList.add("dragover");
});

dropzone.addEventListener("dragleave", () => {
  dropzone.classList.remove("dragover");
});

dropzone.addEventListener("drop", (e) => {
  e.preventDefault();
  dropzone.classList.remove("dragover");
  if (e.dataTransfer?.files?.length) {
    fileInput.files = e.dataTransfer.files;
    fileInput.dispatchEvent(new Event("change"));
  }
});

document.getElementById("upload-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  clearStatus();
  const file = fileInput.files?.[0];
  if (!file) {
    showStatus("Please select a file to upload.", "error");
    return;
  }

  const btn = document.getElementById("upload-submit-btn");
  btn.disabled = true;
  try {
    const formData = new FormData();
    formData.append("file", file);
    await apiFetch("/api/vault/upload", {
      method: "POST",
      body: formData,
    });
    fileInput.value = "";
    selectedFileLabel.textContent = "Max 25 MB. Encrypted with Fernet before saving.";
    await loadVaultFiles();
    showStatus(`"${file.name}" encrypted and stored in your vault.`, "success");
  } catch (err) {
    showStatus(err.message, "error");
  } finally {
    btn.disabled = false;
  }
});

async function downloadVaultFile(file) {
  clearStatus();
  try {
    const res = await apiFetch(`/api/vault/download/${file.id}`, { method: "GET" });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.original_name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch (err) {
    showStatus(err.message, "error");
  }
}

// Delete Dialog
const deleteDialog = document.getElementById("delete-dialog");
let pendingDeleteFile = null;

function confirmDeleteFile(file) {
  pendingDeleteFile = file;
  document.getElementById("delete-dialog-desc").textContent =
    `Permanently delete "${file.original_name}" from your encrypted vault?`;
  deleteDialog.showModal();
}

deleteDialog.addEventListener("close", async () => {
  const action = deleteDialog.returnValue;
  deleteDialog.returnValue = "";
  if (action !== "delete" || !pendingDeleteFile) {
    pendingDeleteFile = null;
    return;
  }
  const target = pendingDeleteFile;
  pendingDeleteFile = null;
  try {
    await apiFetch(`/api/vault/files/${target.id}`, { method: "DELETE" });
    await loadVaultFiles();
    showStatus(`Deleted "${target.original_name}".`, "success");
  } catch (err) {
    showStatus(err.message, "error");
  }
});

// TOTP Setup Dialog
const totpDialog = document.getElementById("totp-dialog");
document.getElementById("setup-totp-btn").addEventListener("click", async () => {
  clearStatus();
  try {
    const data = await apiFetch("/api/security/totp/setup", { method: "POST" });
    document.getElementById("totp-qr-img").src = data.qr_code;
    document.getElementById("totp-manual-secret").textContent = data.manual_secret;
    document.getElementById("totp-setup-code").value = "";
    totpDialog.showModal();
  } catch (err) {
    showStatus(err.message, "error");
  }
});

document.getElementById("close-totp-dialog").addEventListener("click", () => {
  totpDialog.close();
});

document.getElementById("totp-verify-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const code = document.getElementById("totp-setup-code").value.trim();
  try {
    await apiFetch("/api/security/totp/verify", {
      method: "POST",
      body: JSON.stringify({ code }),
    });
    state.user.totp_enabled = true;
    updateUserUI();
    totpDialog.close();
    showStatus("Two-factor authentication is now enabled.", "success");
  } catch (err) {
    showStatus(err.message, "error");
  }
});

// Disable TOTP Dialog
const disableTotpDialog = document.getElementById("disable-totp-dialog");
document.getElementById("disable-totp-btn").addEventListener("click", () => {
  document.getElementById("disable-totp-password").value = "";
  disableTotpDialog.showModal();
});

document.getElementById("close-disable-totp-dialog").addEventListener("click", () => {
  disableTotpDialog.close();
});

document.getElementById("disable-totp-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const password = document.getElementById("disable-totp-password").value;
  try {
    await apiFetch("/api/security/totp/disable", {
      method: "POST",
      body: JSON.stringify({ password }),
    });
    state.user.totp_enabled = false;
    updateUserUI();
    disableTotpDialog.close();
    showStatus("Two-factor authentication disabled.", "success");
  } catch (err) {
    showStatus(err.message, "error");
  }
});

// Face Enroll Dialog
const faceEnrollDialog = document.getElementById("face-enroll-dialog");
document.getElementById("open-face-enroll-btn").addEventListener("click", () => {
  state.enrollFaceDataUrl = null;
  document.getElementById("save-face-btn").disabled = true;
  document.getElementById("enroll-face-preview").hidden = true;
  document.getElementById("enroll-camera-placeholder").hidden = false;
  faceEnrollDialog.showModal();
});

document.getElementById("close-face-dialog").addEventListener("click", () => {
  stopCamera("enroll");
  faceEnrollDialog.close();
});

faceEnrollDialog.addEventListener("close", () => {
  stopCamera("enroll");
});

document.getElementById("save-face-btn").addEventListener("click", async () => {
  if (!state.enrollFaceDataUrl) return;
  const btn = document.getElementById("save-face-btn");
  btn.disabled = true;
  try {
    await apiFetch("/api/security/face/enroll", {
      method: "POST",
      body: JSON.stringify({ image: state.enrollFaceDataUrl }),
    });
    state.user.face_enabled = true;
    updateUserUI();
    faceEnrollDialog.close();
    showStatus("Face recognition profile enrolled successfully.", "success");
  } catch (err) {
    showStatus(err.message, "error");
  } finally {
    btn.disabled = false;
  }
});

document.getElementById("remove-face-btn").addEventListener("click", async () => {
  clearStatus();
  try {
    await apiFetch("/api/security/face", { method: "DELETE" });
    state.user.face_enabled = false;
    updateUserUI();
    showStatus("Face recognition profile removed.", "success");
  } catch (err) {
    showStatus(err.message, "error");
  }
});

// Bootstrap session if token exists
(async function init() {
  if (!state.token) return;
  try {
    const data = await apiFetch("/api/auth/me");
    state.user = data.user;
    await enterDashboard();
  } catch {
    setSession(null, null);
  }
})();
