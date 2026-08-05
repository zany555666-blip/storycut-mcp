#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const workspace = resolve(here, "../..");
const skillScripts = resolve(here, "../skills/storycut/scripts");
const sourceInput = resolve(workspace, "storycut/5-10-douyin/input");
const ffmpeg = resolve(workspace, "node_modules/ffmpeg-static/ffmpeg");
const ffprobe = resolve(workspace, `node_modules/ffprobe-static/bin/darwin/${process.arch === "arm64" ? "arm64" : "x64"}/ffprobe`);
const keep = process.argv.includes("--keep");
const useRemotion = process.argv.includes("--remotion");
if (!existsSync(sourceInput)) throw new Error(`Regression source input is missing: ${sourceInput}`);
if (!existsSync(ffmpeg) || !existsSync(ffprobe)) throw new Error("Bundled FFmpeg/ffprobe is required for regression testing");

const project = mkdtempSync(join(tmpdir(), "storycut-regression-"));
const checks = [];
const check = (name, condition, detail = "") => {
  if (!condition) throw new Error(`Regression check failed: ${name}${detail ? ` (${detail})` : ""}`);
  checks.push(name);
};
const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, { cwd: workspace, encoding: "utf8", ...options });
  if (result.status !== 0) throw new Error(`${command} failed\n${result.stderr || result.stdout}`);
  return result.stdout;
};

try {
  for (const directory of ["input", "analysis", "creative", "timeline", "output", "qa", "assets"]) {
    mkdirSync(join(project, directory), { recursive: true });
  }
  const media = readdirSync(sourceInput)
    .filter((name) => [".mov", ".mp4", ".m4v"].includes(extname(name).toLowerCase()) && !/screenrecording/i.test(name))
    .sort()
    .slice(0, 8);
  check("eight licensed test media inputs are available", media.length === 8, `found ${media.length}`);
  for (const file of media) symlinkSync(resolve(sourceInput, file), join(project, "input", file));
  writeFileSync(join(project, "qa/rights-check.md"), "# Rights Check\n\nStatus: CONDITIONAL\n\nRegression test only; not approved for publication.\n");

  const roles = ["result", "before", "process", "detail", "proof", "payoff", "cta", "context"];
  writeFileSync(join(project, "analysis/shot-annotations.json"), JSON.stringify({
    createdAt: new Date().toISOString(),
    shots: media.map((file, index) => ({
      file,
      role: roles[index],
      energy: index % 3 === 0 ? 5 : 3,
      quality: 80 - index,
      preferredInMs: 0,
      preferredOutMs: 2400,
    })),
  }, null, 2));
  run(process.execPath, [resolve(skillScripts, "professional_plan.mjs"), "--project", project, "--duration", "10000", "--bpm", "120", "--objective", "StoryCut professional render regression"]);
  const plan = JSON.parse(readFileSync(join(project, "creative/professional-edit-plan.json"), "utf8"));
  check("professional plan has at least eight shots", plan.shots.length >= 8, String(plan.shots.length));
  check("professional plan covers at least four semantic roles", new Set(plan.shots.map((shot) => shot.role)).size >= 4);

  const styleChoices = {
    version: "0.1.0",
    caption: {
      enabled: true,
      presetId: "regression-safe-bold",
      fontFamily: "PingFang SC",
      fontSizePx: 68,
      hookFontSizePx: 82,
      primaryColor: "#FFFFFF",
      highlightColor: "#FFD54A",
      outlineColor: "#111111",
      outlineWidthPx: 5,
      position: "bottom",
      marginBottomPx: 340,
      maxLines: 2,
      charsPerLine: 14,
      wordHighlight: false,
      animation: {
        presetId: "static",
        renderer: "libass",
        combineTokensWithinMs: 900,
        activeScale: 1,
        entryDurationMs: 0,
        exitDurationMs: 0,
        maxTokensPerPage: 8,
        tokenTimingSource: "manual",
      },
    },
    voice: { mode: "none", rate: 1, pitchSemitones: 0, volumeDb: 0, aiGenerated: false },
    approval: { status: "APPROVED", approvedBy: "user-delegated", approvedAt: new Date().toISOString(), previewPaths: [] },
  };
  writeFileSync(join(project, "creative/style-choices.json"), JSON.stringify(styleChoices, null, 2));
  check("style choices are explicitly approved", styleChoices.approval.status === "APPROVED");

  const voice = join(project, "assets/regression-voice.wav");
  const music = join(project, "assets/regression-music.wav");
  execFileSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=220:duration=10", "-filter:a", "volume=0.04", voice]);
  execFileSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=110:duration=10", "-filter:a", "volume=0.02", music]);
  check("two audio layers were generated", existsSync(voice) && existsSync(music));
  run("python3", [resolve(skillScripts, "beat_detect.py"), music, "--output", join(project, "analysis/beat-grid.json"), "--ffmpeg", ffmpeg]);
  const beatGrid = JSON.parse(readFileSync(join(project, "analysis/beat-grid.json"), "utf8"));
  check("local beat analysis produced a BPM grid", beatGrid.bpm >= 60 && beatGrid.beatTimesMs.length > 5, String(beatGrid.bpm));

  const captions = Array.from({ length: 5 }, (_, index) => ({ startMs: index * 2000, endMs: (index + 1) * 2000, text: `回归字幕 ${index + 1}` }));
  const request = {
    outputFile: "output/professional.mp4",
    styleChoicesFile: "creative/style-choices.json",
    captions,
    voiceFile: "assets/regression-voice.wav",
    musicFile: "assets/regression-music.wav",
    platform: "test",
    rightsStatus: "CONDITIONAL",
    qualityThreshold: 75,
    overwrite: false,
    approvalConfirmed: true,
    generateSoundDesign: true,
    renderer: useRemotion ? "remotion" : "ffmpeg",
  };
  const requestFile = join(project, "analysis/render-request.json");
  writeFileSync(requestFile, JSON.stringify(request, null, 2));
  run(process.execPath, [resolve(skillScripts, "professional_render.mjs"), "--project", project, "--request", requestFile]);

  const output = join(project, "output/professional.mp4");
  const manifestPath = join(project, "timeline/manifest.json");
  check("professional render output exists", existsSync(output));
  check("professional manifest exists", existsSync(manifestPath));
  const duration = Number(execFileSync(ffprobe, ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", output], { encoding: "utf8" }).trim());
  check("render duration is ten seconds", Math.abs(duration - 10) < 0.1, String(duration));

  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  check("manifest contains voice, music, and generated SFX tracks", ["voice", "music", "sfx"].every((id) => manifest.tracks.some((track) => track.id === id)));
  check("captions cover the full timeline", manifest.tracks.find((track) => track.kind === "caption")?.clips.length === 5);

  run(process.execPath, [resolve(skillScripts, "media_qa.mjs"), "--media", output, "--output", join(project, "qa/media-qa.json")]);
  const mediaQa = JSON.parse(readFileSync(join(project, "qa/media-qa.json"), "utf8"));
  check("rendered-media QA passes", mediaQa.status === "PASS");
  run(process.execPath, [resolve(skillScripts, "quality_gate.mjs"), "--project", project, "--threshold", "75"]);
  const quality = JSON.parse(readFileSync(join(project, "qa/professional-quality-report.json"), "utf8"));
  check("professional quality gate passes", quality.status === "PASS" && quality.score >= 75, `${quality.status} ${quality.score}`);
  run(process.execPath, [resolve(skillScripts, "storycut.mjs"), "validate", "--project", project]);
  check("active manifest validates", true);

  console.log(JSON.stringify({ status: "PASS", checks: checks.length, assertions: checks, qualityScore: quality.score, temporaryProject: keep ? project : null }, null, 2));
} finally {
  if (!keep) rmSync(project, { recursive: true, force: true });
}
