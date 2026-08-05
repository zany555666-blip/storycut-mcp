#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const skillRoot = resolve(here, "..");
const valueAfter = (flag, fallback) => {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const project = resolve(valueAfter("--project", "storycut/project"));
const maxFiles = Math.max(1, Math.min(20, Number(valueAfter("--max-files", "12"))));
const ffmpeg = existsSync(resolve(skillRoot, "../../../node_modules/ffmpeg-static/ffmpeg"))
  ? resolve(skillRoot, "../../../node_modules/ffmpeg-static/ffmpeg")
  : "ffmpeg";
const ffprobe = existsSync(resolve(skillRoot, `../../../node_modules/ffprobe-static/bin/darwin/${process.arch === "arm64" ? "arm64" : "x64"}/ffprobe`))
  ? resolve(skillRoot, `../../../node_modules/ffprobe-static/bin/darwin/${process.arch === "arm64" ? "arm64" : "x64"}/ffprobe`)
  : "ffprobe";
const mediaExtensions = new Set([".mp4", ".mov", ".m4v", ".mkv", ".webm", ".avi"]);
const inputDir = join(project, "input");
if (!existsSync(inputDir)) throw new Error(`Missing project input directory: ${inputDir}`);

const files = readdirSync(inputDir, { withFileTypes: true })
  .filter((entry) => (entry.isFile() || entry.isSymbolicLink()) && mediaExtensions.has(extname(entry.name).toLowerCase()))
  .map((entry) => join(inputDir, entry.name))
  .sort()
  .slice(0, maxFiles);
if (!files.length) throw new Error(`No supported media found in ${inputDir}`);

const outputDir = join(project, "analysis/semantic-review");
mkdirSync(outputDir, { recursive: true });
const rows = [];

console.log("STORYCUT_PROGRESS 5");
for (const [index, file] of files.entries()) {
  const durationSeconds = Number(execFileSync(ffprobe, [
    "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", file,
  ], { encoding: "utf8" }).trim());
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) continue;
  const times = [0.2, 0.5, 0.8].map((ratio) => Math.max(0, Math.min(durationSeconds - 0.05, durationSeconds * ratio)));
  const outputName = `${String(index + 1).padStart(3, "0")}-${basename(file).replace(/[^\p{L}\p{N}._-]+/gu, "-")}.jpg`;
  const output = join(outputDir, outputName);
  const inputArgs = times.flatMap((time) => ["-ss", time.toFixed(3), "-i", file]);
  execFileSync(ffmpeg, [
    "-hide_banner", "-loglevel", "error", "-y",
    ...inputArgs,
    "-filter_complex",
    "[0:v]scale=320:568:force_original_aspect_ratio=increase,crop=320:568,setsar=1[a];" +
      "[1:v]scale=320:568:force_original_aspect_ratio=increase,crop=320:568,setsar=1[b];" +
      "[2:v]scale=320:568:force_original_aspect_ratio=increase,crop=320:568,setsar=1[c];" +
      "[a][b][c]hstack=inputs=3[out]",
    "-map", "[out]", "-frames:v", "1", "-q:v", "3", output,
  ]);
  rows.push({
    file: basename(file),
    durationMs: Math.round(durationSeconds * 1000),
    sampleTimesMs: times.map((time) => Math.round(time * 1000)),
    contactSheet: `analysis/semantic-review/${outputName}`,
  });
  console.log(`STORYCUT_PROGRESS ${Math.round(5 + ((index + 1) / files.length) * 90)}`);
}

const indexPath = join(outputDir, "index.json");
writeFileSync(indexPath, JSON.stringify({
  version: "0.1.0",
  generatedAt: new Date().toISOString(),
  method: "three-frame-contact-sheet-for-host-multimodal-review",
  limitations: [
    "three samples do not replace full-motion review",
    "the MCP host must assign semantic roles after inspecting the contact sheets",
  ],
  files: rows,
}, null, 2));
console.log("STORYCUT_PROGRESS 100");
console.log(indexPath);
