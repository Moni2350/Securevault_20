from datetime import datetime, timedelta, timezone
from functools import wraps
from flask import g, jsonify, request
import jwt
from config import Config
from db import db_cursor


def create_access_token(user_id: int, username: str, token_version: int) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "username": username,
        "tv": token_version,
        "type": "access",
        "iat": now,
        "exp": now + timedelta(hours=Config.JWT_EXPIRY_HOURS),
    }
    return jwt.encode(payload, Config.JWT_SECRET_KEY, algorithm="HS256")


def create_mfa_challenge_token(user_id: int, username: str) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "username": username,
        "type": "mfa_challenge",
        "iat": now,
        "exp": now + timedelta(minutes=5),
    }
    return jwt.encode(payload, Config.JWT_SECRET_KEY, algorithm="HS256")


def decode_token(token: str) -> dict:
    return jwt.decode(token, Config.JWT_SECRET_KEY, algorithms=["HS256"])


def require_auth(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        auth_header = request.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            return jsonify({"error": "Authentication required."}), 401

        token = auth_header.split(" ", 1)[1].strip()
        if not token:
            return jsonify({"error": "Authentication token missing."}), 401

        try:
            payload = decode_token(token)
        except jwt.ExpiredSignatureError:
            return jsonify({"error": "Session expired. Please log in again."}), 401
        except jwt.InvalidTokenError:
            return jsonify({"error": "Invalid authentication token."}), 401

        if payload.get("type") != "access":
            return jsonify({"error": "Invalid token type."}), 401

        user_id = int(payload["sub"])
        with db_cursor() as cursor:
            cursor.execute(
                """
                SELECT id, username, email, vault_key_enc, totp_enabled, face_enabled, token_version, created_at
                FROM users
                WHERE id = %s
                """,
                (user_id,),
            )
            user = cursor.fetchone()

        if not user or user["token_version"] != payload.get("tv"):
            return jsonify({"error": "Session has been revoked. Please log in again."}), 401

        g.current_user = user
        return fn(*args, **kwargs)

    return wrapper
