import base64
import json
import cv2
import numpy as np

_FACE_CASCADE = cv2.CascadeClassifier(
    cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
)

# Cosine similarity threshold for lightweight face verification
FACE_MATCH_THRESHOLD = 0.86


class FaceAuthError(ValueError):
    pass


def _decode_base64_image(image_data: str) -> np.ndarray:
    if not image_data or not isinstance(image_data, str):
        raise FaceAuthError("Face image data is required.")

    if "," in image_data:
        image_data = image_data.split(",", 1)[1]

    try:
        raw = base64.b64decode(image_data, validate=True)
    except Exception as exc:
        raise FaceAuthError("Invalid base64 image payload.") from exc

    arr = np.frombuffer(raw, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise FaceAuthError("Could not decode image. Please use JPEG or PNG.")
    return img


def extract_face_embedding(image_data: str) -> list[float]:
    """
    Detect the primary frontal face using OpenCV Haar Cascade and compute a
    compact, L2-normalized feature vector (grayscale + Sobel gradient + histogram).
    Requires zero heavy ML frameworks.
    """
    img = _decode_base64_image(image_data)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)

    # Upscale small images slightly for more reliable Haar detection
    h, w = gray.shape
    if max(h, w) < 320:
        scale = 320.0 / max(h, w)
        gray = cv2.resize(gray, (int(w * scale), int(h * scale)))

    faces = _FACE_CASCADE.detectMultiScale(
        gray,
        scaleFactor=1.1,
        minNeighbors=5,
        minSize=(60, 60),
    )
    if len(faces) == 0:
        raise FaceAuthError(
            "No face detected. Ensure your face is centered and well-lit."
        )

    # Pick the largest detected face
    x, y, fw, fh = max(faces, key=lambda rect: rect[2] * rect[3])
    face_roi = gray[y : y + fh, x : x + fw]
    face_resized = cv2.resize(face_roi, (64, 64), interpolation=cv2.INTER_AREA)
    face_eq = cv2.equalizeHist(face_resized)

    # 1. Downsampled 24x24 normalized intensity patch (576 dims)
    patch = cv2.resize(face_eq, (24, 24), interpolation=cv2.INTER_AREA).astype(
        np.float32
    )
    patch = (patch - patch.mean()) / (patch.std() + 1e-6)

    # 2. Edge-structure features via Sobel gradients downsampled to 16x16 (256 dims)
    gx = cv2.Sobel(face_eq, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(face_eq, cv2.CV_32F, 0, 1, ksize=3)
    mag = np.sqrt(gx * gx + gy * gy)
    mag_small = cv2.resize(mag, (16, 16), interpolation=cv2.INTER_AREA)
    mag_small = (mag_small - mag_small.mean()) / (mag_small.std() + 1e-6)

    vec = np.concatenate([patch.flatten(), mag_small.flatten()])
    norm = float(np.linalg.norm(vec))
    if norm < 1e-6:
        raise FaceAuthError("Unable to extract facial features. Try again.")

    normalized = (vec / norm).astype(np.float32)
    return [round(float(v), 6) for v in normalized.tolist()]


def serialize_embedding(embedding: list[float]) -> str:
    return json.dumps(embedding)


def deserialize_embedding(raw: str) -> list[float]:
    return json.loads(raw)


def verify_face_embedding(
    candidate_image_data: str, stored_embedding: list[float]
) -> tuple[bool, float]:
    candidate = np.array(extract_face_embedding(candidate_image_data), dtype=np.float32)
    stored = np.array(stored_embedding, dtype=np.float32)

    if candidate.shape != stored.shape:
        return False, 0.0

    similarity = float(np.dot(candidate, stored))
    return similarity >= FACE_MATCH_THRESHOLD, round(similarity, 4)
