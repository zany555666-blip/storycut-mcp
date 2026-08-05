#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import * as z from "zod/v4";

const here = dirname(fileURLToPath(import.meta.url));
const workspaceRoot = resolve(process.env.STORYCUT_WORKSPACE_ROOT ?? resolve(here, "../.."));
const skillScripts = resolve(here, "../skills/storycut/scripts");
const storycutCli = resolve(skillScripts, "storycut.mjs");
const autocutCli = resolve(skillScripts, "autocut.mjs");
const transcribeCli = resolve(skillScripts, "transcribe.py");
const visualScoreCli = resolve(skillScripts, "visual_score.py");
const professionalPlanCli = resolve(skillScripts, "professional_plan.mjs");
const qualityGateCli = resolve(skillScripts, "quality_gate.mjs");
const semanticReviewCli = resolve(skillScripts, "semantic_review.mjs");
const professionalRenderCli = resolve(skillScripts, "professional_render.mjs");
const beatDetectCli = resolve(skillScripts, "beat_detect.py");
const mediaQaCli = resolve(skillScripts, "media_qa.mjs");
const bundledFfmpeg = resolve(skillScripts, "../../../../node_modules/ffmpeg-static/ffmpeg");
const configuredPython = process.env.STORYCUT_PYTHON;
const storycutPython = configuredPython ?? (existsSync(resolve(workspaceRoot, ".venv-storycut/bin/python3"))
  ? resolve(workspaceRoot, ".venv-storycut/bin/python3")
  : "python3");
const cvPython = process.env.STORYCUT_CV_PYTHON ?? "/usr/bin/python3";
const maxLogChars = 24_000;

const server = new McpServer(
  { name: "storycut-video-editor", version: "0.6.0" },
  {
    instructions: "Use only user-owned or licensed local media inside STORYCUT_WORKSPACE_ROOT. Run status and probe before editing. Use semantic review before professional planning, require approved style choices and rights confirmation before rendering, then run the professional quality gate. AutoCut is review-only, never publication-ready. Do not download platform media, remove watermarks, clone identities, or promise performance.",
  },
);

const textResult = (value, isError = false) => ({
  content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
  ...(isError ? { isError: true } : {}),
});

const resolveInWorkspace = (input, label) => {
  const path = resolve(workspaceRoot, input);
  const rel = relative(workspaceRoot, path);
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Error(`${label} must stay inside ${workspaceRoot}`);
  return path;
};

const tail = (value) => value.length <= maxLogChars ? value : value.slice(-maxLogChars);

const run = (command, args, options = {}) => new Promise((resolvePromise, rejectPromise) => {
  const child = spawn(command, args, {
    cwd: workspaceRoot,
    env: {
      ...process.env,
      HF_ENDPOINT: process.env.HF_ENDPOINT ?? "https://hf-mirror.com",
      HF_HUB_DISABLE_XET: process.env.HF_HUB_DISABLE_XET ?? "1",
      STORYCUT_PYTHON: storycutPython,
      STORYCUT_CV_PYTHON: cvPython,
      ...options.env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => { stdout = tail(stdout + chunk.toString()); });
  child.stderr.on("data", (chunk) => { stderr = tail(stderr + chunk.toString()); });
  const timer = setTimeout(() => child.kill("SIGTERM"), options.timeoutMs ?? 1_800_000);
  child.on("error", (error) => { clearTimeout(timer); rejectPromise(error); });
  child.on("close", (code, signal) => {
    clearTimeout(timer);
    if (code === 0) resolvePromise({ stdout, stderr });
    else rejectPromise(new Error(`${command} failed (${signal ?? code})\n${stderr || stdout}`));
  });
});

const readJsonIfPresent = (path) => existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
const fileInfo = (path) => existsSync(path) ? { path, bytes: statSync(path).size } : null;
const activeJobs = new Map();
const mediaExtensions = new Set([".mp4", ".mov", ".m4v", ".mkv", ".webm", ".avi", ".mp3", ".m4a", ".wav", ".aac"]);

const jobDirectory = (project) => resolve(project, "analysis/jobs");
const jobPath = (project, jobId) => resolve(jobDirectory(project), `${jobId}.job.json`);
const writeJsonAtomic = (path, value) => {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(value, null, 2));
  renameSync(temp, path);
};
const saveJob = (project, job) => {
  job.updatedAt = new Date().toISOString();
  writeJsonAtomic(jobPath(project, job.id), job);
};
const loadJob = (project, jobId) => readJsonIfPresent(jobPath(project, jobId));

const runManaged = (control, command, args, options = {}) => new Promise((resolvePromise, rejectPromise) => {
  const child = spawn(command, args, {
    cwd: workspaceRoot,
    env: {
      ...process.env,
      HF_ENDPOINT: process.env.HF_ENDPOINT ?? "https://hf-mirror.com",
      HF_HUB_DISABLE_XET: process.env.HF_HUB_DISABLE_XET ?? "1",
      STORYCUT_PYTHON: storycutPython,
      STORYCUT_CV_PYTHON: cvPython,
      ...options.env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  control.child = child;
  let stdout = "";
  let stderr = "";
  let lineBuffer = "";
  child.stdout.on("data", (chunk) => {
    const text = chunk.toString();
    stdout = tail(stdout + text);
    lineBuffer += text;
    const lines = lineBuffer.split(/\r?\n/);
    lineBuffer = lines.pop() ?? "";
    for (const line of lines) {
      const match = line.match(/^STORYCUT_PROGRESS\s+(\d{1,3})$/);
      if (match) options.onProgress?.(Math.max(0, Math.min(100, Number(match[1]))));
    }
  });
  child.stderr.on("data", (chunk) => { stderr = tail(stderr + chunk.toString()); });
  const timer = setTimeout(() => child.kill("SIGTERM"), options.timeoutMs ?? 1_800_000);
  child.on("error", (error) => {
    clearTimeout(timer);
    control.child = null;
    rejectPromise(error);
  });
  child.on("close", (code, signal) => {
    clearTimeout(timer);
    control.child = null;
    if (control.cancelled) rejectPromise(new Error("Job cancelled"));
    else if (code === 0) resolvePromise({ stdout, stderr });
    else rejectPromise(new Error(`${command} failed (${signal ?? code})\n${stderr || stdout}`));
  });
});

const createJob = (project, kind, request, executor) => {
  const job = {
    id: `${kind}-${Date.now()}-${randomUUID().slice(0, 8)}`,
    kind,
    project: relative(workspaceRoot, project),
    status: "running",
    createdAt: new Date().toISOString(),
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    finishedAt: null,
    progress: { percent: 0, completed: 0, total: 1, current: null },
    request,
    outputs: [],
    warnings: [],
    error: null,
  };
  const control = { cancelled: false, child: null };
  activeJobs.set(job.id, { project, job, control });
  saveJob(project, job);
  Promise.resolve().then(async () => {
    const update = (patch) => {
      Object.assign(job, patch);
      saveJob(project, job);
    };
    try {
      await executor(job, control, update);
      if (control.cancelled) job.status = "cancelled";
      else job.status = job.warnings.length ? "completed_with_warnings" : "completed";
    } catch (error) {
      if (control.cancelled || error.message === "Job cancelled") job.status = "cancelled";
      else {
        job.status = "failed";
        job.error = error.message;
      }
    } finally {
      job.finishedAt = new Date().toISOString();
      if (["completed", "completed_with_warnings"].includes(job.status)) job.progress.percent = 100;
      saveJob(project, job);
      activeJobs.delete(job.id);
    }
  });
  return job;
};

const projectSchema = {
  projectPath: z.string().min(1).describe("Project directory relative to the configured StoryCut workspace root"),
};

const startBatchTranscriptionJob = (project, request) => createJob(project, "batch-transcription", request, async (job, control, update) => {
  const inputDir = resolve(project, "input");
  if (!existsSync(inputDir)) throw new Error(`Missing input directory: ${inputDir}`);
  const requested = request.mediaFiles?.length
    ? request.mediaFiles.map((file) => basename(file))
    : readdirSync(inputDir, { withFileTypes: true })
      .filter((entry) => (entry.isFile() || entry.isSymbolicLink()) && mediaExtensions.has(extname(entry.name).toLowerCase()))
      .map((entry) => entry.name)
      .sort();
  if (!requested.length) throw new Error(`No supported media found in ${inputDir}`);
  const outputDir = resolve(project, "analysis/transcripts");
  mkdirSync(outputDir, { recursive: true });
  job.progress.total = requested.length;
  saveJob(project, job);
  let succeeded = 0;
  for (const [index, file] of requested.entries()) {
    if (control.cancelled) throw new Error("Job cancelled");
    const media = resolve(inputDir, file);
    const mediaRel = relative(inputDir, media);
    if (mediaRel.startsWith("..") || isAbsolute(mediaRel) || !existsSync(media)) {
      job.warnings.push(`${file}: media file not found inside the project input directory`);
      continue;
    }
    const output = resolve(outputDir, `${file}.json`);
    job.progress.current = file;
    job.progress.percent = Math.round((index / requested.length) * 100);
    saveJob(project, job);
    if (existsSync(output) && request.overwrite !== true) {
      job.outputs.push(fileInfo(output));
      job.warnings.push(`${file}: reused existing transcript`);
      succeeded += 1;
    } else {
      try {
        await runManaged(control, storycutPython, [
          transcribeCli,
          media,
          "--output", output,
          "--model", request.model,
          ...(request.language ? ["--language", request.language] : []),
        ]);
        job.outputs.push(fileInfo(output));
        succeeded += 1;
      } catch (error) {
        if (control.cancelled) throw error;
        job.warnings.push(`${file}: ${error.message}`);
      }
    }
    job.progress.completed = index + 1;
    job.progress.percent = Math.round(((index + 1) / requested.length) * 100);
    update({ outputs: job.outputs, warnings: job.warnings, progress: job.progress });
  }
  if (succeeded === 0) throw new Error(`All ${requested.length} transcription tasks failed`);
});

const startProfessionalRenderJob = (project, request) => createJob(project, "professional-render", request, async (job, control, update) => {
  const requestFile = resolve(jobDirectory(project), `${job.id}.render-request.json`);
  writeJsonAtomic(requestFile, request);
  const onProgress = (percent) => {
    job.progress.percent = percent;
    job.progress.current = percent < 90 ? "rendering" : "finalizing";
    update({ progress: job.progress });
  };
  await runManaged(control, process.execPath, [professionalRenderCli, "--project", project, "--request", requestFile], { onProgress });
  const output = resolve(project, request.outputFile);
  const manifest = resolve(project, "timeline/professional-manifest.json");
  job.outputs = [fileInfo(output), fileInfo(manifest)].filter(Boolean);
  job.progress = { percent: 90, completed: 1, total: 3, current: "media-qa" };
  update({ outputs: job.outputs, progress: job.progress });
  try {
    await runManaged(control, process.execPath, [mediaQaCli, "--media", output, "--output", resolve(project, "qa/media-qa.json")]);
  } catch (error) {
    if (control.cancelled) throw error;
    job.warnings.push(`Rendered-media QA did not pass: ${error.message}`);
  }
  const mediaQa = resolve(project, "qa/media-qa.json");
  if (existsSync(mediaQa)) job.outputs.push(fileInfo(mediaQa));
  job.progress = { percent: 95, completed: 2, total: 3, current: "quality-gate" };
  update({ outputs: job.outputs, warnings: job.warnings, progress: job.progress });
  try {
    await runManaged(control, process.execPath, [qualityGateCli, "--project", project, "--threshold", String(request.qualityThreshold)]);
  } catch (error) {
    if (control.cancelled) throw error;
    job.warnings.push(`Professional quality gate did not pass: ${error.message}`);
  }
  const qualityReport = resolve(project, "qa/professional-quality-report.json");
  if (existsSync(qualityReport)) job.outputs.push(fileInfo(qualityReport));
  job.progress = { percent: 100, completed: 3, total: 3, current: null };
  update({ outputs: job.outputs, warnings: job.warnings, progress: job.progress });
});

server.registerTool("storycut_status", {
  title: "StoryCut status",
  description: "Check the local StoryCut MCP runtime, scripts, Whisper installation, and workspace root.",
  inputSchema: {},
  annotations: { readOnlyHint: true },
}, async () => {
  let whisper = false;
  let openCv = false;
  try {
    await run(storycutPython, ["-c", "import faster_whisper; print(faster_whisper.__version__)"], { timeoutMs: 30_000 });
    whisper = true;
  } catch {}
  try {
    await run(cvPython, ["-c", "import cv2; print(cv2.__version__)"], { timeoutMs: 30_000 });
    openCv = true;
  } catch {}
  return textResult({
    workspaceRoot,
    storycutCli: existsSync(storycutCli),
    autocutCli: existsSync(autocutCli),
    transcribeCli: existsSync(transcribeCli),
    professionalPlanCli: existsSync(professionalPlanCli),
    qualityGateCli: existsSync(qualityGateCli),
    semanticReviewCli: existsSync(semanticReviewCli),
    professionalRenderCli: existsSync(professionalRenderCli),
    beatDetectCli: existsSync(beatDetectCli),
    mediaQaCli: existsSync(mediaQaCli),
    remotion: existsSync(resolve(workspaceRoot, "node_modules/remotion/package.json")),
    remotionCaptions: existsSync(resolve(workspaceRoot, "node_modules/@remotion/captions/package.json")),
    fasterWhisper: whisper,
    storycutPython,
    openCv,
    cvPython,
    defaultAsrModel: "small",
    visualScoring: openCv ? "opencv-three-frame-technical-vision" : "not configured",
    semanticReview: existsSync(semanticReviewCli) ? "host-multimodal-contact-sheet-workflow" : "not configured",
    semanticVisionModel: "host model via storycut_prepare_semantic_review",
    backgroundJobs: true,
    beatDetection: existsSync(beatDetectCli) ? "local-numpy-onset-autocorrelation" : "not configured",
    renderedMediaQa: existsSync(mediaQaCli),
  });
});

server.registerTool("storycut_visual_analyze", {
  title: "Analyze StoryCut visuals",
  description: "Sample three frames per local video and score sharpness, exposure, contrast, motion, center composition, frontal faces, and probable duplicates without an API key.",
  inputSchema: projectSchema,
}, async ({ projectPath }) => {
  try {
    const project = resolveInWorkspace(projectPath, "projectPath");
    const inputDir = resolve(project, "input");
    const output = resolve(project, "analysis/visual-scores.json");
    await run(cvPython, [visualScoreCli, "--input-dir", inputDir, "--output", output]);
    const analysis = readJsonIfPresent(output);
    return textResult({
      output: fileInfo(output),
      method: analysis?.method,
      limitations: analysis?.limitations,
      shots: analysis?.shots,
    });
  } catch (error) { return textResult(error.message, true); }
});

server.registerTool("storycut_prepare_semantic_review", {
  title: "Prepare StoryCut semantic review",
  description: "Create three-frame contact sheets from licensed project media and return them as images for the MCP host model to inspect before assigning semantic shot roles. This complements technical OpenCV scoring and does not claim full-motion understanding.",
  inputSchema: {
    ...projectSchema,
    maxFiles: z.number().int().min(1).max(20).default(12),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, async ({ projectPath, maxFiles }) => {
  try {
    const project = resolveInWorkspace(projectPath, "projectPath");
    await run(process.execPath, [semanticReviewCli, "--project", project, "--max-files", String(maxFiles)]);
    const indexPath = resolve(project, "analysis/semantic-review/index.json");
    const review = readJsonIfPresent(indexPath);
    if (!review) throw new Error(`Semantic review index was not created: ${indexPath}`);
    const content = [{
      type: "text",
      text: JSON.stringify({
        index: fileInfo(indexPath),
        method: review.method,
        limitations: review.limitations,
        files: review.files,
        nextStep: "Inspect every returned image, assign semantic roles, then call storycut_plan_professional_edit.",
      }, null, 2),
    }];
    for (const item of review.files ?? []) {
      const imagePath = resolveInWorkspace(relative(workspaceRoot, resolve(project, item.contactSheet)), "contactSheet");
      if (!existsSync(imagePath)) continue;
      content.push({ type: "text", text: `${item.file} at ${item.sampleTimesMs.join(", ")} ms` });
      content.push({ type: "image", data: readFileSync(imagePath).toString("base64"), mimeType: "image/jpeg" });
    }
    return { content, structuredContent: { indexPath, files: review.files, limitations: review.limitations } };
  } catch (error) { return textResult(error.message, true); }
});

server.registerTool("storycut_init_project", {
  title: "Initialize StoryCut project",
  description: "Create StoryCut project folders and a conditional rights gate for local, licensed video editing.",
  inputSchema: {
    ...projectSchema,
    inputPath: z.string().min(1).describe("Licensed input directory relative to the workspace root"),
  },
}, async ({ projectPath, inputPath }) => {
  try {
    const project = resolveInWorkspace(projectPath, "projectPath");
    const input = resolveInWorkspace(inputPath, "inputPath");
    const result = await run(process.execPath, [storycutCli, "init", "--project", project, "--input", input]);
    return textResult({ project, rightsCheck: fileInfo(resolve(project, "qa/rights-check.md")), log: result.stdout.trim() });
  } catch (error) { return textResult(error.message, true); }
});

server.registerTool("storycut_probe_media", {
  title: "Probe StoryCut media",
  description: "Inspect local project media with ffprobe and write analysis/media-index.json with duration, dimensions, and hashes.",
  inputSchema: projectSchema,
}, async ({ projectPath }) => {
  try {
    const project = resolveInWorkspace(projectPath, "projectPath");
    await run(process.execPath, [storycutCli, "probe", "--project", project]);
    const indexPath = resolve(project, "analysis/media-index.json");
    return textResult({ project, mediaIndex: readJsonIfPresent(indexPath) });
  } catch (error) { return textResult(error.message, true); }
});

server.registerTool("storycut_transcribe", {
  title: "Transcribe StoryCut media",
  description: "Transcribe one local video/audio file with faster-whisper and produce segment and word timestamps.",
  inputSchema: {
    ...projectSchema,
    mediaFile: z.string().min(1).describe("Media path relative to the StoryCut project, usually input/name.mov"),
    outputFile: z.string().default("analysis/transcript.json").describe("Output JSON path relative to the project"),
    model: z.enum(["tiny", "base", "small", "medium", "large-v3", "large-v3-turbo"]).default("small"),
    language: z.string().optional().describe("Language code such as zh or en"),
  },
}, async ({ projectPath, mediaFile, outputFile, model, language }) => {
  try {
    const project = resolveInWorkspace(projectPath, "projectPath");
    const media = resolveInWorkspace(relative(workspaceRoot, resolve(project, mediaFile)), "mediaFile");
    const output = resolveInWorkspace(relative(workspaceRoot, resolve(project, outputFile)), "outputFile");
    if (!existsSync(media)) throw new Error(`Media not found: ${media}`);
    mkdirSync(dirname(output), { recursive: true });
    await run(storycutPython, [transcribeCli, media, "--output", output, "--model", model, ...(language ? ["--language", language] : [])]);
    const transcript = readJsonIfPresent(output);
    return textResult({ output: fileInfo(output), model, language: transcript?.language, languageProbability: transcript?.languageProbability, segments: transcript?.segments?.length ?? 0, transcript });
  } catch (error) { return textResult(error.message, true); }
});

server.registerTool("storycut_analyze_beats", {
  title: "Analyze StoryCut music beats",
  description: "Detect BPM, beat timestamps, confidence, and energy sections from local licensed audio or video using bundled FFmpeg and local NumPy.",
  inputSchema: {
    ...projectSchema,
    mediaFile: z.string().min(1).describe("Audio or video path relative to the StoryCut project"),
  },
}, async ({ projectPath, mediaFile }) => {
  try {
    const project = resolveInWorkspace(projectPath, "projectPath");
    const media = resolve(project, mediaFile);
    const rel = relative(project, media);
    if (rel.startsWith("..") || isAbsolute(rel) || !existsSync(media)) throw new Error(`Media not found inside project: ${mediaFile}`);
    const output = resolve(project, "analysis/beat-grid.json");
    await run(storycutPython, [beatDetectCli, media, "--output", output, "--ffmpeg", existsSync(bundledFfmpeg) ? bundledFfmpeg : "ffmpeg"]);
    return textResult({ output: fileInfo(output), analysis: readJsonIfPresent(output) });
  } catch (error) { return textResult(error.message, true); }
});

server.registerTool("storycut_analyze_reference", {
  title: "Analyze reference structure",
  description: "Create an irreversible abstract structure draft from a local reference video without copying footage, audio, wording, or identity.",
  inputSchema: {
    ...projectSchema,
    referenceFile: z.string().min(1).describe("Reference file relative to the workspace root"),
    durationMs: z.number().int().min(5_000).max(600_000).default(26_000),
  },
}, async ({ projectPath, referenceFile, durationMs }) => {
  try {
    const project = resolveInWorkspace(projectPath, "projectPath");
    const referenceFilePath = resolveInWorkspace(referenceFile, "referenceFile");
    await run(process.execPath, [storycutCli, "analyze", "--project", project, "--reference", referenceFilePath, "--duration", String(durationMs)]);
    const output = resolve(project, "analysis/reference-structure.json");
    return textResult({ output: fileInfo(output), structure: readJsonIfPresent(output) });
  } catch (error) { return textResult(error.message, true); }
});

server.registerTool("storycut_autocut", {
  title: "Create automatic StoryCut edit",
  description: "Create a technical rough cut for review. It is not a professional or publication-ready edit; run semantic planning and the professional quality gate before final delivery.",
  inputSchema: {
    ...projectSchema,
    durationMs: z.number().int().min(5_000).max(180_000).default(26_000),
    hook: z.string().min(1).max(80),
    cta: z.string().min(1).max(80),
    language: z.string().default("zh"),
    asrModel: z.enum(["tiny", "base", "small", "medium", "large-v3", "large-v3-turbo"]).default("small"),
    useAsr: z.boolean().default(true),
    useVision: z.boolean().default(true),
    maxClipMs: z.number().int().min(500).max(5000).default(2300),
    heroFile: z.string().optional().describe("Optional input filename to force as the first Hook shot"),
  },
}, async ({ projectPath, durationMs, hook, cta, language, asrModel, useAsr, useVision, maxClipMs, heroFile }) => {
  try {
    const project = resolveInWorkspace(projectPath, "projectPath");
    const args = [autocutCli, "--project", project, "--duration", String(durationMs), "--hook", hook, "--cta", cta, "--language", language, "--max-clip-ms", String(maxClipMs), ...(heroFile ? ["--hero-file", heroFile] : []), ...(useAsr ? ["--asr-model", asrModel] : ["--no-asr"]), ...(useVision ? [] : ["--no-vision"])];
    const result = await run(process.execPath, args);
    const output = resolve(project, "output/autocut.mp4");
    const candidates = resolve(project, "analysis/candidates.json");
    const storyboard = resolve(project, "creative/autocut-storyboard.json");
    const report = resolve(project, "qa/autocut-report.md");
    return textResult({
      output: fileInfo(output),
      candidates: fileInfo(candidates),
      storyboard: fileInfo(storyboard),
      transcript: fileInfo(resolve(project, "analysis/transcript.json")),
      visualScores: fileInfo(resolve(project, "analysis/visual-scores.json")),
      manifest: fileInfo(resolve(project, "timeline/manifest.json")),
      qaReport: fileInfo(report),
      qa: existsSync(report) ? readFileSync(report, "utf8") : null,
      log: result.stdout.trim(),
    });
  } catch (error) { return textResult(error.message, true); }
});

server.registerTool("storycut_plan_professional_edit", {
  title: "Plan a professional StoryCut edit",
  description: "Turn agent-reviewed semantic shot annotations into a beat-quantized story plan with motivated transitions, effects, audio layers, and renderer preferences.",
  inputSchema: {
    ...projectSchema,
    durationMs: z.number().int().min(5_000).max(180_000).default(26_000),
    bpm: z.number().min(60).max(200).default(120),
    objective: z.string().min(1).max(160),
    shots: z.array(z.object({
      file: z.string().min(1),
      role: z.enum(["result", "payoff", "proof", "before", "problem", "context", "process", "detail", "cta"]),
      energy: z.number().int().min(1).max(5).default(3),
      quality: z.number().min(0).max(100).default(70),
      preferredInMs: z.number().int().min(0).default(0),
      preferredOutMs: z.number().int().min(500),
    })).min(5),
  },
}, async ({ projectPath, durationMs, bpm, objective, shots }) => {
  try {
    const project = resolveInWorkspace(projectPath, "projectPath");
    for (const shot of shots) {
      if (!existsSync(resolve(project, "input", shot.file))) throw new Error(`Annotated media not found: ${shot.file}`);
    }
    mkdirSync(resolve(project, "analysis"), { recursive: true });
    const annotations = resolve(project, "analysis/shot-annotations.json");
    writeFileSync(annotations, JSON.stringify({ createdAt: new Date().toISOString(), shots }, null, 2));
    await run(process.execPath, [professionalPlanCli, "--project", project, "--duration", String(durationMs), "--bpm", String(bpm), "--objective", objective]);
    const output = resolve(project, "creative/professional-edit-plan.json");
    return textResult({ output: fileInfo(output), plan: readJsonIfPresent(output) });
  } catch (error) { return textResult(error.message, true); }
});

server.registerTool("storycut_start_professional_render", {
  title: "Start professional StoryCut render",
  description: "Start a cancellable background render from the professional semantic plan. Requires approved style choices, explicit approval, licensed local assets, and optional caption, voice, and music inputs. The job automatically runs the professional quality gate after rendering.",
  inputSchema: {
    ...projectSchema,
    outputFile: z.string().default("output/professional.mp4").describe("Output path relative to the StoryCut project"),
    styleChoicesFile: z.string().default("creative/style-choices.json"),
    captions: z.array(z.object({
      startMs: z.number().int().min(0),
      endMs: z.number().int().min(1),
      text: z.string().min(1).max(160),
    })).max(300).default([]),
    voiceFile: z.string().optional().describe("Optional approved voice or narration file relative to the project"),
    musicFile: z.string().optional().describe("Optional licensed music file relative to the project"),
    generateSoundDesign: z.boolean().default(true).describe("Generate an original beat pulse, impacts, and transition whooshes from the professional plan"),
    renderer: z.enum(["auto", "remotion", "ffmpeg"]).default("auto").describe("Use Remotion for dynamic markup or the stable FFmpeg renderer; auto currently selects FFmpeg"),
    platform: z.string().default("douyin"),
    rightsStatus: z.enum(["PASS", "CONDITIONAL"]).default("CONDITIONAL"),
    qualityThreshold: z.number().int().min(50).max(95).default(75),
    overwrite: z.boolean().default(false),
    approvalConfirmed: z.literal(true).describe("Must be true after the user approves style and rendering"),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, async ({ projectPath, ...request }) => {
  try {
    const project = resolveInWorkspace(projectPath, "projectPath");
    if (!existsSync(resolve(project, "creative/professional-edit-plan.json"))) {
      throw new Error("Create a professional edit plan before rendering");
    }
    const job = startProfessionalRenderJob(project, request);
    return textResult({
      job,
      nextStep: "Poll storycut_job_status with this projectPath and job ID. Do not publish unless the quality report status is PASS and rights conditions are resolved.",
    });
  } catch (error) { return textResult(error.message, true); }
});

server.registerTool("storycut_start_batch_transcription", {
  title: "Start StoryCut batch transcription",
  description: "Start cancellable faster-whisper transcription for multiple licensed media files in a StoryCut project. Results are persisted per file under analysis/transcripts.",
  inputSchema: {
    ...projectSchema,
    mediaFiles: z.array(z.string().min(1)).max(200).optional().describe("Optional filenames from the project input directory; omit to process all supported media"),
    model: z.enum(["tiny", "base", "small", "medium", "large-v3", "large-v3-turbo"]).default("small"),
    language: z.string().optional(),
    overwrite: z.boolean().default(false),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, async ({ projectPath, ...request }) => {
  try {
    const project = resolveInWorkspace(projectPath, "projectPath");
    const job = startBatchTranscriptionJob(project, request);
    return textResult({ job, nextStep: "Poll storycut_job_status with this projectPath and job ID." });
  } catch (error) { return textResult(error.message, true); }
});

server.registerTool("storycut_professional_quality_gate", {
  title: "Run StoryCut professional quality gate",
  description: "Reject structurally weak edits using story-role coverage, pacing, shot diversity, transition motivation, audio layering, and caption coverage checks.",
  inputSchema: {
    ...projectSchema,
    threshold: z.number().int().min(50).max(95).default(75),
  },
}, async ({ projectPath, threshold }) => {
  const project = resolveInWorkspace(projectPath, "projectPath");
  try {
    await run(process.execPath, [qualityGateCli, "--project", project, "--threshold", String(threshold)]);
    const output = resolve(project, "qa/professional-quality-report.json");
    return textResult({ output: fileInfo(output), report: readJsonIfPresent(output) });
  } catch (error) {
    const output = resolve(project, "qa/professional-quality-report.json");
    return textResult({ output: fileInfo(output), report: readJsonIfPresent(output), error: error.message }, true);
  }
});

server.registerTool("storycut_media_qa", {
  title: "Inspect rendered StoryCut media",
  description: "Analyze a rendered file for streams, dimensions, black frames, freezes, and long silence before the structural professional quality gate.",
  inputSchema: {
    ...projectSchema,
    mediaFile: z.string().default("output/professional.mp4"),
  },
}, async ({ projectPath, mediaFile }) => {
  const project = resolveInWorkspace(projectPath, "projectPath");
  try {
    const media = resolve(project, mediaFile);
    const rel = relative(project, media);
    if (rel.startsWith("..") || isAbsolute(rel) || !existsSync(media)) throw new Error(`Rendered media not found inside project: ${mediaFile}`);
    const output = resolve(project, "qa/media-qa.json");
    await run(process.execPath, [mediaQaCli, "--media", media, "--output", output]);
    return textResult({ output: fileInfo(output), report: readJsonIfPresent(output) });
  } catch (error) {
    const output = resolve(project, "qa/media-qa.json");
    return textResult({ output: fileInfo(output), report: readJsonIfPresent(output), error: error.message }, true);
  }
});

server.registerTool("storycut_list_jobs", {
  title: "List StoryCut jobs",
  description: "List persisted background jobs for a StoryCut project, including running, completed, failed, cancelled, and interrupted work.",
  inputSchema: projectSchema,
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
}, async ({ projectPath }) => {
  try {
    const project = resolveInWorkspace(projectPath, "projectPath");
    const directory = jobDirectory(project);
    const jobs = existsSync(directory)
      ? readdirSync(directory).filter((name) => name.endsWith(".job.json")).map((name) => readJsonIfPresent(resolve(directory, name))).filter(Boolean)
      : [];
    jobs.sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)));
    return textResult({ jobs });
  } catch (error) { return textResult(error.message, true); }
});

server.registerTool("storycut_job_status", {
  title: "Get StoryCut job status",
  description: "Read the persisted status, progress, outputs, warnings, and failure details for a StoryCut background job.",
  inputSchema: { ...projectSchema, jobId: z.string().min(1) },
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
}, async ({ projectPath, jobId }) => {
  try {
    const project = resolveInWorkspace(projectPath, "projectPath");
    const job = loadJob(project, jobId);
    if (!job) throw new Error(`StoryCut job not found: ${jobId}`);
    if (job.status === "running" && !activeJobs.has(jobId)) {
      job.status = "interrupted";
      job.error = "The MCP process ended while this job was running; retry the job to resume from persisted inputs.";
      job.finishedAt = new Date().toISOString();
      saveJob(project, job);
    }
    return textResult({ job });
  } catch (error) { return textResult(error.message, true); }
});

server.registerTool("storycut_cancel_job", {
  title: "Cancel StoryCut job",
  description: "Cancel a currently running StoryCut background job. Completed outputs remain untouched; partial professional render files are removed by the renderer.",
  inputSchema: { ...projectSchema, jobId: z.string().min(1) },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, async ({ projectPath, jobId }) => {
  try {
    const project = resolveInWorkspace(projectPath, "projectPath");
    const running = activeJobs.get(jobId);
    const job = running?.job ?? loadJob(project, jobId);
    if (!job) throw new Error(`StoryCut job not found: ${jobId}`);
    if (!running) {
      if (job.status === "running") {
        job.status = "interrupted";
        job.error = "The original MCP process is no longer managing this job.";
        saveJob(project, job);
      }
      return textResult({ job, cancelled: false, reason: `Job is not active (${job.status})` });
    }
    running.control.cancelled = true;
    job.status = "cancelling";
    saveJob(project, job);
    if (running.control.child && !running.control.child.killed) running.control.child.kill("SIGTERM");
    return textResult({ job, cancelled: true });
  } catch (error) { return textResult(error.message, true); }
});

server.registerTool("storycut_retry_job", {
  title: "Retry StoryCut job",
  description: "Create a new background job from the persisted request of a failed, cancelled, or interrupted StoryCut job.",
  inputSchema: { ...projectSchema, jobId: z.string().min(1) },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}, async ({ projectPath, jobId }) => {
  try {
    const project = resolveInWorkspace(projectPath, "projectPath");
    const prior = loadJob(project, jobId);
    if (!prior) throw new Error(`StoryCut job not found: ${jobId}`);
    if (!["failed", "cancelled", "interrupted"].includes(prior.status)) {
      throw new Error(`Only failed, cancelled, or interrupted jobs can be retried; current status is ${prior.status}`);
    }
    let job;
    if (prior.kind === "batch-transcription") job = startBatchTranscriptionJob(project, prior.request);
    else if (prior.kind === "professional-render") job = startProfessionalRenderJob(project, prior.request);
    else throw new Error(`Unsupported retry job kind: ${prior.kind}`);
    return textResult({ job, retriedFrom: prior.id });
  } catch (error) { return textResult(error.message, true); }
});

server.registerTool("storycut_validate", {
  title: "Validate StoryCut timeline",
  description: "Validate StoryCut Manifest video-track continuity, duration, and asset references.",
  inputSchema: projectSchema,
  annotations: { readOnlyHint: true },
}, async ({ projectPath }) => {
  try {
    const project = resolveInWorkspace(projectPath, "projectPath");
    const result = await run(process.execPath, [storycutCli, "validate", "--project", project]);
    return textResult({ project, valid: true, result: result.stdout.trim() });
  } catch (error) { return textResult(error.message, true); }
});

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(`StoryCut MCP running for ${workspaceRoot}`);
