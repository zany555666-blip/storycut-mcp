#!/usr/bin/env python3
import argparse
import json
import math
from pathlib import Path

import cv2
import numpy as np


MEDIA_EXTENSIONS = {".mp4", ".mov", ".m4v", ".mkv", ".webm", ".avi"}


def clamp(value, low=0.0, high=100.0):
    return max(low, min(high, value))


def dhash(frame):
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    resized = cv2.resize(gray, (9, 8), interpolation=cv2.INTER_AREA)
    bits = resized[:, 1:] > resized[:, :-1]
    return "".join("1" if bit else "0" for bit in bits.flatten())


def hamming(left, right):
    return sum(a != b for a, b in zip(left, right))


def sample_frames(path):
    capture = cv2.VideoCapture(str(path))
    frame_count = int(capture.get(cv2.CAP_PROP_FRAME_COUNT))
    frames = []
    if frame_count > 0:
        for ratio in (0.2, 0.5, 0.8):
            capture.set(cv2.CAP_PROP_POS_FRAMES, max(0, int((frame_count - 1) * ratio)))
            ok, frame = capture.read()
            if ok and frame is not None:
                frames.append(frame)
    capture.release()
    return frames


def analyze(path, face_detector):
    frames = sample_frames(path)
    if not frames:
        return {"file": path.name, "visualScore": 0, "error": "no decodable frames"}

    sharpness_values = []
    brightness_values = []
    contrast_values = []
    center_values = []
    face_counts = []
    resized_gray = []

    for frame in frames:
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        small = cv2.resize(gray, (320, 568), interpolation=cv2.INTER_AREA)
        resized_gray.append(small)
        sharpness_values.append(float(cv2.Laplacian(small, cv2.CV_64F).var()))
        brightness_values.append(float(np.mean(small)))
        contrast_values.append(float(np.std(small)))
        edges = cv2.Canny(small, 80, 160)
        height, width = edges.shape
        center = edges[int(height * 0.18):int(height * 0.82), int(width * 0.16):int(width * 0.84)]
        center_values.append(float(np.sum(center)) / max(1.0, float(np.sum(edges))))
        faces = face_detector.detectMultiScale(small, scaleFactor=1.12, minNeighbors=5, minSize=(28, 28))
        face_counts.append(len(faces))

    motion_values = [float(np.mean(cv2.absdiff(left, right))) for left, right in zip(resized_gray, resized_gray[1:])]
    sharpness_raw = float(np.median(sharpness_values))
    brightness_raw = float(np.mean(brightness_values))
    contrast_raw = float(np.mean(contrast_values))
    motion_raw = float(np.mean(motion_values)) if motion_values else 0.0
    center_raw = float(np.mean(center_values))
    face_count = max(face_counts) if face_counts else 0

    sharpness = clamp((math.log10(sharpness_raw + 1) - 1.0) * 48)
    brightness = clamp(100 - abs(brightness_raw - 128) / 1.28)
    contrast = clamp(contrast_raw / 0.62)
    motion = clamp(motion_raw / 0.34)
    center = clamp(center_raw * 125)
    face = 100 if face_count > 0 else 45
    visual_score = round(
        sharpness * 0.30
        + brightness * 0.15
        + contrast * 0.15
        + motion * 0.20
        + center * 0.15
        + face * 0.05
    )

    labels = []
    if sharpness < 40:
        labels.append("soft-or-blurry")
    if brightness < 45:
        labels.append("poor-exposure")
    if motion > 65:
        labels.append("strong-motion")
    elif motion < 15:
        labels.append("low-motion")
    if center > 65:
        labels.append("center-weighted-subject")
    if face_count > 0:
        labels.append("face-visible")

    return {
        "file": path.name,
        "visualScore": visual_score,
        "scoreBreakdown": {
            "sharpness": round(sharpness),
            "brightness": round(brightness),
            "contrast": round(contrast),
            "motion": round(motion),
            "centerComposition": round(center),
            "facePresence": round(face),
        },
        "raw": {
            "sharpnessVariance": round(sharpness_raw, 2),
            "meanBrightness": round(brightness_raw, 2),
            "contrastStdDev": round(contrast_raw, 2),
            "frameDifference": round(motion_raw, 2),
            "faces": face_count,
        },
        "labels": labels,
        "midFrameHash": dhash(frames[len(frames) // 2]),
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input-dir", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()

    input_dir = Path(args.input_dir)
    files = sorted(path for path in input_dir.iterdir() if path.suffix.lower() in MEDIA_EXTENSIONS)
    cascade = cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
    face_detector = cv2.CascadeClassifier(cascade)
    results = [analyze(path, face_detector) for path in files]

    accepted_hashes = []
    for result in sorted(results, key=lambda item: item.get("visualScore", 0), reverse=True):
        frame_hash = result.get("midFrameHash")
        nearest = min((hamming(frame_hash, known) for known in accepted_hashes), default=64) if frame_hash else 64
        duplicate_penalty = 35 if nearest <= 5 else 18 if nearest <= 10 else 0
        result["duplicatePenalty"] = duplicate_penalty
        result["nearestHashDistance"] = nearest
        result["finalVisualScore"] = max(0, result.get("visualScore", 0) - duplicate_penalty)
        if duplicate_penalty:
            result.setdefault("labels", []).append("possible-duplicate")
        else:
            accepted_hashes.append(frame_hash)

    payload = {
        "version": "0.1.0",
        "method": "opencv-three-frame-technical-vision",
        "limitations": [
            "does not identify semantic story beats",
            "face detection is frontal-face only",
            "scores are quality heuristics, not performance predictions",
        ],
        "shots": sorted(results, key=lambda item: item["file"]),
    }
    Path(args.output).write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(args.output)


if __name__ == "__main__":
    main()
