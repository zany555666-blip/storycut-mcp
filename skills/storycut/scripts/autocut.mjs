#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const project = resolve(process.argv[process.argv.indexOf("--project") + 1] ?? "storycut/project");
const durationMs = Number(process.argv[process.argv.indexOf("--duration") + 1] ?? 26000);
const hook = process.argv.includes("--hook") ? process.argv[process.argv.indexOf("--hook") + 1] : "先看结果，再看怎么做到";
const cta = process.argv.includes("--cta") ? process.argv[process.argv.indexOf("--cta") + 1] : "关注我，继续看完整改造";
const font = process.argv.includes("--font") ? process.argv[process.argv.indexOf("--font") + 1] : "/System/Library/Fonts/PingFang.ttc";
const asrModel = process.argv.includes("--no-asr") ? null : process.argv.includes("--asr-model") ? process.argv[process.argv.indexOf("--asr-model") + 1] : "small";
const asrLanguage = process.argv.includes("--language") ? process.argv[process.argv.indexOf("--language") + 1] : null;
const useVision = !process.argv.includes("--no-vision");
const maxClipMs = Number(process.argv.includes("--max-clip-ms") ? process.argv[process.argv.indexOf("--max-clip-ms") + 1] : 2300);
const heroFile = process.argv.includes("--hero-file") ? process.argv[process.argv.indexOf("--hero-file") + 1] : null;
const root = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const ffmpeg = existsSync(resolve(root, "../../../node_modules/ffmpeg-static/ffmpeg")) ? resolve(root, "../../../node_modules/ffmpeg-static/ffmpeg") : "ffmpeg";
const ffprobe = existsSync(resolve(root, `../../../node_modules/ffprobe-static/bin/darwin/${process.arch === "arm64" ? "arm64" : "x64"}/ffprobe`)) ? resolve(root, `../../../node_modules/ffprobe-static/bin/darwin/${process.arch === "arm64" ? "arm64" : "x64"}/ffprobe`) : "ffprobe";
const storycutPython = process.env.STORYCUT_PYTHON ?? "python3";
const cvPython = process.env.STORYCUT_CV_PYTHON ?? "/usr/bin/python3";
const run = (file, args, options = {}) => { const result = spawnSync(file, args, { encoding: "utf8", ...options }); if (result.status !== 0) throw new Error(result.stderr || `${file} failed`); return result.stdout; };
const probe = (file) => JSON.parse(execFileSync(ffprobe, ["-v", "error", "-show_format", "-show_streams", "-of", "json", file], { encoding: "utf8" }));
const media = readdirSync(join(project, "input"), { withFileTypes: true }).filter((e) => (e.isFile() || e.isSymbolicLink()) && [".mov", ".mp4", ".m4v", ".mkv", ".webm"].includes(extname(e.name).toLowerCase())).map((e) => join(project, "input", e.name)).sort();
if (!media.length) throw new Error(`No local media in ${join(project, "input")}`);
for (const dir of ["analysis", "creative", "timeline", "output", "qa"]) mkdirSync(join(project, dir), { recursive: true });

let transcriptPath = null;
if (asrModel) {
  const firstAudio = media[0];
  transcriptPath = join(project, "analysis/transcript.json");
  const transcriber = resolve(root, "scripts/transcribe.py");
  run(storycutPython, [transcriber, firstAudio, "--output", transcriptPath, "--model", asrModel, ...(asrLanguage ? ["--language", asrLanguage] : [])], { stdio: "inherit" });
}

let visualScores = new Map();
let visualAnalysisPath = null;
if (useVision) {
  visualAnalysisPath = join(project, "analysis/visual-scores.json");
  const visualScorer = resolve(root, "scripts/visual_score.py");
  run(cvPython, [visualScorer, "--input-dir", join(project, "input"), "--output", visualAnalysisPath], { stdio: "inherit" });
  const visualAnalysis = JSON.parse(readFileSync(visualAnalysisPath, "utf8"));
  visualScores = new Map(visualAnalysis.shots.map((shot) => [shot.file, shot]));
}

const candidates = [];
for (const [assetIndex, file] of media.entries()) {
  const metadata = probe(file);
  const video = metadata.streams.find((stream) => stream.codec_type === "video");
  const audio = metadata.streams.find((stream) => stream.codec_type === "audio");
  const sourceDurationMs = Math.round(Number(metadata.format.duration ?? 0) * 1000);
  const idealDurationScore = Math.max(0, 1 - Math.abs(Math.min(sourceDurationMs, 2800) - 1800) / 1800);
  const resolutionScore = video ? Math.min(1, (video.width * video.height) / (480 * 854)) : 0;
  const audioScore = audio ? 1 : 0.45;
  const technicalScore = Math.round((idealDurationScore * 0.35 + resolutionScore * 0.45 + audioScore * 0.2) * 100);
  const visual = visualScores.get(basename(file));
  const score = visual ? Math.round(technicalScore * 0.55 + visual.finalVisualScore * 0.45) : technicalScore;
  candidates.push({ id: `candidate-${String(assetIndex + 1).padStart(2, "0")}`, file: basename(file), sourceInMs: 0, sourceOutMs: sourceDurationMs, durationMs: sourceDurationMs, score, scoreBreakdown: { technical: technicalScore, idealDuration: Math.round(idealDurationScore * 100), resolution: Math.round(resolutionScore * 100), audio: Math.round(audioScore * 100), visual: visual?.finalVisualScore ?? null, sharpness: visual?.scoreBreakdown?.sharpness ?? null, motion: visual?.scoreBreakdown?.motion ?? null, duplicatePenalty: visual?.duplicatePenalty ?? 0 }, reasons: ["technical quality scored from local media probe", ...(visual?.labels ?? []), audio ? "contains audio" : "silent source"] });
}
candidates.sort((a, b) => b.score - a.score);
if (heroFile) {
  const heroIndex = candidates.findIndex((candidate) => candidate.file === heroFile);
  if (heroIndex < 0) throw new Error(`Hero file is not in the project input: ${heroFile}`);
  candidates.unshift(candidates.splice(heroIndex, 1)[0]);
}

const selected = [];
let accumulated = 0;
for (let round = 0; accumulated < durationMs && round < 12; round += 1) {
  for (const candidate of candidates) {
    if (accumulated >= durationMs) break;
    const clipDuration = Math.min(candidate.durationMs, maxClipMs, durationMs - accumulated);
    selected.push({ ...candidate, id: `${candidate.id}-take-${round + 1}`, timelineInMs: accumulated, timelineOutMs: accumulated + clipDuration, sourceOutMs: clipDuration });
    accumulated += clipDuration;
  }
}
if (accumulated < durationMs) selected.push({ ...selected.at(-1), id: "freeze-tail", timelineInMs: accumulated, timelineOutMs: durationMs, sourceInMs: Math.max(0, selected.at(-1).sourceOutMs - 1), sourceOutMs: selected.at(-1).sourceOutMs, reasons: ["short freeze-tail fills remaining duration"] });

const manifestAssets = selected.filter((clip) => clip.id !== "freeze-tail").map((clip, index) => ({ id: `asset-${index + 1}`, kind: "video", uri: `input/${clip.file}`, sha256: "pending-probe-hash", rightsId: "user-confirmation-required", aiGenerated: false }));
const assetFor = new Map(manifestAssets.map((asset) => [asset.uri.slice(6), asset.id]));
const clips = selected.map((clip, index) => ({ id: `shot-${String(index + 1).padStart(2, "0")}`, assetId: assetFor.get(clip.file) ?? assetFor.get(selected[Math.max(0, index - 1)].file), timelineInMs: clip.timelineInMs, timelineOutMs: clip.timelineOutMs, sourceInMs: clip.sourceInMs, sourceOutMs: clip.sourceOutMs, transition: "cut", style: clip.id === "freeze-tail" ? { freeze: true } : undefined })).map((clip) => { if (!clip.style) delete clip.style; return clip; });
const manifest = { schemaVersion: "0.1.0", project: { id: basename(project).toLowerCase().replace(/[^a-z0-9-]/g, "-"), title: `${basename(project)} AutoCut`, version: 1, createdAt: new Date().toISOString(), conceptId: "agent-original-rebuild", platform: "douyin", objective: "original-short-video" }, rightsStatus: "CONDITIONAL", canvas: { width: 1080, height: 1920, fps: 30, durationMs, safeArea: { top: 160, right: 110, bottom: 320, left: 110 } }, assets: manifestAssets, tracks: [{ id: "main-video", kind: "video", clips }, { id: "captions", kind: "caption", clips: [{ id: "hook", timelineInMs: 0, timelineOutMs: Math.min(2200, durationMs), text: hook }, { id: "cta", timelineInMs: Math.max(0, durationMs - 2200), timelineOutMs: durationMs, text: cta }] }], disclosure: { visibleAiLabel: false, metadataAiLabel: false, platformDisclosureRequired: true, contentId: `${basename(project)}-autocut-v1` }, reproducibility: { tools: [{ name: "StoryCut", version: "0.5.0" }, { name: "FFmpeg", version: "detected-at-render-time" }], promptSummary: "Technical candidate selection plus agent-approved original Hook and CTA.", renderCommand: `node "自动化剪辑MCP/skills/storycut/scripts/autocut.mjs" --project "${project}"` } };
writeFileSync(join(project, "analysis/candidates.json"), JSON.stringify({ scoring: visualAnalysisPath ? "technical-plus-opencv-visual-quality" : "technical-only", maxClipMs, heroFile, candidates }, null, 2));
writeFileSync(join(project, "creative/autocut-storyboard.json"), JSON.stringify({ hook, beats: ["hook", "problem", "proof", "payoff", "cta"], selectedShots: selected.map((clip) => ({ id: clip.id, file: clip.file, timelineInMs: clip.timelineInMs, timelineOutMs: clip.timelineOutMs, score: clip.score })), cta }, null, 2));
writeFileSync(join(project, "timeline/manifest.json"), JSON.stringify(manifest, null, 2));
const assTime = (ms) => { const centiseconds = Math.floor(ms / 10); const hours = Math.floor(centiseconds / 360000); const minutes = Math.floor((centiseconds % 360000) / 6000); const seconds = Math.floor((centiseconds % 6000) / 100); const cs = centiseconds % 100; return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(cs).padStart(2, "0")}`; };
const assEscape = (text) => text.replaceAll("\\", "\\\\").replaceAll("{", "\\{").replaceAll("}", "\\}");
const ass = `[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Outer,PingFang SC,82,&H004DD8FF,&H004DD8FF,&H00111111,&H00000000,-1,0,0,0,100,100,0,0,1,13,0,2,60,60,370,1\nStyle: Inner,PingFang SC,82,&H004DD8FF,&H004DD8FF,&H00303BFF,&H00000000,-1,0,0,0,100,100,0,0,1,7,0,2,60,60,370,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,${assTime(0)},${assTime(Math.min(2200, durationMs))},Outer,,0,0,0,,{\\fad(80,80)\\fscx72\\fscy76\\t(0,180,\\fscx100\\fscy104)\\t(180,300,\\fscx92\\fscy100)}${assEscape(hook)}\nDialogue: 1,${assTime(0)},${assTime(Math.min(2200, durationMs))},Inner,,0,0,0,,{\\fad(80,80)\\fscx72\\fscy76\\t(0,180,\\fscx100\\fscy104)\\t(180,300,\\fscx92\\fscy100)}${assEscape(hook)}\nDialogue: 0,${assTime(Math.max(0, durationMs - 2200))},${assTime(durationMs)},Outer,,0,0,0,,{\\fad(80,60)\\fscx72\\fscy76\\t(0,180,\\fscx100\\fscy104)\\t(180,300,\\fscx92\\fscy100)}${assEscape(cta)}\nDialogue: 1,${assTime(Math.max(0, durationMs - 2200))},${assTime(durationMs)},Inner,,0,0,0,,{\\fad(80,60)\\fscx72\\fscy76\\t(0,180,\\fscx100\\fscy104)\\t(180,300,\\fscx92\\fscy100)}${assEscape(cta)}\n`;
const assPath = join(project, "timeline/autocut.ass");
writeFileSync(assPath, ass);

const inputs = selected.filter((clip) => clip.id !== "freeze-tail");
const filterParts = [];
const inputArgs = ["-hide_banner", "-y"];
inputs.forEach((clip, index) => { inputArgs.push("-ss", String(clip.sourceInMs / 1000), "-t", String((clip.sourceOutMs - clip.sourceInMs) / 1000), "-i", join(project, "input", clip.file)); filterParts.push(`[${index}:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=30[v${index}]`); if (clip.scoreBreakdown.audio > 0) filterParts.push(`[${index}:a]aresample=48000,atrim=duration=${(clip.sourceOutMs - clip.sourceInMs) / 1000},asetpts=PTS-STARTPTS[a${index}]`); });
const concatInputs = inputs.map((_, index) => `[v${index}]`).join("");
const audioInputs = inputs.map((clip, index) => clip.scoreBreakdown.audio > 0 ? `[a${index}]` : "").join("");
const hasAudio = audioInputs.length > 0;
const interleavedInputs = inputs.map((clip, index) => `[v${index}]${clip.scoreBreakdown.audio > 0 ? `[a${index}]` : ""}`).join("");
filterParts.push(`${interleavedInputs}concat=n=${inputs.length}:v=1:a=${hasAudio ? 1 : 0}[base]${hasAudio ? "[sound]" : ""}`);
const freezeDuration = Math.max(0, (durationMs - accumulated) / 1000);
const escapedAss = assPath.replaceAll("\\", "/").replaceAll(":", "\\:");
filterParts.push(`[base]tpad=stop_mode=clone:stop_duration=${freezeDuration},trim=duration=${durationMs / 1000},subtitles='${escapedAss}'[out]`);
if (hasAudio) filterParts.push(`[sound]apad,atrim=duration=${durationMs / 1000},asetpts=PTS-STARTPTS[outa]`);
mkdirSync(join(project, "output"), { recursive: true });
run(ffmpeg, [...inputArgs, "-filter_complex", filterParts.join(";"), "-map", "[out]", ...(hasAudio ? ["-map", "[outa]"] : ["-an"]), "-frames:v", String(Math.round(durationMs / 1000 * 30)), "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p", ...(hasAudio ? ["-c:a", "aac", "-ar", "48000", "-b:a", "192k"] : []), join(project, "output/autocut.mp4")], { stdio: "inherit" });
writeFileSync(join(project, "qa/autocut-report.md"), `# AutoCut Report\n\n- Status: PASS FOR REVIEW, CONDITIONAL FOR PUBLICATION\n- Candidate scoring: ${visualAnalysisPath ? "technical + OpenCV visual quality" : "technical-only"}; semantic story-beat scoring is not configured.\n- ASR: ${transcriptPath ? `faster-whisper ${asrModel}` : "not requested"}\n- Visual analysis: ${visualAnalysisPath ?? "not requested"}\n- Selected shots: ${selected.length}\n- Duration: ${durationMs}ms\n- Hook: ${hook}\n- CTA: ${cta}\n- Rights: confirm source ownership, people, voices, music, fonts, and claims before publishing.\n`);
console.log(`AutoCut wrote ${join(project, "output/autocut.mp4")}`);
