// Configure your Render backend URL here when deploying frontend to Vercel.
// Locally (when served by Flask), window.location.origin is used automatically.
window.SECUREVAULT_CONFIG = {
  API_BASE_URL:
    window.location.hostname === "127.0.0.1" ||
    window.location.hostname === "localhost"
      ? window.location.origin
      : "https://your-securevault-backend.onrender.com",
};
