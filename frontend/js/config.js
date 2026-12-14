// Automatically use same-origin when served by Flask locally,
// or set your deployed Render backend URL here when hosting frontend on Vercel.
(function () {
  const isLocal =
    window.location.hostname === "127.0.0.1" ||
    window.location.hostname === "localhost";

  window.SECUREVAULT_CONFIG = {
    API_BASE: isLocal ? "" : "https://your-securevault-backend.onrender.com",
  };
})();
