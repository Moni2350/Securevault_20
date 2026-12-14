from pathlib import Path
from flask import Flask, jsonify, send_from_directory
from flask_cors import CORS
from werkzeug.exceptions import RequestEntityTooLarge
from config import Config
from db import get_connection, init_database
from routes.auth_routes import auth_bp
from routes.security_routes import security_bp
from routes.vault_routes import vault_bp

FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"


def create_app() -> Flask:
    static_folder = str(FRONTEND_DIR) if FRONTEND_DIR.exists() else None
    app = Flask(__name__, static_folder=static_folder, static_url_path="")
    app.config.from_object(Config)

    CORS(
        app,
        resources={r"/api/*": {"origins": Config.FRONTEND_ORIGINS}},
        supports_credentials=False,
        allow_headers=["Content-Type", "Authorization"],
        methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    )

    app.register_blueprint(auth_bp)
    app.register_blueprint(security_bp)
    app.register_blueprint(vault_bp)

    @app.get("/api/health")
    def health():
        db_ok = False
        db_error = None
        try:
            conn = get_connection(include_db=True)
            conn.close()
            db_ok = True
        except Exception as exc:
            db_error = str(exc)

        status_code = 200 if db_ok else 503
        return (
            jsonify(
                {
                    "status": "ok" if db_ok else "degraded",
                    "database": "connected" if db_ok else "error",
                    "detail": db_error,
                }
            ),
            status_code,
        )

    if FRONTEND_DIR.exists():
        @app.get("/")
        def serve_index():
            return send_from_directory(FRONTEND_DIR, "index.html")

        @app.get("/<path:path>")
        def serve_static(path: str):
            target = FRONTEND_DIR / path
            if target.is_file():
                return send_from_directory(FRONTEND_DIR, path)
            return send_from_directory(FRONTEND_DIR, "index.html")

    @app.errorhandler(RequestEntityTooLarge)
    def handle_file_too_large(_err):
        return (
            jsonify(
                {
                    "error": f"File exceeds the maximum allowed size of {Config.MAX_CONTENT_LENGTH_MB} MB."
                }
            ),
            413,
        )

    @app.errorhandler(404)
    def handle_not_found(_err):
        return jsonify({"error": "Resource not found."}), 404

    @app.errorhandler(500)
    def handle_internal_error(_err):
        return jsonify({"error": "An unexpected server error occurred."}), 500

    return app


app = create_app()

if __name__ == "__main__":
    try:
        init_database()
    except Exception as exc:
        print(f"[SecureVault] Database initialization warning: {exc}")
    app.run(host="127.0.0.1", port=Config.PORT, debug=Config.DEBUG)
