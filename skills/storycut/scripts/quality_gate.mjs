#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const valueAfter = (flag, fallback) => {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const project = resolve(valueAfter("--project", "storycut/project"));
const threshold = Number(valueAfter("--threshold", "75"));
const manifestPath = join(project, "timeline/manifest.json");
if (!existsSync(manifestPath)) throw new Error(`Missing StoryCut Manifest: ${manifestPath}`);
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const tracks = manifest.tracks ?? [];
const videoTrack = tracks.find((track) => track.kind === "video" || track.id === "main-video");
const clips = videoTrack?.clips ?? [];
const durationMs = manifest.canvas?.durationMs ?? Math.max(0, ...clips.map((clip) => clip.timelineOutMs ?? 0));
const clipDurations = clips.map((clip) => clip.timelineOutMs - clip.timelineInMs);
const averageClipMs = clipDurations.reduce((sum, value) => sum + value, 0) / Math.max(1, clipDurations.length);
const variance = clipDurations.reduce((sum, value) => sum + (value - averageClipMs) ** 2, 0) / Math.max(1, clipDurations.length);
const pacingVariation = averageClipMs ? Math.sqrt(variance) / averageClipMs : 0;
const consecutiveRepeats = clips.filter((clip, index) => index > 0 && clip.assetId === clips[index - 1].assetId).length;
const uniqueAssetRatio = new Set(clips.map((clip) => clip.assetId).filter(Boolean)).size / Math.max(1, clips.length);
const maxClipMs = /documentary/i.test(manifest.project?.objective ?? "") ? 7000 : 4000;
const longClips = clipDurations.filter((value) => value > maxClipMs).length;
const transitions = new Set(clips.map((clip) => clip.transition ?? "cut"));
const captionTrack = tracks.find((track) => track.kind === "caption" || track.id === "captions");
const captionMs = (captionTrack?.clips ?? []).reduce((sum, clip) => sum + Math.max(0, clip.timelineOutMs - clip.timelineInMs), 0);
const captionCoverage = Math.min(1, captionMs / Math.max(1, durationMs));
const audioKinds = new Set(tracks.filter((track) => ["audio", "voice", "music", "sfx"].includes(track.kind) || /voice|music|sfx|sound/i.test(track.id)).map((track) => track.kind === "audio" ? track.id : track.kind));
const planPath = join(project, "creative/professional-edit-plan.json");
const plan = existsSync(planPath) ? JSON.parse(readFileSync(planPath, "utf8")) : null;
const mediaQaPath = join(project, "qa/media-qa.json");
const mediaQa = existsSync(mediaQaPath) ? JSON.parse(readFileSync(mediaQaPath, "utf8")) : null;
const semanticRoles = new Set((plan?.shots ?? []).map((shot) => shot.role).filter(Boolean));
const styleApproved = manifest.styleChoices?.approval?.status === "APPROVED"
  || manifest.styleChoices?.status === "APPROVED"
  || manifest.styleChoices?.confirmationStatus === "APPROVED";
const scores = {
  structure: Math.min(25, semanticRoles.size * 4 + (plan?.shots?.length >= 8 ? 5 : 0)),
  pacing: Math.max(0, Math.min(20, 8 + Math.min(6, clips.length / 2) + (pacingVariation >= 0.16 ? 4 : 0) + (transitions.size > 1 ? 2 : 0) - longClips * 3)),
  visual: Math.max(0, Math.min(20, 8 + uniqueAssetRatio * 12 - consecutiveRepeats * 5)),
  audio: Math.min(20, audioKinds.size * 7),
  captions: Math.min(15, captionCoverage * 12 + (styleApproved ? 3 : 0)),
};
const total = Math.round(Object.values(scores).reduce((sum, value) => sum + value, 0));
const blockers = [];
if (durationMs >= 15_000 && clips.length < 8) blockers.push("insufficient shot density for a short-form professional edit");
if (semanticRoles.size < 4) blockers.push("no semantic shot-role plan covering at least four story functions");
if (durationMs >= 15_000 && audioKinds.size < 2) blockers.push("audio design needs at least two layers among voice, music, and SFX");
if (captionCoverage < 0.35) blockers.push("captions cover less than 35% of the timeline");
if (consecutiveRepeats > 0) blockers.push("consecutive shots reuse the same asset");
if (longClips > 0) blockers.push(`${longClips} clip(s) exceed the ${maxClipMs}ms pacing limit`);
if (total < threshold) blockers.push(`quality score ${total} is below threshold ${threshold}`);
if (!mediaQa) blockers.push("rendered-media QA has not been run");
else if (mediaQa.status !== "PASS") blockers.push(...mediaQa.blockers.map((item) => `media QA: ${item}`));
const status = blockers.length ? "FAIL" : "PASS";
const report = {
  status,
  threshold,
  score: total,
  scores,
  metrics: { durationMs, shotCount: clips.length, averageClipMs: Math.round(averageClipMs), pacingVariation: Number(pacingVariation.toFixed(3)), uniqueAssetRatio: Number(uniqueAssetRatio.toFixed(3)), transitions: [...transitions], audioLayers: [...audioKinds], captionCoverage: Number(captionCoverage.toFixed(3)), semanticRoles: [...semanticRoles] },
  blockers,
  mediaQa: mediaQa ? { status: mediaQa.status, blackFrames: mediaQa.blackFrames.length, freezes: mediaQa.freezes.length, silences: mediaQa.silences.length } : null,
  note: "This gate detects structural production risk; final release still requires human visual and audio review.",
};
mkdirSync(join(project, "qa"), { recursive: true });
const jsonPath = join(project, "qa/professional-quality-report.json");
const mdPath = join(project, "qa/professional-quality-report.md");
writeFileSync(jsonPath, JSON.stringify(report, null, 2));
writeFileSync(mdPath, `# Professional Quality Gate\n\n- Status: ${status}\n- Score: ${total}/100 (threshold ${threshold})\n- Shots: ${clips.length}\n- Average shot: ${Math.round(averageClipMs)}ms\n- Caption coverage: ${Math.round(captionCoverage * 100)}%\n- Audio layers: ${[...audioKinds].join(", ") || "none"}\n- Semantic roles: ${[...semanticRoles].join(", ") || "none"}\n\n## Blockers\n\n${blockers.length ? blockers.map((item) => `- ${item}`).join("\n") : "- None"}\n`);
console.log(JSON.stringify({ jsonPath, mdPath, ...report }, null, 2));
if (status === "FAIL") process.exitCode = 2;
