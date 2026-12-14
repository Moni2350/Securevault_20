(function () {
  const { apiFetch, clearSession, getApiBase, getToken, showToast } = window.VaultAPI;

  if (!getToken()) {
    window.location.href = "/";
    return;
  }

  let currentUser = null;
  let allFiles = [];
  let pendingDeleteId = null;
  let enrollStream = null;

  const filesTbody = document.getElementById("files-tbody");
  const fileInput = document.getElementById("file-input");
  const uploadBtn = document.getElementById("upload-btn");
  const fileLabelText = document.getElementById("file-label-text");
  const dropArea = document.getElementById("drop-area");
  const securityDialog = document.getElementById("security-dialog");
  const deleteDialog = document.getElementById("delete-dialog");

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function formatDate(iso) {
    if (!iso) return "—";
    return new Date(iso).toLocaleString();
  }

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
  }

  async function loadProfile() {
    const data = await apiFetch("/api/auth/me");
    currentUser = data.user;
    document.getElementById("user-greeting").textContent = `@${currentUser.username}`;
    document.getElementById("stat-2fa").textContent = currentUser.otp_enabled ? "Enabled" : "Off";
    document.getElementById("stat-face").textContent = currentUser.face_enabled ? "Enrolled" : "Not Set";
  }

  function renderFiles(list) {
    if (!list.length) {
      filesTbody.innerHTML =
        '<tr><td colspan="5" class="empty-state">No encrypted files found. Upload one above!</td></tr>';
      return;
    }

    filesTbody.innerHTML = list
      .map(
        (f) => `
      <tr>
        <td>${escapeHtml(f.original_filename)}</td>
        <td>${formatBytes(f.file_size)}</td>
        <td class="hash-cell" title="${escapeHtml(f.sha256_hash)}">${escapeHtml(f.sha256_hash.slice(0, 14))}…</td>
        <td>${escapeHtml(formatDate(f.created_at))}</td>
        <td class="actions-cell">
          <button type="button" class="btn btn-secondary btn-sm" data-download="${f.id}" data-name="${escapeHtml(f.original_filename)}">
            Download
          </button>
          <button type="button" class="btn btn-danger btn-sm" data-delete="${f.id}" data-name="${escapeHtml(f.original_filename)}">
            Delete
          </button>
        </td>
      </tr>`
      )
      .join("");
  }

  async function loadFiles() {
    const data = await apiFetch("/api/files");
    allFiles = data.files || [];
    const totalSize = allFiles.reduce((acc, f) => acc + (f.file_size || 0), 0);
    document.getElementById("stat-files").textContent = String(allFiles.length);
    document.getElementById("stat-size").textContent = formatBytes(totalSize);
    applySearch();
  }

  function applySearch() {
    const q = document.getElementById("file-search").value.trim().toLowerCase();
    const filtered = q
      ? allFiles.filter((f) => f.original_filename.toLowerCase().includes(q))
      : allFiles;
    renderFiles(filtered);
  }

  document.getElementById("file-search").addEventListener("input", applySearch);

  // Drag & drop + file selection
  function handleSelectedFile(file) {
    if (!file) {
      uploadBtn.disabled = true;
      fileLabelText.textContent = "Drag & drop a file here, or click to browse (max 25 MB)";
      return;
    }
    fileLabelText.textContent = `Selected: ${file.name} (${formatBytes(file.size)})`;
    uploadBtn.disabled = false;
  }

  fileInput.addEventListener("change", () => {
    handleSelectedFile(fileInput.files[0]);
  });

  ["dragenter", "dragover"].forEach((ev) => {
    dropArea.addEventListener(ev, (e) => {
      e.preventDefault();
      dropArea.classList.add("dragover");
    });
  });

  ["dragleave", "drop"].forEach((ev) => {
    dropArea.addEventListener(ev, (e) => {
      e.preventDefault();
      dropArea.classList.remove("dragover");
    });
  });

  dropArea.addEventListener("drop", (e) => {
    const file = e.dataTransfer.files[0];
    if (file) {
      const dt = new DataTransfer();
      dt.items.add(file);
      fileInput.files = dt.files;
      handleSelectedFile(file);
    }
  });

  document.getElementById("upload-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const file = fileInput.files[0];
    if (!file) return;

    uploadBtn.disabled = true;
    uploadBtn.textContent = "Encrypting...";

    try {
      const fd = new FormData();
      fd.append("file", file);
      await apiFetch("/api/files/upload", { method: "POST", body: fd });
      showToast("File encrypted & stored in vault.", "success");
      fileInput.value = "";
      handleSelectedFile(null);
      await loadFiles();
    } catch (err) {
      showToast(err.message, "error");
      uploadBtn.disabled = false;
    } finally {
      uploadBtn.textContent = "Encrypt & Upload";
    }
  });

  // File Download & Delete actions
  filesTbody.addEventListener("click", async (e) => {
    const dlBtn = e.target.closest("[data-download]");
    if (dlBtn) {
      const id = dlBtn.dataset.download;
      const name = dlBtn.dataset.name;
      dlBtn.disabled = true;
      try {
        const resp = await fetch(`${getApiBase()}/api/files/${id}/download`, {
          headers: { Authorization: `Bearer ${getToken()}` },
        });
        if (!resp.ok) {
          const errJson = await resp.json().catch(() => ({}));
          throw new Error(errJson.error || "Download failed.");
        }
        const blob = await resp.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        showToast("File decrypted & downloaded.", "success");
      } catch (err) {
        showToast(err.message, "error");
      } finally {
        dlBtn.disabled = false;
      }
      return;
    }

    const delBtn = e.target.closest("[data-delete]");
    if (delBtn) {
      pendingDeleteId = delBtn.dataset.delete;
      document.getElementById("del-dialog-msg").textContent =
        `Permanently delete "${delBtn.dataset.name}" from your encrypted vault?`;
      deleteDialog.showModal();
    }
  });

  document.getElementById("del-cancel-btn").addEventListener("click", () => {
    pendingDeleteId = null;
    deleteDialog.close();
  });

  document.getElementById("del-confirm-btn").addEventListener("click", async () => {
    if (!pendingDeleteId) return;
    const btn = document.getElementById("del-confirm-btn");
    btn.disabled = true;
    try {
      await apiFetch(`/api/files/${pendingDeleteId}`, { method: "DELETE" });
      showToast("File deleted.", "success");
      deleteDialog.close();
      await loadFiles();
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      btn.disabled = false;
      pendingDeleteId = null;
    }
  });

  // Security Settings Modal (2FA QR + Face ID)
  function stopEnrollCam() {
    if (enrollStream) {
      enrollStream.getTracks().forEach((t) => t.stop());
      enrollStream = null;
    }
    const video = document.getElementById("enroll-video");
    if (video) video.srcObject = null;
    document.getElementById("enroll-placeholder").classList.remove("hidden");
    document.getElementById("capture-enroll-btn").disabled = true;
  }

  async function refreshSecurityModal() {
    const setup = await apiFetch("/api/auth/2fa/setup");
    const status2fa = document.getElementById("sec-2fa-status");
    const setupBox = document.getElementById("sec-2fa-setup");
    const disableForm = document.getElementById("disable-2fa-form");

    if (setup.otp_enabled) {
      status2fa.textContent = "2FA is currently ENABLED on your account.";
      setupBox.classList.add("hidden");
      disableForm.classList.remove("hidden");
    } else {
      status2fa.textContent = "Scan the QR code in your authenticator app and enter the 6-digit code.";
      document.getElementById("sec-qr-img").src = setup.qr_data_uri;
      document.getElementById("sec-qr-secret").textContent = setup.secret;
      setupBox.classList.remove("hidden");
      disableForm.classList.add("hidden");
    }

    const faceStatus = document.getElementById("sec-face-status");
    const disableFaceBtn = document.getElementById("disable-face-btn");
    if (currentUser.face_enabled) {
      faceStatus.textContent = "Face ID is ENROLLED. You can re-enroll or remove it.";
      disableFaceBtn.classList.remove("hidden");
    } else {
      faceStatus.textContent = "Face ID is not enrolled yet.";
      disableFaceBtn.classList.add("hidden");
    }
  }

  document.getElementById("open-security-btn").addEventListener("click", async () => {
    try {
      await refreshSecurityModal();
      securityDialog.showModal();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("close-security-btn").addEventListener("click", () => {
    stopEnrollCam();
    securityDialog.close();
  });

  securityDialog.addEventListener("close", stopEnrollCam);

  document.getElementById("enable-2fa-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = document.getElementById("enable-otp-input").value.trim();
    try {
      await apiFetch("/api/auth/2fa/enable", {
        method: "POST",
        body: JSON.stringify({ otp_code: code }),
      });
      document.getElementById("enable-otp-input").value = "";
      showToast("2FA enabled!", "success");
      await loadProfile();
      await refreshSecurityModal();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("disable-2fa-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const pw = document.getElementById("disable-2fa-pw").value;
    try {
      await apiFetch("/api/auth/2fa/disable", {
        method: "POST",
        body: JSON.stringify({ password: pw }),
      });
      document.getElementById("disable-2fa-pw").value = "";
      showToast("2FA disabled.", "success");
      await loadProfile();
      await refreshSecurityModal();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("start-enroll-cam").addEventListener("click", async () => {
    try {
      enrollStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
      });
      document.getElementById("enroll-video").srcObject = enrollStream;
      document.getElementById("enroll-placeholder").classList.add("hidden");
      document.getElementById("capture-enroll-btn").disabled = false;
    } catch {
      showToast("Camera access denied or unavailable.", "error");
    }
  });

  document.getElementById("capture-enroll-btn").addEventListener("click", async () => {
    const video = document.getElementById("enroll-video");
    const canvas = document.getElementById("enroll-canvas");
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
    const faceImage = canvas.toDataURL("image/jpeg", 0.9);

    const btn = document.getElementById("capture-enroll-btn");
    btn.disabled = true;
    try {
      await apiFetch("/api/auth/face/enroll", {
        method: "POST",
        body: JSON.stringify({ face_image: faceImage }),
      });
      showToast("Face ID enrolled!", "success");
      stopEnrollCam();
      await loadProfile();
      await refreshSecurityModal();
    } catch (err) {
      showToast(err.message, "error");
      btn.disabled = false;
    }
  });

  document.getElementById("disable-face-btn").addEventListener("click", async () => {
    try {
      await apiFetch("/api/auth/face/disable", { method: "POST" });
      showToast("Face ID removed.", "success");
      await loadProfile();
      await refreshSecurityModal();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // Logout
  document.getElementById("logout-btn").addEventListener("click", async () => {
    try {
      await apiFetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Clear local session regardless
    } finally {
      clearSession();
      window.location.href = "/";
    }
  });

  // Initial load
  Promise.all([loadProfile(), loadFiles()]).catch((err) => {
    showToast(err.message, "error");
  });
})();
