from io import BytesIO
import uuid
from flask import Blueprint, g, jsonify, request, send_file
from werkzeug.utils import secure_filename
from config import Config
from db import db_cursor
from utils.auth_middleware import require_auth
from utils.crypto import decrypt_file_bytes, encrypt_file_bytes, sha256_hex

vault_bp = Blueprint("vault", __name__, url_prefix="/api/vault")


@vault_bp.get("/files")
@require_auth
def list_files():
    user_id = g.current_user["id"]
    with db_cursor() as cursor:
        cursor.execute(
            """
            SELECT id, original_name, mime_type, original_size, encrypted_size, sha256_hash, created_at
            FROM vault_files
            WHERE user_id = %s
            ORDER BY created_at DESC
            """,
            (user_id,),
        )
        rows = cursor.fetchall()

    files = [
        {
            "id": row["id"],
            "original_name": row["original_name"],
            "mime_type": row["mime_type"],
            "original_size": row["original_size"],
            "encrypted_size": row["encrypted_size"],
            "sha256_hash": row["sha256_hash"],
            "created_at": row["created_at"].isoformat() if row.get("created_at") else None,
        }
        for row in rows
    ]

    total_original = sum(f["original_size"] for f in files)
    total_encrypted = sum(f["encrypted_size"] for f in files)
    return jsonify(
        {
            "files": files,
            "stats": {
                "total_files": len(files),
                "total_original_bytes": total_original,
                "total_encrypted_bytes": total_encrypted,
            },
        }
    )


@vault_bp.post("/upload")
@require_auth
def upload_file():
    if "file" not in request.files:
        return jsonify({"error": "No file part provided."}), 400

    uploaded = request.files["file"]
    if not uploaded or not uploaded.filename:
        return jsonify({"error": "Please select a file to upload."}), 400

    safe_name = secure_filename(uploaded.filename) or "vault_file"
    raw_bytes = uploaded.read()
    if len(raw_bytes) == 0:
        return jsonify({"error": "Cannot encrypt an empty file."}), 400

    user = g.current_user
    encrypted_bytes = encrypt_file_bytes(raw_bytes, user["vault_key_enc"])
    file_hash = sha256_hex(raw_bytes)
    stored_name = f"{uuid.uuid4().hex}.enc"
    target_path = Config.UPLOAD_FOLDER / stored_name
    target_path.write_bytes(encrypted_bytes)

    mime_type = uploaded.mimetype or "application/octet-stream"

    with db_cursor(commit=True) as cursor:
        cursor.execute(
            """
            INSERT INTO vault_files
              (user_id, original_name, stored_name, mime_type, original_size, encrypted_size, sha256_hash)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            """,
            (
                user["id"],
                safe_name,
                stored_name,
                mime_type,
                len(raw_bytes),
                len(encrypted_bytes),
                file_hash,
            ),
        )
        file_id = cursor.lastrowid
        cursor.execute(
            """
            SELECT id, original_name, mime_type, original_size, encrypted_size, sha256_hash, created_at
            FROM vault_files WHERE id = %s
            """,
            (file_id,),
        )
        record = cursor.fetchone()

    return (
        jsonify(
            {
                "message": "File encrypted and stored in vault.",
                "file": {
                    "id": record["id"],
                    "original_name": record["original_name"],
                    "mime_type": record["mime_type"],
                    "original_size": record["original_size"],
                    "encrypted_size": record["encrypted_size"],
                    "sha256_hash": record["sha256_hash"],
                    "created_at": record["created_at"].isoformat()
                    if record.get("created_at")
                    else None,
                },
            }
        ),
        201,
    )


@vault_bp.get("/download/<int:file_id>")
@require_auth
def download_file(file_id: int):
    user = g.current_user
    with db_cursor() as cursor:
        cursor.execute(
            """
            SELECT id, original_name, stored_name, mime_type
            FROM vault_files
            WHERE id = %s AND user_id = %s
            """,
            (file_id, user["id"]),
        )
        record = cursor.fetchone()

    if not record:
        return jsonify({"error": "File not found."}), 404

    file_path = Config.UPLOAD_FOLDER / record["stored_name"]
    if not file_path.exists():
        return jsonify({"error": "Encrypted file missing from storage."}), 404

    encrypted_bytes = file_path.read_bytes()
    decrypted_bytes = decrypt_file_bytes(encrypted_bytes, user["vault_key_enc"])

    return send_file(
        BytesIO(decrypted_bytes),
        mimetype=record["mime_type"],
        as_attachment=True,
        download_name=record["original_name"],
    )


@vault_bp.delete("/files/<int:file_id>")
@require_auth
def delete_file(file_id: int):
    user = g.current_user
    with db_cursor(commit=True) as cursor:
        cursor.execute(
            """
            SELECT id, stored_name
            FROM vault_files
            WHERE id = %s AND user_id = %s
            """,
            (file_id, user["id"]),
        )
        record = cursor.fetchone()
        if not record:
            return jsonify({"error": "File not found."}), 404

        cursor.execute(
            "DELETE FROM vault_files WHERE id = %s AND user_id = %s",
            (file_id, user["id"]),
        )

    file_path = Config.UPLOAD_FOLDER / record["stored_name"]
    if file_path.exists():
        file_path.unlink()

    return jsonify({"message": "File permanently deleted from vault."})
