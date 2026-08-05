#!/usr/bin/env python3
import argparse
import json
import subprocess
from pathlib import Path

import numpy as np


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("media")
    parser.add_argument("--output", required=True)
    parser.add_argument("--ffmpeg", default="ffmpeg")
    args = parser.parse_args()

    sample_rate = 22050
    decoded = subprocess.run([
        args.ffmpeg, "-hide_banner", "-loglevel", "error", "-i", args.media,
        "-vn", "-ac", "1", "-ar", str(sample_rate), "-f", "f32le", "pipe:1",
    ], check=True, stdout=subprocess.PIPE).stdout
    audio = np.frombuffer(decoded, dtype=np.float32)
    if audio.size < sample_rate:
        raise RuntimeError("Audio is too short for beat analysis")

    hop = 512
    frame = 2048
    frames = np.lib.stride_tricks.sliding_window_view(audio, frame)[::hop]
    energy = np.sqrt(np.mean(frames * frames, axis=1) + 1e-12)
    onset = np.maximum(0, np.diff(energy, prepend=energy[0]))
    window = max(3, round(sample_rate / hop * 0.35))
    baseline = np.convolve(onset, np.ones(window) / window, mode="same")
    novelty = np.maximum(0, onset - baseline)
    novelty /= np.max(novelty) + 1e-9

    fps = sample_rate / hop
    min_bpm, max_bpm = 60, 180
    min_lag = max(1, round(fps * 60 / max_bpm))
    max_lag = min(len(novelty) - 1, round(fps * 60 / min_bpm))
    autocorrelation = np.correlate(novelty, novelty, mode="full")[len(novelty) - 1:]
    lag = min_lag + int(np.argmax(autocorrelation[min_lag:max_lag + 1]))
    bpm = 60 * fps / lag

    threshold = max(0.12, float(np.percentile(novelty, 78)))
    candidates = []
    min_distance = max(1, round(fps * 60 / bpm * 0.55))
    for index in range(1, len(novelty) - 1):
        if novelty[index] >= threshold and novelty[index] >= novelty[index - 1] and novelty[index] > novelty[index + 1]:
            if not candidates or index - candidates[-1] >= min_distance:
                candidates.append(index)
            elif novelty[index] > novelty[candidates[-1]]:
                candidates[-1] = index

    beat_period = fps * 60 / bpm
    anchor = candidates[0] if candidates else int(np.argmax(novelty))
    beat_frames = []
    cursor = float(anchor)
    while cursor > 0:
        cursor -= beat_period
    while cursor < len(novelty):
        local_start = max(0, round(cursor - beat_period * 0.2))
        local_end = min(len(novelty), round(cursor + beat_period * 0.2) + 1)
        local = local_start + int(np.argmax(novelty[local_start:local_end])) if local_end > local_start else round(cursor)
        if not beat_frames or local > beat_frames[-1]:
            beat_frames.append(local)
        cursor += beat_period

    duration_ms = round(audio.size / sample_rate * 1000)
    beat_times = [time for time in (round(index / fps * 1000) for index in beat_frames) if 0 <= time <= duration_ms]
    sections = []
    section_ms = 8000
    for start in range(0, duration_ms, section_ms):
        first = round(start / 1000 * fps)
        last = min(len(novelty), round(min(duration_ms, start + section_ms) / 1000 * fps))
        sections.append({
            "startMs": start,
            "endMs": min(duration_ms, start + section_ms),
            "energy": round(float(np.mean(energy[first:last]) / (np.max(energy) + 1e-9)), 4),
            "onsetStrength": round(float(np.mean(novelty[first:last])), 4),
        })

    output = {
        "version": "0.1.0",
        "method": "numpy-energy-onset-autocorrelation",
        "source": str(Path(args.media).name),
        "durationMs": duration_ms,
        "bpm": round(float(bpm), 2),
        "confidence": round(float(min(1, autocorrelation[lag] / (autocorrelation[0] + 1e-9) * 4)), 3),
        "beatTimesMs": beat_times,
        "sections": sections,
    }
    path = Path(args.output)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(output, ensure_ascii=False, indent=2), encoding="utf-8")
    print(path)


if __name__ == "__main__":
    main()
