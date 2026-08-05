#!/usr/bin/env node
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const skillRoot = resolve(here, "..");
const soundDesignCli = resolve(here, "sound_design.mjs");
const valueAfter = (flag, fallback) => {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const project = resolve(valueAfter("--project", "storycut/project"));
const requestPath = resolve(valueAfter("--request", ""));
if (!requestPath || !existsSync(requestPath)) throw new Error("professional_render requires an existing --request JSON file");
const request = JSON.parse(readFileSync(requestPath, "utf8"));
const useRemotion = request.renderer === "remotion";
const planPath = join(project, "creative/professional-edit-plan.json");
if (!existsSync(planPath)) throw new Error(`Missing professional edit plan: ${planPath}`);
const plan = JSON.parse(readFileSync(planPath, "utf8"));
if (!Array.isArray(plan.shots) || plan.shots.length < 5) throw new Error("Professional render requires at least five planned shots");

const resolveInProject = (input, label) => {
  const path = resolve(project, input);
  const rel = relative(project, path);
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Error(`${label} must stay inside ${project}`);
  return path;
};
const stylePath = resolveInProject(request.styleChoicesFile ?? "creative/style-choices.json", "styleChoicesFile");
if (!existsSync(stylePath)) throw new Error(`Missing approved style choices: ${stylePath}`);
const styleChoices = JSON.parse(readFileSync(stylePath, "utf8"));
if (styleChoices.approval?.status !== "APPROVED") throw new Error("Style choices must be APPROVED before professional rendering");
if (request.approvalConfirmed !== true) throw new Error("approvalConfirmed=true is required for professional rendering");
const rightsPath = join(project, "qa/rights-check.md");
if (existsSync(rightsPath) && /Status:\s*BLOCKED/i.test(readFileSync(rightsPath, "utf8"))) {
  throw new Error("Rights gate is BLOCKED; rendering is not allowed");
}

const ffmpeg = existsSync(resolve(skillRoot, "../../../node_modules/ffmpeg-static/ffmpeg"))
  ? resolve(skillRoot, "../../../node_modules/ffmpeg-static/ffmpeg")
  : "ffmpeg";
const workspaceRoot = resolve(skillRoot, "../../..");
const remotion = resolve(workspaceRoot, "node_modules/.bin/remotion");
const output = resolveInProject(request.outputFile ?? "output/professional.mp4", "outputFile");
if (existsSync(output) && request.overwrite !== true) throw new Error(`Output already exists: ${output}`);
mkdirSync(dirname(output), { recursive: true });
mkdirSync(join(project, "timeline"), { recursive: true });
const partial = `${output}.partial.mp4`;
if (existsSync(partial)) unlinkSync(partial);

const hashFile = (path) => new Promise((resolvePromise, rejectPromise) => {
  const hash = createHash("sha256");
  const stream = createReadStream(path);
  stream.on("data", (chunk) => hash.update(chunk));
  stream.on("error", rejectPromise);
  stream.on("end", () => resolvePromise(hash.digest("hex")));
});

const uniqueFiles = [...new Set(plan.shots.map((shot) => shot.file))];
const videoAssets = await Promise.all(uniqueFiles.map(async (file, index) => {
  const path = resolveInProject(join("input", file), "planned shot file");
  if (!existsSync(path)) throw new Error(`Planned media is missing: ${file}`);
  return {
    id: `video-${String(index + 1).padStart(2, "0")}`,
    kind: "video",
    uri: `input/${file}`,
    sha256: await hashFile(path),
    rightsId: "user-confirmation-required",
    aiGenerated: false,
  };
}));
const assetIds = new Map(videoAssets.map((asset) => [asset.uri.slice(6), asset.id]));
const durationMs = Number(plan.durationMs ?? Math.max(...plan.shots.map((shot) => shot.timelineOutMs)));
const captions = Array.isArray(request.captions) ? request.captions
  .filter((caption) => caption && caption.text && caption.endMs > caption.startMs)
  .map((caption, index) => ({
    id: `caption-${String(index + 1).padStart(3, "0")}`,
    timelineInMs: Math.max(0, Math.round(caption.startMs)),
    timelineOutMs: Math.min(durationMs, Math.round(caption.endMs)),
    text: String(caption.text),
  })) : [];

const audioInputs = [];
for (const [kind, key] of [["voice", "voiceFile"], ["music", "musicFile"]]) {
  if (!request[key]) continue;
  const path = resolveInProject(request[key], key);
  if (!existsSync(path)) throw new Error(`${key} not found: ${path}`);
  audioInputs.push({ kind, path, uri: relative(project, path) });
}
if (request.generateSoundDesign !== false) {
  const soundDesignPath = join(project, "timeline/generated-sound-design.wav");
  const generated = spawnSync(process.execPath, [soundDesignCli, "--plan", planPath, "--output", soundDesignPath], { encoding: "utf8" });
  if (generated.status !== 0) throw new Error(generated.stderr || "Unable to generate original sound design");
  audioInputs.push({ kind: "sfx", path: soundDesignPath, uri: relative(project, soundDesignPath) });
}
const audioAssets = await Promise.all(audioInputs.map(async (item, index) => ({
  id: `${item.kind}-${index + 1}`,
  kind: "audio",
  uri: item.uri,
  sha256: await hashFile(item.path),
    rightsId: item.kind === "sfx" ? "storycut-original-generated-sound-design" : "user-confirmation-required",
  aiGenerated: item.kind === "voice" ? Boolean(styleChoices.voice?.aiGenerated) : false,
})));

const manifest = {
  schemaVersion: "0.1.0",
  project: {
    id: basename(project).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "storycut-project",
    title: `${basename(project)} Professional Edit`,
    version: 1,
    createdAt: new Date().toISOString(),
    conceptId: "semantic-professional-edit",
    platform: request.platform ?? "douyin",
    objective: plan.objective,
  },
  rightsStatus: request.rightsStatus ?? "CONDITIONAL",
  canvas: {
    width: 1080,
    height: 1920,
    fps: 30,
    durationMs,
    safeArea: { top: 160, right: 110, bottom: 320, left: 110 },
  },
  assets: [...videoAssets, ...audioAssets],
  tracks: [
    {
      id: "main-video",
      kind: "video",
      clips: plan.shots.map((shot) => ({
        id: shot.id,
        assetId: assetIds.get(shot.file),
        timelineInMs: shot.timelineInMs,
        timelineOutMs: shot.timelineOutMs,
        sourceInMs: shot.sourceInMs,
        sourceOutMs: shot.sourceOutMs,
        transition: shot.transition ?? "cut",
        style: { role: shot.role, phase: shot.phase, effect: shot.effect ?? "none" },
      })),
    },
    ...(captions.length ? [{ id: "captions", kind: "caption", clips: captions }] : []),
    ...audioInputs.map((item, index) => ({
      id: item.kind,
      kind: "audio",
      clips: [{
        id: `${item.kind}-clip-1`,
        assetId: audioAssets[index].id,
        timelineInMs: 0,
        timelineOutMs: durationMs,
        sourceInMs: 0,
        sourceOutMs: durationMs,
        volume: item.kind === "music" ? 0.25 : item.kind === "sfx" ? 0.85 : 1,
      }],
    })),
  ],
  styleChoices,
  disclosure: {
    visibleAiLabel: false,
    metadataAiLabel: false,
    platformDisclosureRequired: Boolean(styleChoices.voice?.aiGenerated),
    contentId: `${basename(project)}-professional-v1`,
  },
  reproducibility: {
    tools: [{ name: "StoryCut", version: "0.5.0" }, { name: "FFmpeg", version: "bundled-static" }],
    promptSummary: "Rendered from semantic shot roles, an approved style configuration, and user-authorized local assets.",
    renderCommand: `storycut professional render --project ${project}`,
  },
};

const assTime = (ms) => {
  const centiseconds = Math.max(0, Math.floor(ms / 10));
  const hours = Math.floor(centiseconds / 360000);
  const minutes = Math.floor((centiseconds % 360000) / 6000);
  const seconds = Math.floor((centiseconds % 6000) / 100);
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(centiseconds % 100).padStart(2, "0")}`;
};
const assEscape = (text) => text.replaceAll("\\", "\\\\").replaceAll("{", "\\{").replaceAll("}", "\\}").replaceAll("\n", "\\N");
const assColor = (hex, alpha = "00") => {
  const value = String(hex ?? "#FFFFFF").replace("#", "").slice(0, 6).padEnd(6, "F");
  return `&H${alpha}${value.slice(4, 6)}${value.slice(2, 4)}${value.slice(0, 2)}`;
};
const captionStyle = styleChoices.caption;
const alignment = captionStyle.position === "top" ? 8 : captionStyle.position === "middle" ? 5 : 2;
const assPath = join(project, "timeline/professional-captions.ass");
const outerStyle = `Style: Outer,${captionStyle.fontFamily},${captionStyle.fontSizePx},${assColor(captionStyle.primaryColor)},${assColor(captionStyle.highlightColor)},${assColor(captionStyle.outlineColor)},&H00000000,-1,0,0,0,100,100,0,0,1,${captionStyle.outlineWidthPx ?? 13},0,${alignment},80,80,${captionStyle.marginBottomPx ?? 320},1`;
const innerStyle = `Style: Inner,${captionStyle.fontFamily},${captionStyle.fontSizePx},${assColor(captionStyle.primaryColor)},${assColor(captionStyle.highlightColor)},${assColor(captionStyle.innerOutlineColor ?? "#FF3B30")},&H00000000,-1,0,0,0,100,100,0,0,1,${captionStyle.innerOutlineWidthPx ?? 7},0,${alignment},80,80,${captionStyle.marginBottomPx ?? 320},1`;
const captionEvents = captions.map((caption) => {
  const text = assEscape(caption.text);
  return `Dialogue: 0,${assTime(caption.timelineInMs)},${assTime(caption.timelineOutMs)},Outer,,0,0,0,,{\\fad(60,60)\\fscx72\\fscy78\\t(0,160,\\fscx100\\fscy104)\\t(160,280,\\fscx94\\fscy100)}${text}\nDialogue: 1,${assTime(caption.timelineInMs)},${assTime(caption.timelineOutMs)},Inner,,0,0,0,,{\\fad(60,60)\\fscx72\\fscy78\\t(0,160,\\fscx100\\fscy104)\\t(160,280,\\fscx94\\fscy100)}${text}`;
}).join("\n");
const ass = `[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n${outerStyle}\n${innerStyle}\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${captionEvents}\n`;
writeFileSync(assPath, ass);

const inputArgs = ["-hide_banner", "-y"];
const filters = [];
for (const [index, shot] of plan.shots.entries()) {
  const clipSeconds = Math.max(0.05, (shot.timelineOutMs - shot.timelineInMs) / 1000);
  inputArgs.push("-ss", String(shot.sourceInMs / 1000), "-t", String(clipSeconds), "-i", resolveInProject(join("input", shot.file), "shot file"));
  const transitionFilter = shot.transition === "flash"
    ? ",fade=t=in:st=0:d=0.10:color=white"
    : shot.transition === "whip" ? ",gblur=sigma=6:steps=1:enable='lt(t,0.12)'" : "";
  filters.push(`[${index}:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=30,trim=duration=${clipSeconds},setpts=PTS-STARTPTS,eq=contrast=1.035:saturation=1.045,unsharp=5:5:0.35:3:3:0${transitionFilter}[v${index}]`);
}
filters.push(`${plan.shots.map((_, index) => `[v${index}]`).join("")}concat=n=${plan.shots.length}:v=1:a=0[basev]`);
const escapedAss = assPath.replaceAll("\\", "/").replaceAll(":", "\\:").replaceAll("'", "\\'");
filters.push(captions.length ? `[basev]subtitles='${escapedAss}'[outv]` : "[basev]null[outv]");

const audioStartIndex = plan.shots.length;
for (const item of audioInputs) {
  if (item.kind === "music") inputArgs.push("-stream_loop", "-1");
  inputArgs.push("-i", item.path);
}
if (audioInputs.length) {
  const labels = [];
  const labelsByKind = new Map();
  for (const [index, item] of audioInputs.entries()) {
    const label = `a${index}`;
    const volume = item.kind === "music" ? 0.25 : item.kind === "sfx" ? 0.85 : 1;
    filters.push(`[${audioStartIndex + index}:a]aresample=48000,volume=${volume},apad,atrim=duration=${durationMs / 1000},asetpts=PTS-STARTPTS[${label}]`);
    labels.push(`[${label}]`);
    labelsByKind.set(item.kind, label);
  }
  if (labelsByKind.has("voice") && labelsByKind.has("music")) {
    const voice = labelsByKind.get("voice");
    const music = labelsByKind.get("music");
    filters.push(`[${voice}]asplit=2[voiceMix][voiceSide]`);
    filters.push(`[${music}][voiceSide]sidechaincompress=threshold=0.025:ratio=8:attack=20:release=250[duckedMusic]`);
    const mixLabels = ["[voiceMix]", "[duckedMusic]", ...(labelsByKind.has("sfx") ? [`[${labelsByKind.get("sfx")}]`] : [])];
    filters.push(`${mixLabels.join("")}amix=inputs=${mixLabels.length}:duration=longest:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11[outa]`);
  } else {
    filters.push(labels.length === 1 ? `${labels[0]}loudnorm=I=-14:TP=-1.5:LRA=11[outa]` : `${labels.join("")}amix=inputs=${labels.length}:duration=longest:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11[outa]`);
  }
}

const manifestPath = join(project, "timeline/professional-manifest.json");
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
let assetServer = null;
let assetBaseUrl = null;
const remotionSources = new Map();
if (useRemotion) {
  const remotionAssetDir = join(project, "timeline/remotion-assets");
  mkdirSync(remotionAssetDir, { recursive: true });
  for (const asset of manifest.assets) {
    const source = resolve(project, asset.uri);
    if (asset.kind !== "video") {
      remotionSources.set(asset.id, source);
      continue;
    }
    const normalized = join(remotionAssetDir, `${asset.id}.mp4`);
    if (!existsSync(normalized)) {
      execFileSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-i", source, "-c:v", "libx264", "-preset", "ultrafast", "-crf", "23", "-pix_fmt", "yuv420p", "-an", "-movflags", "+faststart", normalized]);
    }
    remotionSources.set(asset.id, normalized);
  }
  const assetsById = new Map(manifest.assets.map((asset) => [asset.id, resolve(project, asset.uri)]));
  for (const [assetId, source] of remotionSources) assetsById.set(assetId, source);
  assetServer = createServer((incoming, response) => {
    const id = decodeURIComponent(new URL(incoming.url ?? "/", "http://localhost").pathname.slice(1));
    const path = assetsById.get(id);
    if (!path || !existsSync(path)) {
      response.writeHead(404).end("Not found");
      return;
    }
    const size = statSync(path).size;
    const range = incoming.headers.range?.match(/bytes=(\d+)-(\d*)/);
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
    const extension = path.split(".").at(-1)?.toLowerCase();
    const mime = extension === "wav" ? "audio/wav" : extension === "mp3" ? "audio/mpeg" : extension === "mov" ? "video/quicktime" : "video/mp4";
    response.writeHead(range ? 206 : 200, {
      "Content-Type": mime,
      "Content-Length": end - start + 1,
      "Accept-Ranges": "bytes",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Range",
      ...(range ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}),
    });
    createReadStream(path, { start, end }).pipe(response);
  });
  await new Promise((resolvePromise, rejectPromise) => {
    assetServer.once("error", rejectPromise);
    assetServer.listen(0, "127.0.0.1", () => resolvePromise());
  });
  const address = assetServer.address();
  assetBaseUrl = `http://127.0.0.1:${address.port}`;
}
const remotionPropsPath = join(project, "timeline/remotion-props.json");
const remotionSequenceDir = join(project, "timeline/remotion-frames");
const remotionManifest = useRemotion
  ? { ...manifest, tracks: manifest.tracks.filter((track) => track.kind !== "audio") }
  : manifest;
writeFileSync(remotionPropsPath, JSON.stringify({
  manifest: remotionManifest,
  assetSources: Object.fromEntries(manifest.assets.map((asset) => [asset.id, useRemotion ? `${assetBaseUrl}/${encodeURIComponent(asset.id)}` : pathToFileURL(resolve(project, asset.uri)).href])),
}, null, 2));
console.log("STORYCUT_PROGRESS 20");

let activeChild = null;
const stop = () => {
  if (activeChild && !activeChild.killed) activeChild.kill("SIGTERM");
  if (existsSync(partial)) unlinkSync(partial);
  process.exit(143);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);

const ffmpegArgs = [
  ...inputArgs,
  "-filter_complex", filters.join(";"),
  "-map", "[outv]",
  ...(audioInputs.length ? ["-map", "[outa]"] : ["-an"]),
  "-t", String(durationMs / 1000),
  "-frames:v", String(Math.round(durationMs / 1000 * 30)),
  "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p",
  ...(audioInputs.length ? ["-c:a", "aac", "-ar", "48000", "-b:a", "192k"] : []),
  partial,
];

if (useRemotion && !existsSync(remotion)) throw new Error(`Remotion CLI not found: ${remotion}`);
if (useRemotion && existsSync(remotionSequenceDir)) rmSync(remotionSequenceDir, { recursive: true, force: true });
try {
  await new Promise((resolvePromise, rejectPromise) => {
    activeChild = useRemotion
      ? spawn(remotion, ["render", resolve(workspaceRoot, "src/index.ts"), "StoryCutProfessional", remotionSequenceDir, "--props", remotionPropsPath, "--sequence", "--image-format", "png", "--muted"], { cwd: workspaceRoot, stdio: ["ignore", "pipe", "pipe"] })
      : spawn(ffmpeg, ffmpegArgs, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    activeChild.stderr.on("data", (chunk) => { stderr = (stderr + chunk.toString()).slice(-24_000); });
    activeChild.on("error", rejectPromise);
    activeChild.on("close", (code, signal) => {
      activeChild = null;
      if (code === 0) resolvePromise();
      else rejectPromise(new Error(`${useRemotion ? "Remotion" : "FFmpeg"} failed (${signal ?? code})\n${stderr}`));
    });
  });
} finally {
  assetServer?.close();
}

if (useRemotion) {
  const frameCount = Math.round(durationMs / 1000 * 30);
  const framePattern = join(remotionSequenceDir, `element-%0${String(Math.max(0, frameCount - 1)).length}d.png`);
  execFileSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-framerate", "30", "-i", framePattern, "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p", "-frames:v", String(Math.round(durationMs / 1000 * 30)), partial]);
}

if (useRemotion && audioInputs.length) {
  const muxed = `${partial}.audio.mp4`;
  const muxArgs = ["-hide_banner", "-loglevel", "error", "-y", "-i", partial];
  const audioFilters = [];
  const labels = [];
  const kinds = [];
  for (const [index, item] of audioInputs.entries()) {
    if (item.kind === "music") muxArgs.push("-stream_loop", "-1");
    muxArgs.push("-i", item.path);
    const inputIndex = index + 1;
    const label = `mux${index}`;
    const volume = item.kind === "music" ? 0.25 : item.kind === "sfx" ? 0.85 : 1;
    audioFilters.push(`[${inputIndex}:a]aresample=48000,volume=${volume},apad,atrim=duration=${durationMs / 1000},asetpts=PTS-STARTPTS[${label}]`);
    labels.push(`[${label}]`);
    kinds.push({ kind: item.kind, label });
  }
  const voice = kinds.find((item) => item.kind === "voice")?.label;
  const music = kinds.find((item) => item.kind === "music")?.label;
  const sfx = kinds.find((item) => item.kind === "sfx")?.label;
  let finalAudio;
  if (voice && music) {
    audioFilters.push(`[${voice}]asplit=2[mixVoice][sideVoice]`);
    audioFilters.push(`[${music}][sideVoice]sidechaincompress=threshold=0.025:ratio=8:attack=20:release=250[mixMusic]`);
    const mix = `[mixVoice][mixMusic]${sfx ? `[${sfx}]` : ""}`;
    audioFilters.push(`${mix}amix=inputs=${sfx ? 3 : 2}:duration=longest:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11[mixOut]`);
    finalAudio = "[mixOut]";
  } else {
    audioFilters.push(`${labels.join("")}amix=inputs=${labels.length}:duration=longest:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11[mixOut]`);
    finalAudio = "[mixOut]";
  }
  execFileSync(ffmpeg, [...muxArgs, "-filter_complex", audioFilters.join(";"), "-map", "0:v:0", "-map", finalAudio, "-c:v", "copy", "-c:a", "aac", "-ar", "48000", "-b:a", "192k", "-t", String(durationMs / 1000), muxed]);
  unlinkSync(partial);
  renameSync(muxed, partial);
}

console.log("STORYCUT_PROGRESS 90");
if (existsSync(output) && request.overwrite === true) unlinkSync(output);
renameSync(partial, output);
const activeManifest = join(project, "timeline/manifest.json");
if (existsSync(activeManifest)) copyFileSync(activeManifest, join(project, "timeline/manifest.previous.json"));
copyFileSync(manifestPath, activeManifest);
console.log("STORYCUT_PROGRESS 100");
console.log(JSON.stringify({ output, manifest: manifestPath, captions: assPath }, null, 2));
