#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const skillRoot = resolve(here, "..");
const valueAfter = (flag, fallback) => {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const media = resolve(valueAfter("--media", ""));
const output = resolve(valueAfter("--output", "qa/media-qa.json"));
if (!existsSync(media)) throw new Error(`Media not found: ${media}`);
const ffmpeg = existsSync(resolve(skillRoot, "../../../node_modules/ffmpeg-static/ffmpeg")) ? resolve(skillRoot, "../../../node_modules/ffmpeg-static/ffmpeg") : "ffmpeg";
const ffprobe = existsSync(resolve(skillRoot, `../../../node_modules/ffprobe-static/bin/darwin/${process.arch === "arm64" ? "arm64" : "x64"}/ffprobe`)) ? resolve(skillRoot, `../../../node_modules/ffprobe-static/bin/darwin/${process.arch === "arm64" ? "arm64" : "x64"}/ffprobe`) : "ffprobe";
const probeRun = spawnSync(ffprobe, ["-v", "error", "-show_format", "-show_streams", "-of", "json", media], { encoding: "utf8" });
if (probeRun.status !== 0) throw new Error(probeRun.stderr || "ffprobe failed");
const probe = JSON.parse(probeRun.stdout);
const filters = "blackdetect=d=0.08:pix_th=0.10,freezedetect=n=-55dB:d=0.8";
const videoRun = spawnSync(ffmpeg, ["-hide_banner", "-nostats", "-i", media, "-vf", filters, "-af", "silencedetect=n=-48dB:d=0.8", "-f", "null", "-"], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
const log = videoRun.stderr ?? "";
const collect = (pattern, mapper) => [...log.matchAll(pattern)].map(mapper);
const blackFrames = collect(/black_start:([\d.]+)\s+black_end:([\d.]+)\s+black_duration:([\d.]+)/g, (match) => ({ start: Number(match[1]), end: Number(match[2]), duration: Number(match[3]) }));
const freezes = collect(/freeze_start:\s*([\d.]+)[\s\S]*?freeze_end:\s*([\d.]+)\s*\|\s*freeze_duration:\s*([\d.]+)/g, (match) => ({ start: Number(match[1]), end: Number(match[2]), duration: Number(match[3]) }));
const silenceStarts = collect(/silence_start:\s*([\d.]+)/g, (match) => Number(match[1]));
const silenceEnds = collect(/silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/g, (match) => ({ end: Number(match[1]), duration: Number(match[2]) }));
const silences = silenceEnds.map((item, index) => ({ start: silenceStarts[index] ?? Math.max(0, item.end - item.duration), ...item }));
const video = probe.streams.find((stream) => stream.codec_type === "video");
const audio = probe.streams.find((stream) => stream.codec_type === "audio");
const blockers = [];
if (!video) blockers.push("missing video stream");
if (!audio) blockers.push("missing audio stream");
if (blackFrames.some((item) => item.duration >= 0.2)) blockers.push("black frame interval exceeds 200ms");
if (freezes.some((item) => item.duration >= 1.2)) blockers.push("freeze interval exceeds 1.2s");
if (audio && silences.some((item) => item.duration >= 2.5)) blockers.push("silence interval exceeds 2.5s");
const report = {
  status: blockers.length ? "FAIL" : "PASS",
  media,
  durationMs: Math.round(Number(probe.format?.duration ?? 0) * 1000),
  video: video ? { width: video.width, height: video.height, codec: video.codec_name, fps: video.avg_frame_rate } : null,
  audio: audio ? { codec: audio.codec_name, sampleRate: Number(audio.sample_rate), channels: audio.channels } : null,
  blackFrames,
  freezes,
  silences,
  blockers,
};
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (blockers.length) process.exitCode = 2;
