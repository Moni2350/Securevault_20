(function () {
  const { apiFetch, getToken, setSession } = window.VaultAPI;

  if (getToken()) {
    window.location.href = "/dashboard";
    return;
  }

  const tabs = {
    login: document.getElementById("tab-login"),
    register: document.getElementById("tab-register"),
    face: document.getElementById("tab-face"),
  };
  const forms = {
    login: document.getElementById("login-form"),
    register: document.getElementById("register-form"),
    face: document.getElementById("face-form"),
    otp: document.getElementById("otp-form"),
  };
  const feedback = document.getElementById("auth-feedback");

  let preAuthToken = "";
  let camStream = null;

  function setFeedback(msg, type = "error") {
    feedback.textContent = msg || "";
    feedback.className = `feedback ${msg ? type : ""}`;
  }

  function stopCamera() {
    if (camStream) {
      camStream.getTracks().forEach((t) => t.stop());
      camStream = null;
    }
    const video = document.getElementById("face-video");
    if (video) video.srcObject = null;
    document.getElementById("face-placeholder").classList.remove("hidden");
    document.getElementById("face-submit").disabled = true;
  }

  function switchTab(mode) {
    setFeedback("");
    if (mode !== "face") stopCamera();
    forms.otp.classList.add("hidden");

    Object.entries(tabs).forEach(([key, btn]) => {
      const active = key === mode;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
      forms[key].classList.toggle("hidden", !active);
    });
  }

  tabs.login.addEventListener("click", () => switchTab("login"));
  tabs.register.addEventListener("click", () => switchTab("register"));
  tabs.face.addEventListener("click", () => switchTab("face"));

  function showOtpChallenge(token) {
    preAuthToken = token;
    forms.login.classList.add("hidden");
    forms.register.classList.add("hidden");
    forms.face.classList.add("hidden");
    stopCamera();
    forms.otp.classList.remove("hidden");
    document.getElementById("otp-code").value = "";
    document.getElementById("otp-code").focus();
    setFeedback("");
  }

  document.getElementById("otp-back").addEventListener("click", () => {
    preAuthToken = "";
    switchTab("login");
  });

  // Password Login
  forms.login.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!forms.login.reportValidity()) return;
    const btn = document.getElementById("login-submit");
    btn.disabled = true;
    setFeedback("");

    try {
      const data = await apiFetch("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({
          identifier: document.getElementById("login-identifier").value.trim(),
          password: document.getElementById("login-password").value,
        }),
      });

      if (data.requires_2fa) {
        showOtpChallenge(data.pre_auth_token);
      } else {
        setSession(data.token, data.user);
        window.location.href = "/dashboard";
      }
    } catch (err) {
      setFeedback(err.message, "error");
    } finally {
      btn.disabled = false;
    }
  });

  // Register
  forms.register.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!forms.register.reportValidity()) return;
    const btn = document.getElementById("register-submit");
    btn.disabled = true;
    setFeedback("");

    try {
      const data = await apiFetch("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({
          username: document.getElementById("reg-username").value.trim(),
          email: document.getElementById("reg-email").value.trim(),
          password: document.getElementById("reg-password").value,
        }),
      });

      setSession(data.token, data.user);
      const qrDialog = document.getElementById("reg-qr-dialog");
      document.getElementById("reg-qr-img").src = data.otp_setup.qr_data_uri;
      document.getElementById("reg-qr-secret").textContent = data.otp_setup.secret;
      qrDialog.showModal();
    } catch (err) {
      setFeedback(err.message, "error");
    } finally {
      btn.disabled = false;
    }
  });

  // Post-registration 2FA modal
  document.getElementById("reg-qr-skip").addEventListener("click", () => {
    window.location.href = "/dashboard";
  });

  document.getElementById("reg-qr-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = document.getElementById("reg-otp-code").value.trim();
    const btn = document.getElementById("reg-qr-verify");
    btn.disabled = true;
    try {
      await apiFetch("/api/auth/2fa/enable", {
        method: "POST",
        body: JSON.stringify({ otp_code: code }),
      });
      window.location.href = "/dashboard";
    } catch (err) {
      alert(err.message);
      btn.disabled = false;
    }
  });

  // 2FA Challenge Verification
  forms.otp.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!forms.otp.reportValidity()) return;
    const btn = document.getElementById("otp-submit");
    btn.disabled = true;
    setFeedback("");

    try {
      const data = await apiFetch("/api/auth/2fa/verify-login", {
        method: "POST",
        body: JSON.stringify({
          pre_auth_token: preAuthToken,
          otp_code: document.getElementById("otp-code").value.trim(),
        }),
      });
      setSession(data.token, data.user);
      window.location.href = "/dashboard";
    } catch (err) {
      setFeedback(err.message, "error");
    } finally {
      btn.disabled = false;
    }
  });

  // Face ID Camera & Login
  document.getElementById("start-face-cam").addEventListener("click", async () => {
    setFeedback("");
    try {
      camStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
      });
      const video = document.getElementById("face-video");
      video.srcObject = camStream;
      document.getElementById("face-placeholder").classList.add("hidden");
      document.getElementById("face-submit").disabled = false;
    } catch (err) {
      setFeedback("Camera access denied or unavailable.", "error");
    }
  });

  forms.face.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!forms.face.reportValidity()) return;

    const video = document.getElementById("face-video");
    const canvas = document.getElementById("face-canvas");
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
    const faceImage = canvas.toDataURL("image/jpeg", 0.9);

    const btn = document.getElementById("face-submit");
    btn.disabled = true;
    setFeedback("");

    try {
      const data = await apiFetch("/api/auth/face/login", {
        method: "POST",
        body: JSON.stringify({
          identifier: document.getElementById("face-identifier").value.trim(),
          face_image: faceImage,
        }),
      });

      if (data.requires_2fa) {
        showOtpChallenge(data.pre_auth_token);
      } else {
        stopCamera();
        setSession(data.token, data.user);
        window.location.href = "/dashboard";
      }
    } catch (err) {
      setFeedback(err.message, "error");
    } finally {
      btn.disabled = false;
    }
  });
})();
