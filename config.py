import os
from pathlib import Path
from dotenv import load_dotenv
from cryptography.fernet import Fernet

BASE_DIR = Path(__file__).resolve().parent
ROOT_DIR = BASE_DIR.parent

# Load .env from project root if present, then backend/.env
load_dotenv(ROOT_DIR / ".env")
load_dotenv(BASE_DIR / ".env")


def _get_or_create_fernet_key() -> str:
    env_key = os.getenv("FERNET_MASTER_KEY", "").strip()
    if env_key:
        # Validate key format
        Fernet(env_key.encode("utf-8"))
        return env_key

    key_file = BASE_DIR / ".fernet_dev.key"
    if key_file.exists():
        return key_file.read_text(encoding="utf-8").strip()

    generated = Fernet.generate_key().decode("utf-8")
    if os.getenv("FLASK_ENV", "development") != "production":
        key_file.write_text(generated, encoding="utf-8")
    return generated


class Config:
    FLASK_ENV = os.getenv("FLASK_ENV", "development")
    DEBUG = FLASK_ENV == "development"
    PORT = int(os.getenv("PORT", "5000"))

    SECRET_KEY = os.getenv("SECRET_KEY", "dev-secret-key-change-in-production")
    JWT_SECRET_KEY = os.getenv("JWT_SECRET_KEY", "dev-jwt-secret-change-in-production")
    JWT_EXPIRY_HOURS = int(os.getenv("JWT_EXPIRY_HOURS", "12"))

    FERNET_MASTER_KEY = _get_or_create_fernet_key()

    MYSQL_HOST = os.getenv("MYSQL_HOST", "127.0.0.1")
    MYSQL_PORT = int(os.getenv("MYSQL_PORT", "3306"))
    MYSQL_USER = os.getenv("MYSQL_USER", "root")
    MYSQL_PASSWORD = os.getenv("MYSQL_PASSWORD", "")
    MYSQL_DATABASE = os.getenv("MYSQL_DATABASE", "securevault")

    FRONTEND_ORIGINS = [
        origin.strip()
        for origin in os.getenv(
            "FRONTEND_URL", "http://127.0.0.1:5000,http://localhost:5000"
        ).split(",")
        if origin.strip()
    ]

    MAX_CONTENT_LENGTH_MB = int(os.getenv("MAX_CONTENT_LENGTH_MB", "25"))
    MAX_CONTENT_LENGTH = MAX_CONTENT_LENGTH_MB * 1024 * 1024

    UPLOAD_FOLDER = Path(os.getenv("UPLOAD_FOLDER", str(BASE_DIR / "uploads")))
    if not UPLOAD_FOLDER.is_absolute():
        UPLOAD_FOLDER = BASE_DIR / UPLOAD_FOLDER
    UPLOAD_FOLDER.mkdir(parents=True, exist_ok=True)
