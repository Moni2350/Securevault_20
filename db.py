
from contextlib import contextmanager
from pathlib import Path
import ssl
import os

import pymysql
from pymysql.cursors import DictCursor

from config import Config


BASE_DIR = Path(__file__).resolve().parent


def get_ssl_context():
    """Create a verified SSL connection for Aiven MySQL."""

    ca_file = os.getenv(
        "MYSQL_SSL_CA",
        str(BASE_DIR / "certs" / "ca.pem")
    )

    if not Path(ca_file).is_file():
        raise RuntimeError(
            f"MySQL CA certificate not found: {ca_file}"
        )

    return ssl.create_default_context(cafile=ca_file)


def get_connection(include_db=True):

    params = {
        "host": Config.MYSQL_HOST,
        "port": Config.MYSQL_PORT,
        "user": Config.MYSQL_USER,
        "password": Config.MYSQL_PASSWORD,
        "charset": "utf8mb4",
        "cursorclass": DictCursor,
        "autocommit": False,
        "connect_timeout": 15,
        "read_timeout": 30,
        "write_timeout": 30,
        "ssl": get_ssl_context()
    }

    if include_db:
        params["database"] = Config.MYSQL_DATABASE

    return pymysql.connect(**params)


@contextmanager
def db_cursor(commit=False):

    conn = get_connection(include_db=True)

    try:
        with conn.cursor() as cursor:
            yield cursor

        if commit:
            conn.commit()

    except Exception:
        conn.rollback()
        raise

    finally:
        conn.close()


def init_database():
    """Create required SecureVault tables if missing."""

    conn = get_connection(include_db=True)

    try:
        with conn.cursor() as cursor:

            cursor.execute("""
                CREATE TABLE IF NOT EXISTS users (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    username VARCHAR(50) NOT NULL UNIQUE,
                    email VARCHAR(255) NOT NULL UNIQUE,
                    password_hash VARCHAR(255) NOT NULL,
                    vault_key_enc TEXT NOT NULL,
                    totp_secret_enc TEXT NULL,
                    totp_enabled TINYINT(1) NOT NULL DEFAULT 0,
                    face_embedding_enc TEXT NULL,
                    face_enabled TINYINT(1) NOT NULL DEFAULT 0,
                    token_version INT NOT NULL DEFAULT 1,
                    created_at TIMESTAMP NOT NULL
                        DEFAULT CURRENT_TIMESTAMP,
                    INDEX idx_users_email (email),
                    INDEX idx_users_username (username)
                ) ENGINE=InnoDB
                DEFAULT CHARSET=utf8mb4
                COLLATE=utf8mb4_unicode_ci
            """)

            cursor.execute("""
                CREATE TABLE IF NOT EXISTS vault_files (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    user_id INT NOT NULL,
                    original_name VARCHAR(255) NOT NULL,
                    stored_name VARCHAR(255) NOT NULL UNIQUE,
                    mime_type VARCHAR(128) NOT NULL
                        DEFAULT 'application/octet-stream',
                    original_size BIGINT NOT NULL,
                    encrypted_size BIGINT NOT NULL,
                    sha256_hash VARCHAR(64) NOT NULL,
                    created_at TIMESTAMP NOT NULL
                        DEFAULT CURRENT_TIMESTAMP,
                    CONSTRAINT fk_vault_files_user
                        FOREIGN KEY (user_id)
                        REFERENCES users(id)
                        ON DELETE CASCADE,
                    INDEX idx_vault_files_user_created
                        (user_id, created_at DESC)
                ) ENGINE=InnoDB
                DEFAULT CHARSET=utf8mb4
                COLLATE=utf8mb4_unicode_ci
            """)

        conn.commit()

    except Exception:
        conn.rollback()
        raise

    finally:
        conn.close()
