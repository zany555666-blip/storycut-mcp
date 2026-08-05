#!/usr/bin/env python3
import argparse
import json
import sys
from pathlib import Path

from faster_whisper import WhisperModel


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("audio")
    parser.add_argument("--output", required=True)
    parser.add_argument("--model", default="small")
    parser.add_argument("--language", default=None)
    args = parser.parse_args()

    model = WhisperModel(args.model, device="cpu", compute_type="int8")
    segments, info = model.transcribe(
        args.audio,
        language=args.language,
        vad_filter=False,
        word_timestamps=True,
        beam_size=5,
    )
    result = {
        "model": args.model,
        "language": info.language,
        "languageProbability": info.language_probability,
        "durationSeconds": info.duration,
        "segments": [],
    }
    for segment in segments:
        result["segments"].append(
            {
                "id": segment.id,
                "startMs": round(segment.start * 1000),
                "endMs": round(segment.end * 1000),
                "text": segment.text.strip(),
                "words": [
                    {
                        "startMs": round(word.start * 1000),
                        "endMs": round(word.end * 1000),
                        "text": word.word,
                        "probability": word.probability,
                    }
                    for word in (segment.words or [])
                ],
            }
        )
    Path(args.output).write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(args.output)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"storycut transcription failed: {error}", file=sys.stderr)
        raise
