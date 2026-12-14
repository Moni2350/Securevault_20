import base64
import hashlib
import io
import secrets
from datetime import datetime, timedelta, timezone

import bcrypt
import pyotp
import qrcode
from cryptography.fernet import Fernet, InvalidToken
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer

from config import Config

_fernet = Fernet(Config.FERNET_KEY)
_serializer = URLSafeTimedSerializer(Config.SECRET_KEY, salt="securevault-auth")
_pre_auth_serializer = URLSafeTimedSerializer(Config.SECRET_KEY, salt="securevault-pre-auth")


def hash_password(password: str) -> str:
    """Hash a plaintext password using bcrypt."""
    hashed = bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt(rounds=12))
    return hashed.decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    """Verify a plaintext password against a stored bcrypt hash."""
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))
    except Exception:
        return False


def encrypt_bytes(raw_data: bytes) -> bytes:
    """Encrypt raw file bytes using Fernet symmetric encryption."""
    return _fernet.encrypt(raw_data)


def decrypt_bytes(encrypted_data: bytes) -> bytes:
    """Decrypt Fernet-encrypted file bytes."""
    try:
        return _fernet.decrypt(encrypted_data)
    except InvalidToken as exc:
        raise ValueError("Unable to decrypt file with configured Fernet key.") from exc


def sha256_hex(raw_data: bytes) -> str:
    """Compute SHA-256 hex digest of raw bytes."""
    return hashlib.sha256(raw_data).hexdigest()


def generate_otp_secret() -> str:
    """Generate a new Base32 TOTP secret."""
    return pyotp.random_base32()


def build_qr_data_uri(account_name: str, otp_secret: str) -> str:
    """Generate a PNG QR code data URI for authenticator apps."""
    totp = pyotp.TOTP(otp_secret)
    uri = totp.provisioning_uri(name=account_name, issuer_name="SecureVault")
    qr = qrcode.QRCode(version=1, box_size=8, border=2)
    qr.add_data(uri)
    qr.make(fit=True)
    img = qr.make_image(fill_color="#0f172a", back_color="#ffffff")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    encoded = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{encoded}"


def verify_otp(otp_secret: str, code: str) -> bool:
    """Verify a 6-digit TOTP code with a 1-step clock skew tolerance."""
    cleaned = (code or "").strip().replace(" ", "")
    if not cleaned.isdigit() or len(cleaned) != 6:
        return False
    totp = pyotp.TOTP(otp_secret)
    return totp.verify(cleaned, valid_window=1)


def create_auth_token(user_id: int) -> tuple[str, str, datetime]:
    """Create a signed session token, its unique JTI, and UTC expiry datetime."""
    jti = secrets.token_hex(24)
    expires_at = datetime.now(timezone.utc) + timedelta(seconds=Config.TOKEN_EXPIRY_SECONDS)
    token = _serializer.dumps({"uid": user_id, "jti": jti})
    return token, jti, expires_at.replace(tzinfo=None)


def verify_auth_token(token: str) -> dict | None:
    """Validate signature and age of an auth token."""
    try:
        data = _serializer.loads(token, max_age=Config.TOKEN_EXPIRY_SECONDS)
        if isinstance(data, dict) and "uid" in data and "jti" in data:
            return data
        return None
    except (BadSignature, SignatureExpired):
        return None


def create_pre_auth_token(user_id: int, method: str) -> str:
    """Create a short-lived token bridging primary auth to 2FA verification."""
    return _pre_auth_serializer.dumps({"uid": user_id, "method": method})


def verify_pre_auth_token(token: str) -> dict | None:
    """Validate a short-lived pre-auth token."""
    try:
        data = _pre_auth_serializer.loads(token, max_age=Config.PRE_AUTH_EXPIRY_SECONDS)
        if isinstance(data, dict) and "uid" in data:
            return data
        return None
    except (BadSignature, SignatureExpired):
        return None
