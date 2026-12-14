from flask import Blueprint, g, jsonify, request
from db import db_cursor
from utils.auth_middleware import require_auth
from utils.crypto import decrypt_secret, encrypt_secret, verify_password
from utils.face_auth import (
    FaceAuthError,
    extract_face_embedding,
    serialize_embedding,
)
from utils.otp_auth import (
    build_otpauth_uri,
    generate_qr_data_uri,
    generate_totp_secret,
    verify_totp_code,
)

security_bp = Blueprint("security", __name__, url_prefix="/api/security")


@security_bp.post("/totp/setup")
@require_auth
def setup_totp():
    user = g.current_user
    secret = generate_totp_secret()
    otpauth_uri = build_otpauth_uri(secret, user["username"])
    qr_code = generate_qr_data_uri(otpauth_uri)
    encrypted_secret = encrypt_secret(secret)

    with db_cursor(commit=True) as cursor:
        cursor.execute(
            "UPDATE users SET totp_secret_enc = %s, totp_enabled = 0 WHERE id = %s",
            (encrypted_secret, user["id"]),
        )

    return jsonify(
        {
            "qr_code": qr_code,
            "manual_secret": secret,
            "otpauth_uri": otpauth_uri,
        }
    )


@security_bp.post("/totp/verify")
@require_auth
def verify_totp_setup():
    data = request.get_json(silent=True) or {}
    code = (data.get("code") or "").strip()
    user = g.current_user

    with db_cursor() as cursor:
        cursor.execute(
            "SELECT totp_secret_enc FROM users WHERE id = %s",
            (user["id"],),
        )
        row = cursor.fetchone()

    if not row or not row["totp_secret_enc"]:
        return jsonify({"error": "Please initiate 2FA setup first."}), 400

    secret = decrypt_secret(row["totp_secret_enc"])
    if not verify_totp_code(secret, code):
        return jsonify({"error": "Invalid 6-digit authenticator code."}), 400

    with db_cursor(commit=True) as cursor:
        cursor.execute(
            "UPDATE users SET totp_enabled = 1 WHERE id = %s",
            (user["id"],),
        )

    return jsonify({"message": "Two-factor authentication enabled.", "totp_enabled": True})


@security_bp.post("/totp/disable")
@require_auth
def disable_totp():
    data = request.get_json(silent=True) or {}
    password = data.get("password") or ""
    user = g.current_user

    if not password:
        return jsonify({"error": "Current password is required to disable 2FA."}), 400

    with db_cursor() as cursor:
        cursor.execute(
            "SELECT password_hash FROM users WHERE id = %s",
            (user["id"],),
        )
        row = cursor.fetchone()

    if not row or not verify_password(password, row["password_hash"]):
        return jsonify({"error": "Incorrect password."}), 401

    with db_cursor(commit=True) as cursor:
        cursor.execute(
            "UPDATE users SET totp_enabled = 0, totp_secret_enc = NULL WHERE id = %s",
            (user["id"],),
        )

    return jsonify({"message": "Two-factor authentication disabled.", "totp_enabled": False})


@security_bp.post("/face/enroll")
@require_auth
def enroll_face():
    data = request.get_json(silent=True) or {}
    image_data = data.get("image") or ""
    user = g.current_user

    try:
        embedding = extract_face_embedding(image_data)
    except FaceAuthError as exc:
        return jsonify({"error": str(exc)}), 400

    encrypted_embedding = encrypt_secret(serialize_embedding(embedding))
    with db_cursor(commit=True) as cursor:
        cursor.execute(
            "UPDATE users SET face_embedding_enc = %s, face_enabled = 1 WHERE id = %s",
            (encrypted_embedding, user["id"]),
        )

    return jsonify({"message": "Face recognition enrolled successfully.", "face_enabled": True})


@security_bp.delete("/face")
@require_auth
def disable_face():
    with db_cursor(commit=True) as cursor:
        cursor.execute(
            "UPDATE users SET face_embedding_enc = NULL, face_enabled = 0 WHERE id = %s",
            (g.current_user["id"],),
        )

    return jsonify({"message": "Face recognition removed.", "face_enabled": False})
