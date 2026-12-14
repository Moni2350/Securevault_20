# SecureVault

A zero-trust, encrypted personal file vault built with **HTML/CSS/JavaScript**, **Python Flask**, and **MySQL**.

## Features

- **User Registration & Login**: Passwords hashed with `bcrypt` and stateless JWT authentication with server-side `token_version` revocation on logout.
- **Face Recognition Authentication**: Lightweight OpenCV Haar Cascade face detection + normalized intensity/gradient cosine similarity matching (no large ML models). Supports live webcam capture and photo upload fallback.
- **OTP 2FA with QR Code**: RFC 6238 TOTP two-factor authentication via `pyotp` and `qrcode`, compatible with Google Authenticator, Authy, and 1Password.
- **Fernet File Encryption**: Every user receives a unique Fernet key wrapped with the master `FERNET_MASTER_KEY`. Files are encrypted before being written to disk and decrypted on authenticated download.
- **Responsive Modern UI**: Accessible HTML5 (`<dialog>`, `<search>`, `aria-live`, password visibility toggles) and dark glassmorphic CSS.
- **Deployment Ready**: Backend configured for **Render** (`Procfile`, `render.yaml`, `gunicorn`), Frontend configured for **Vercel** (`vercel.json`, `config.js`).

## Project Structure

```text
SecureVault/
├── .env.example
├── .gitignore
├── README.md
├── render.yaml
├── backend/
│   ├── app.py
│   ├── config.py
│   ├── db.py
│   ├── schema.sql
│   ├── requirements.txt
│   ├── Procfile
│   ├── routes/
│   │   ├── auth_routes.py
│   │   ├── security_routes.py
│   │   └── vault_routes.py
│   └── utils/
│       ├── auth_middleware.py
│       ├── crypto.py
│       ├── face_auth.py
│       └── otp_auth.py
└── frontend/
    ├── config.js
    ├── index.html
    ├── styles.css
    ├── app.js
    └── vercel.json
```

## Local Setup & Running

1. **Create a virtual environment and install dependencies:**
   ```powershell
   cd C:\Users\monim\.gemini\antigravity\scratch\SecureVault
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   python -m pip install -r backend/requirements.txt
   ```

2. **Configure environment variables:**
   Copy `.env.example` to `.env` and set your MySQL credentials and secrets.

3. **Initialize MySQL & start the Flask server:**
   ```powershell
   cd backend
   python app.py
   ```
   `app.py` automatically creates the `securevault` database and tables if they don't exist, and serves both the API and frontend at `http://127.0.0.1:5000`.

## Deploying to Render (Backend) & Vercel (Frontend)

1. **Render (Backend):**
   - Push this repository to GitHub.
   - Create a Web Service on Render (or use `render.yaml`) with root directory `backend`.
   - Set `FERNET_MASTER_KEY`, `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE`, and `FRONTEND_URL` (your Vercel URL).
2. **Vercel (Frontend):**
   - Update `API_BASE_URL` in `frontend/config.js` to your Render service URL.
   - Deploy the `frontend` directory to Vercel.
