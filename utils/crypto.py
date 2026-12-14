import hashlib
import bcrypt
from cryptography.fernet import Fernet
from config import Config

_master_fernet = Fernet(Config.FERNET_MASTER_KEY.encode("utf-8"))


def hash_password(password: str) -> str:
    salt = bcrypt.gensalt(rounds=12)
    return bcrypt.hashpw(password.encode("utf-8"), salt).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))


def generate_encrypted_user_key() -> str:
    """Generate a per-user Fernet key and wrap it with the master Fernet key."""
    raw_user_key = Fernet.generate_key()
    return _master_fernet.encrypt(raw_user_key).decode("utf-8")


def get_user_fernet(vault_key_enc: str) -> Fernet:
    raw_user_key = _master_fernet.decrypt(vault_key_enc.encode("utf-8"))
    return Fernet(raw_user_key)


def encrypt_secret(plaintext: str) -> str:
    return _master_fernet.encrypt(plaintext.encode("utf-8")).decode("utf-8")


def decrypt_secret(ciphertext: str) -> str:
    return _master_fernet.decrypt(ciphertext.encode("utf-8")).decode("utf-8")


def encrypt_file_bytes(data: bytes, vault_key_enc: str) -> bytes:
    return get_user_fernet(vault_key_enc).encrypt(data)


def decrypt_file_bytes(token: bytes, vault_key_enc: str) -> bytes:
    return get_user_fernet(vault_key_enc).decrypt(token)


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()
