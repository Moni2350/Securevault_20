import re
from flask import Blueprint, g, jsonify, request
import jwt
from pymysql.err import IntegrityError
from db import db_cursor
from utils.auth_middleware import (
    create_access_token,
    create_mfa_challenge_token,
    decode_token,
    require_auth,
)
from utils.crypto import (
    decrypt_secret,
    generate_encrypted_user_key,
    hash_password,
    verify_password,
)
from utils.face_auth import (
    FaceAuthError,
    deserialize_embedding,
    verify_face_embedding,
)
from utils.otp_auth import verify_totp_code

auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
USERNAME_RE = re.compile(r"^[a-zA-Z0-9_.-]{3,32}$")


def _serialize_user(user: dict) -> dict:
    return {
        "id": user["id"],
        "username": user["username"],
        "email": user["email"],
        "totp_enabled": bool(user["totp_enabled"]),
        "face_enabled": bool(user["face_enabled"]),
        "created_at": user["created_at"].isoformat() if user.get("created_at") else None,
    }


@auth_bp.post("/register")
def register():
    data = request.get_json(silent=True) or {}
    username = (data.get("username") or "").strip()
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""

    if not USERNAME_RE.match(username):
        return (
            jsonify(
                {
                    "error": "Username must be 3-32 characters (letters, numbers, _, ., -)."
                }
            ),
            400,
        )
    if not EMAIL_RE.match(email):
        return jsonify({"error": "Please provide a valid email address."}), 400
    if len(password) < 8:
        return (
            jsonify({"error": "Password must be at least 8 characters long."}),
            400,
        )

    pw_hash = hash_password(password)
    vault_key_enc = generate_encrypted_user_key()

    try:
        with db_cursor(commit=True) as cursor:
            cursor.execute(
                """
                INSERT INTO users (username, email, password_hash, vault_key_enc)
                VALUES (%s, %s, %s, %s)
                """,
                (username, email, pw_hash, vault_key_enc),
            )
            user_id = cursor.lastrowid
            cursor.execute(
                """
                SELECT id, username, email, totp_enabled, face_enabled, token_version, created_at
                FROM users WHERE id = %s
                """,
                (user_id,),
            )
            user = cursor.fetchone()
    except IntegrityError:
        return jsonify({"error": "Username or email is already registered."}), 409

    token = create_access_token(user["id"], user["username"], user["token_version"])
    return (
        jsonify(
            {
                "message": "Account created successfully.",
                "token": token,
                "user": _serialize_user(user),
            }
        ),
        201,
    )


@auth_bp.post("/login")
def login():
    data = request.get_json(silent=True) or {}
    identifier = (data.get("identifier") or "").strip()
    password = data.get("password") or ""

    if not identifier or not password:
        return jsonify({"error": "Username/email and password are required."}), 400

    with db_cursor() as cursor:
        cursor.execute(
            """
            SELECT id, username, email, password_hash, totp_enabled, face_enabled, token_version, created_at
            FROM users
            WHERE username = %s OR email = %s
            """,
            (identifier, identifier.lower()),
        )
        user = cursor.fetchone()

    if not user or not verify_password(password, user["password_hash"]):
        return jsonify({"error": "Invalid credentials."}), 401

    if user["totp_enabled"]:
        challenge_token = create_mfa_challenge_token(user["id"], user["username"])
        return jsonify(
            {
                "mfa_required": True,
                "challenge_token": challenge_token,
                "message": "Enter the 6-digit code from your authenticator app.",
            }
        )

    token = create_access_token(user["id"], user["username"], user["token_version"])
    return jsonify(
        {
            "mfa_required": False,
            "token": token,
            "user": _serialize_user(user),
        }
    )


@auth_bp.post("/login/face")
def login_with_face():
    data = request.get_json(silent=True) or {}
    identifier = (data.get("identifier") or "").strip()
    image_data = data.get("image") or ""

    if not identifier or not image_data:
        return jsonify({"error": "Username/email and face image are required."}), 400

    with db_cursor() as cursor:
        cursor.execute(
            """
            SELECT id, username, email, face_embedding_enc, face_enabled, totp_enabled, token_version, created_at
            FROM users
            WHERE username = %s OR email = %s
            """,
            (identifier, identifier.lower()),
        )
        user = cursor.fetchone()

    if not user or not user["face_enabled"] or not user["face_embedding_enc"]:
        return (
            jsonify(
                {"error": "Face recognition is not enabled for this account."}
            ),
            401,
        )

    try:
        stored_embedding = deserialize_embedding(
            decrypt_secret(user["face_embedding_enc"])
        )
        matched, similarity = verify_face_embedding(image_data, stored_embedding)
    except FaceAuthError as exc:
        return jsonify({"error": str(exc)}), 400

    if not matched:
        return (
            jsonify(
                {
                    "error": "Face verification failed. Please try again in good lighting.",
                    "similarity": similarity,
                }
            ),
            401,
        )

    if user["totp_enabled"]:
        challenge_token = create_mfa_challenge_token(user["id"], user["username"])
        return jsonify(
            {
                "mfa_required": True,
                "challenge_token": challenge_token,
                "similarity": similarity,
                "message": "Face verified. Enter your 6-digit 2FA code.",
            }
        )

    token = create_access_token(user["id"], user["username"], user["token_version"])
    return jsonify(
        {
            "mfa_required": False,
            "token": token,
            "similarity": similarity,
            "user": _serialize_user(user),
        }
    )


@auth_bp.post("/verify-otp")
def verify_otp_login():
    data = request.get_json(silent=True) or {}
    challenge_token = data.get("challenge_token") or ""
    code = (data.get("code") or "").strip()

    if not challenge_token or not code:
        return jsonify({"error": "Challenge token and 6-digit code are required."}), 400

    try:
        payload = decode_token(challenge_token)
    except jwt.ExpiredSignatureError:
        return jsonify({"error": "2FA challenge expired. Please log in again."}), 401
    except jwt.InvalidTokenError:
        return jsonify({"error": "Invalid 2FA challenge token."}), 401

    if payload.get("type") != "mfa_challenge":
        return jsonify({"error": "Invalid challenge token type."}), 401

    user_id = int(payload["sub"])
    with db_cursor() as cursor:
        cursor.execute(
            """
            SELECT id, username, email, totp_secret_enc, totp_enabled, face_enabled, token_version, created_at
            FROM users WHERE id = %s
            """,
            (user_id,),
        )
        user = cursor.fetchone()

    if not user or not user["totp_enabled"] or not user["totp_secret_enc"]:
        return jsonify({"error": "2FA is not configured for this account."}), 400

    secret = decrypt_secret(user["totp_secret_enc"])
    if not verify_totp_code(secret, code):
        return jsonify({"error": "Invalid 2FA code. Please try again."}), 401

    token = create_access_token(user["id"], user["username"], user["token_version"])
    return jsonify({"token": token, "user": _serialize_user(user)})


@auth_bp.get("/me")
@require_auth
def me():
    return jsonify({"user": _serialize_user(g.current_user)})


@auth_bp.post("/logout")
@require_auth
def logout():
    with db_cursor(commit=True) as cursor:
        cursor.execute(
            "UPDATE users SET token_version = token_version + 1 WHERE id = %s",
            (g.current_user["id"],),
        )
    return jsonify({"message": "Logged out successfully."})
