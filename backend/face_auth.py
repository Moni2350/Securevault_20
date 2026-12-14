import base64
import json
import cv2
import numpy as np


_FACE_CASCADE = cv2.CascadeClassifier(
    cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
)
_CLAHE = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))


class FaceAuthError(ValueError):
    """Raised when face detection or image decoding fails."""


def _decode_base64_image(image_b64: str) -> np.ndarray:
    """Decode a base64 or data-URI image string into a BGR OpenCV ndarray."""
    if not image_b64 or not isinstance(image_b64, str):
        raise FaceAuthError("No face image provided.")

    payload = image_b64.split(",", 1)[1] if "," in image_b64 else image_b64
    try:
        raw = base64.b64decode(payload, validate=True)
    except Exception as exc:
        raise FaceAuthError("Invalid base64 image payload.") from exc

    arr = np.frombuffer(raw, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise FaceAuthError("Could not decode image.")
    return img


def _compute_lbp(gray_64: np.ndarray) -> np.ndarray:
    """Compute vectorized 8-neighbor Local Binary Pattern codes for a 64x64 patch."""
    center = gray_64[1:-1, 1:-1]
    neighbors = [
        gray_64[:-2, :-2],
        gray_64[:-2, 1:-1],
        gray_64[:-2, 2:],
        gray_64[1:-1, 2:],
        gray_64[2:, 2:],
        gray_64[2:, 1:-1],
        gray_64[2:, :-2],
        gray_64[1:-1, :-2],
    ]
    lbp = np.zeros_like(center, dtype=np.uint8)
    for idx, nbr in enumerate(neighbors):
        lbp |= ((nbr >= center).astype(np.uint8) << idx)
    return lbp


def extract_face_embedding(image_b64: str) -> list[float]:
    """Detect a single face and return a compact 512-dim normalized descriptor."""
    img = _decode_base64_image(image_b64)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)

    faces = _FACE_CASCADE.detectMultiScale(
        gray, scaleFactor=1.15, minNeighbors=5, minSize=(70, 70)
    )
    if len(faces) == 0:
        raise FaceAuthError(
            "No face detected. Please look directly at the camera in good lighting."
        )
    if len(faces) > 1:
        raise FaceAuthError(
            "Multiple faces detected. Ensure only one person is in the frame."
        )

    x, y, w, h = faces[0]
    face_roi = gray[y : y + h, x : x + w]
    resized = cv2.resize(face_roi, (64, 64), interpolation=cv2.INTER_AREA)
    normalized = _CLAHE.apply(resized)

    # 1) 4x4 grid of 16-bin quantized LBP histograms -> 256 dims
    lbp = _compute_lbp(normalized)
    quantized_lbp = (lbp // 16).astype(np.uint8)
    hist_parts = []
    cell_h, cell_w = quantized_lbp.shape[0] // 4, quantized_lbp.shape[1] // 4
    for r in range(4):
        for c in range(4):
            cell = quantized_lbp[r * cell_h : (r + 1) * cell_h, c * cell_w : (c + 1) * cell_w]
            hist = np.bincount(cell.ravel(), minlength=16).astype(np.float32)
            norm = np.linalg.norm(hist)
            if norm > 0:
                hist /= norm
            hist_parts.append(hist)
    lbp_vec = np.concatenate(hist_parts)

    # 2) 16x16 zero-mean unit-norm grayscale structure -> 256 dims
    small = cv2.resize(normalized, (16, 16), interpolation=cv2.INTER_AREA).astype(np.float32).ravel()
    small -= small.mean()
    small_norm = np.linalg.norm(small)
    if small_norm > 0:
        small /= small_norm

    combined = np.concatenate([lbp_vec, small]).astype(np.float32)
    total_norm = np.linalg.norm(combined)
    if total_norm > 0:
        combined /= total_norm

    return [round(float(v), 6) for v in combined]


def compare_face_embeddings(
    stored_embedding_json: str, candidate_embedding: list[float], threshold: float = 0.78
) -> tuple[bool, float]:
    """Compare two L2-normalized face embeddings via cosine similarity."""
    stored = np.array(json.loads(stored_embedding_json), dtype=np.float32)
    cand = np.array(candidate_embedding, dtype=np.float32)
    if stored.shape != cand.shape:
        return False, 0.0

    denom = float(np.linalg.norm(stored) * np.linalg.norm(cand))
    if denom == 0.0:
        return False, 0.0

    similarity = float(np.dot(stored, cand) / denom)
    return similarity >= threshold, round(similarity, 4)
