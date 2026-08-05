#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const command = args.shift() ?? "help";

const flag = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] ?? fallback : fallback;
};

const has = (name) => args.includes(name);
const fail = (message) => {
  console.error(`storycut: ${message}`);
  process.exit(1);
};

const commandPath = (name, fallback) => {
  try {
    return execFileSync("sh", ["-lc", `command -v ${name}`], { encoding: "utf8" }).trim() || fallback;
  } catch {
    return fallback;
  }
};

const ffmpeg = commandPath("ffmpeg", resolve(root, "../../../node_modules/ffmpeg-static/ffmpeg"));
const ffprobe = commandPath(
  "ffprobe",
  resolve(
    root,
    `../../../node_modules/ffprobe-static/bin/darwin/${process.arch === "arm64" ? "arm64" : "x64"}/ffprobe`,
  ),
);

const run = (file, commandArgs, options = {}) => {
  const result = spawnSync(file, commandArgs, { encoding: "utf8", ...options });
  if (result.status !== 0) {
    throw new Error(result.stderr || `${file} exited with ${result.status}`);
  }
  return result.stdout;
};

const mediaExtensions = new Set([".mp4", ".mov", ".m4v", ".mkv", ".webm", ".avi"]);
const listMedia = (input) => {
  const stat = existsSync(input) ? readdirSync(input, { withFileTypes: true }) : [];
  if (!stat.length && existsSync(input) && mediaExtensions.has(extname(input).toLowerCase())) return [input];
  return stat
    .filter((entry) => (entry.isFile() || entry.isSymbolicLink()) && mediaExtensions.has(extname(entry.name).toLowerCase()))
    .map((entry) => join(input, entry.name))
    .sort();
};

const probe = (file) => {
  try {
    return JSON.parse(
      execFileSync(
        ffprobe,
        ["-v", "error", "-show_format", "-show_streams", "-of", "json", file],
        { encoding: "utf8" },
      ),
    );
  } catch (error) {
    throw new Error(`ffprobe failed for ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
};
const durationMs = (data) => Math.round(Number(data.format?.duration ?? 0) * 1000);
const sha256 = (file) => execFileSync("shasum", ["-a", "256", file], { encoding: "utf8" }).split(" ")[0];
const slugify = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "storycut-project";
const ensureProject = (dir) => ["input", "analysis", "creative", "timeline", "output", "qa"].forEach((name) => mkdirSync(join(dir, name), { recursive: true }));

const help = () => {
  console.log(`StoryCut local runtime\n\nCommands:\n  init       Create a project and rights gate\n  probe      Save ffprobe JSON for local media\n  analyze    Write an abstract reference-structure draft\n  manifest   Build a reusable Manifest from local clips\n  assemble   Render a quick FFmpeg assembly from the Manifest\n  validate   Validate timeline continuity and media references\n\nExamples:\n  node "自动化剪辑MCP/skills/storycut/scripts/storycut.mjs" init --project storycut/demo --input ./clips\n  node "自动化剪辑MCP/skills/storycut/scripts/storycut.mjs" probe --project storycut/demo\n  node "自动化剪辑MCP/skills/storycut/scripts/storycut.mjs" manifest --project storycut/demo --duration 26000\n  node "自动化剪辑MCP/skills/storycut/scripts/storycut.mjs" assemble --project storycut/demo\n`);
};

if (command === "help" || command === "--help") help();
else if (command === "init") {
  const project = resolve(flag("--project", "storycut/project"));
  const input = flag("--input");
  if (!input) fail("init requires --input");
  ensureProject(project);
  const rights = `# Rights Check\n\nStatus: CONDITIONAL\n\n- Input directory: ${resolve(input)}\n- Source status: user must confirm ownership or license.\n- Commercial publication, identifiable people, voices, music, fonts, and AI processing require separate confirmation.\n- Reference media may be used for abstract structure research only.\n`;
  writeFileSync(join(project, "qa/rights-check.md"), rights);
  console.log(`Initialized ${project}`);
  console.log(`Copy or place licensed media in ${join(project, "input")}`);
}
else if (command === "probe") {
  const project = resolve(flag("--project", "storycut/project"));
  const files = listMedia(join(project, "input"));
  if (!files.length) fail(`no media found in ${join(project, "input")}`);
  mkdirSync(join(project, "analysis/probes"), { recursive: true });
  const rows = files.map((file) => {
    const data = probe(file);
    const output = join(project, "analysis/probes", `${basename(file)}.json`);
    writeFileSync(output, JSON.stringify(data, null, 2));
    return { file: basename(file), durationMs: durationMs(data), sha256: sha256(file), width: data.streams?.find((s) => s.codec_type === "video")?.width ?? null, height: data.streams?.find((s) => s.codec_type === "video")?.height ?? null };
  });
  writeFileSync(join(project, "analysis/media-index.json"), JSON.stringify({ generatedAt: new Date().toISOString(), files: rows }, null, 2));
  console.log(`Probed ${files.length} media files`);
}
else if (command === "analyze") {
  const project = resolve(flag("--project", "storycut/project"));
  const reference = flag("--reference");
  const referenceDuration = reference && existsSync(reference) ? durationMs(probe(reference)) : null;
  const structure = { schemaVersion: "0.1.0", source: reference ? "local-reference-structure-only" : "user-described-reference", referenceDurationMs: referenceDuration, hook_type: "result-first-or-promise", story_beats: ["hook", "problem", "proof", "payoff", "cta"], pace: { targetDurationMs: Number(flag("--duration", 26000)), cutDensity: "fast", pauses: "short" }, visual_grammar: { preferredShots: ["wide-context", "close-detail", "action-proof", "result"], captionZone: "lower-safe-area" }, caption_grammar: { maxLines: 2, emphasis: "original-keywords-only" }, emotion_curve: [0.8, 0.45, 0.6, 0.9, 0.7], retention_hypotheses: ["show the result early", "change visual evidence frequently", "end with a concrete CTA"] };
  mkdirSync(join(project, "analysis"), { recursive: true });
  writeFileSync(join(project, "analysis/reference-structure.json"), JSON.stringify(structure, null, 2));
  console.log(`Wrote abstract structure draft to ${join(project, "analysis/reference-structure.json")}`);
}
else if (command === "manifest") {
  const project = resolve(flag("--project", "storycut/project"));
  const files = listMedia(join(project, "input"));
  if (!files.length) fail(`no media found in ${join(project, "input")}`);
  const total = Number(flag("--duration", 26000));
  const maxClips = Number(flag("--max-clips", 18));
  const selected = files.slice(0, maxClips);
  const perClip = Math.floor(total / selected.length);
  let cursor = 0;
  const assets = selected.map((file, index) => ({ id: `video-${String(index + 1).padStart(2, "0")}`, kind: "video", uri: `input/${basename(file)}`, sha256: sha256(file), rightsId: "user-confirmation-required", aiGenerated: false }));
  const clips = selected.map((file, index) => { const inMs = cursor; const outMs = index === selected.length - 1 ? total : cursor + perClip; cursor = outMs; return { id: `clip-${String(index + 1).padStart(2, "0")}`, assetId: assets[index].id, timelineInMs: inMs, timelineOutMs: outMs, sourceInMs: 0, sourceOutMs: outMs - inMs, transition: "cut" }; });
  const manifest = { schemaVersion: "0.1.0", project: { id: slugify(basename(project)), title: basename(project), version: 1, createdAt: new Date().toISOString(), conceptId: "original-rebuild-pending", platform: flag("--platform", "douyin"), objective: "original-short-video" }, rightsStatus: "CONDITIONAL", canvas: { width: 1080, height: 1920, fps: 30, durationMs: total, safeArea: { top: 160, right: 110, bottom: 320, left: 110 } }, assets, tracks: [{ id: "main-video", kind: "video", clips }], disclosure: { visibleAiLabel: false, metadataAiLabel: false, platformDisclosureRequired: true, contentId: `${slugify(basename(project))}-v1` }, reproducibility: { tools: [{ name: "StoryCut", version: "0.1.0" }, { name: "FFmpeg", version: "detected-at-render-time" }], promptSummary: "Generated assembly from licensed local media; creative structure and copy require review.", renderCommand: `storycut assemble --project ${project}` } };
  writeFileSync(join(project, "timeline/manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(`Wrote ${join(project, "timeline/manifest.json")}`);
}
else if (command === "validate") {
  const project = resolve(flag("--project", "storycut/project"));
  const manifest = JSON.parse(readFileSync(join(project, "timeline/manifest.json"), "utf8"));
  const track = manifest.tracks.find((item) => item.kind === "video");
  if (!track) fail("manifest has no video track");
  let cursor = 0;
  for (const clip of track.clips) { if (clip.timelineInMs !== cursor || clip.timelineOutMs <= clip.timelineInMs) fail(`timeline discontinuity at ${clip.id}`); if (!manifest.assets.some((asset) => asset.id === clip.assetId)) fail(`missing asset ${clip.assetId}`); cursor = clip.timelineOutMs; }
  if (cursor !== manifest.canvas.durationMs) fail(`timeline ends at ${cursor}ms, expected ${manifest.canvas.durationMs}ms`);
  console.log(`Valid timeline: ${track.clips.length} clips, ${cursor}ms`);
}
else if (command === "assemble") {
  const project = resolve(flag("--project", "storycut/project"));
  const manifest = JSON.parse(readFileSync(join(project, "timeline/manifest.json"), "utf8"));
  const videoTrack = manifest.tracks.find((item) => item.kind === "video");
  const assets = new Map(manifest.assets.map((asset) => [asset.id, asset]));
  const files = videoTrack?.clips.map((clip) => resolve(project, assets.get(clip.assetId).uri)) ?? [];
  if (!files.length) fail("manifest has no video clips");
  mkdirSync(join(project, "output"), { recursive: true });
  const concat = files.map((file) => `file '${file.replaceAll("'", "'\\''")}'`).join("\n") + "\n";
  const listPath = join(project, "timeline/auto-concat.txt");
  writeFileSync(listPath, concat);
  const output = join(project, "output/auto-assembly.mp4");
  const targetSeconds = manifest.canvas.durationMs / 1000;
  run(ffmpeg, ["-hide_banner", "-y", "-f", "concat", "-safe", "0", "-i", listPath, "-vf", `scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=30,tpad=stop_mode=clone:stop_duration=${targetSeconds},trim=duration=${targetSeconds}`, "-frames:v", String(Math.round(targetSeconds * 30)), "-an", "-c:v", "libx264", "-crf", "22", "-pix_fmt", "yuv420p", output], { stdio: "inherit" });
  console.log(`Wrote ${output}`);
}
else fail(`unknown command ${command}; run with --help`);
