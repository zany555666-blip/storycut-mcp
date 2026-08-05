#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

const valueAfter = (flag, fallback) => {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const project = resolve(valueAfter("--project", "storycut/project"));
const durationMs = Number(valueAfter("--duration", "26000"));
const requestedBpm = Number(valueAfter("--bpm", "120"));
const objective = valueAfter("--objective", "result-first transformation story");
const annotationsPath = join(project, "analysis/shot-annotations.json");
if (!existsSync(annotationsPath)) throw new Error(`Missing semantic shot annotations: ${annotationsPath}`);

const annotations = JSON.parse(readFileSync(annotationsPath, "utf8")).shots ?? [];
if (annotations.length < 5) throw new Error("Professional planning requires at least five semantically annotated shots");
const beatAnalysisPath = join(project, "analysis/beat-grid.json");
const beatAnalysis = existsSync(beatAnalysisPath) ? JSON.parse(readFileSync(beatAnalysisPath, "utf8")) : null;
const bpm = Number(beatAnalysis?.bpm ?? requestedBpm);
const beatMs = 60_000 / bpm;
const beatTimesMs = Array.isArray(beatAnalysis?.beatTimesMs) ? beatAnalysis.beatTimesMs : [];
const phases = [
  { id: "hook", from: 0, to: 0.12, roles: ["result", "payoff", "proof"] },
  { id: "problem", from: 0.12, to: 0.30, roles: ["before", "problem", "context"] },
  { id: "process", from: 0.30, to: 0.68, roles: ["process", "detail"] },
  { id: "proof", from: 0.68, to: 0.86, roles: ["proof", "detail", "process"] },
  { id: "payoff", from: 0.86, to: 0.94, roles: ["payoff", "result"] },
  { id: "cta", from: 0.94, to: 1, roles: ["cta", "result", "payoff"] },
];
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const usage = new Map();
const shots = [];

for (const phase of phases) {
  const phaseStart = Math.round(durationMs * phase.from);
  const phaseEnd = Math.round(durationMs * phase.to);
  let cursor = phaseStart;
  while (cursor < phaseEnd) {
    const ranked = annotations
      .filter((shot) => phase.roles.includes(shot.role))
      .map((shot) => ({ ...shot, rank: (shot.energy ?? 3) * 10 + (shot.quality ?? 70) - (usage.get(shot.file) ?? 0) * 35 }))
      .sort((a, b) => b.rank - a.rank);
    const shot = ranked[0] ?? annotations[(shots.length + phase.id.length) % annotations.length];
    const availableMs = Math.max(500, (shot.preferredOutMs ?? 2500) - (shot.preferredInMs ?? 0));
    const beatCount = phase.id === "hook" || (shot.energy ?? 3) >= 4 ? 2 : 3;
    const targetOut = cursor + clamp(Math.round(beatMs * beatCount), 650, 2200);
    const snappedOut = beatTimesMs.find((time) => time >= targetOut - beatMs * 0.25 && time <= targetOut + beatMs * 0.35);
    const clipMs = Math.min(phaseEnd - cursor, availableMs, Math.max(450, (snappedOut ?? targetOut) - cursor));
    const majorBoundary = cursor === phaseStart && phaseStart > 0;
    shots.push({
      id: `shot-${String(shots.length + 1).padStart(2, "0")}`,
      file: shot.file,
      role: shot.role,
      phase: phase.id,
      timelineInMs: cursor,
      timelineOutMs: cursor + clipMs,
      sourceInMs: shot.preferredInMs ?? 0,
      sourceOutMs: (shot.preferredInMs ?? 0) + clipMs,
      transition: majorBoundary ? "flash" : (shot.energy ?? 3) >= 5 ? "whip" : "cut",
      effect: phase.id === "process" && (shot.energy ?? 3) >= 4 ? "subtle-push-in" : "none",
      beatAligned: true,
    });
    usage.set(shot.file, (usage.get(shot.file) ?? 0) + 1);
    cursor += clipMs;
  }
}

const plan = {
  schemaVersion: "0.2.0",
  project: basename(project),
  objective,
  durationMs,
  bpm,
  beatMs,
  beatSource: beatAnalysis ? `analysis/beat-grid.json (${beatAnalysis.method})` : "requested BPM grid",
  strategy: "semantic-role selection with phase-specific pacing and detected-beat-quantized cuts",
  rendererPreference: ["remotion", "ffmpeg-libass-fallback"],
  shots,
  audioPlan: {
    voice: "required when the story depends on claims or explanation",
    music: "licensed track or original generated pulse bed only",
    sfx: ["hook-impact", "phase-whoosh", "payoff-impact", "cta-resolve"],
    ducking: { voiceOverMusicDb: -12, attackMs: 80, releaseMs: 220 },
  },
  visualPlan: {
    grade: "shot-matched exposure, contrast, white balance, then mild sharpening",
    transitionRule: "cuts by default; flash/whip only at semantic boundaries or motivated motion",
    captions: "word-timed captions across spoken content plus distinct Hook and CTA treatments",
  },
};
mkdirSync(join(project, "creative"), { recursive: true });
const output = join(project, "creative/professional-edit-plan.json");
writeFileSync(output, JSON.stringify(plan, null, 2));
console.log(output);
