#!/usr/bin/env node
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { basename, extname, join, relative, resolve } from "node:path";

const workspace = process.cwd();
const sourceInput = resolve(workspace, "storycut/5-10-douyin/input");
const testBackgroundJobs = process.argv.includes("--jobs");
const testSemanticReview = process.argv.includes("--semantic");
const needsTemporaryProject = testBackgroundJobs || testSemanticReview;
let temporaryProject = null;
let projectPath = null;
let mediaFiles = [];

if (needsTemporaryProject) {
  if (!existsSync(sourceInput)) throw new Error(`Smoke-test source input is missing: ${sourceInput}`);
  temporaryProject = mkdtempSync(join(workspace, ".storycut-mcp-smoke-"));
  mkdirSync(join(temporaryProject, "input"), { recursive: true });
  mediaFiles = readdirSync(sourceInput)
    .filter((name) => [".mov", ".mp4", ".m4v"].includes(extname(name).toLowerCase()))
    .sort()
    .slice(0, 2);
  if (mediaFiles.length < 2) throw new Error(`Smoke test requires two local licensed clips; found ${mediaFiles.length}`);
  for (const file of mediaFiles) symlinkSync(resolve(sourceInput, file), join(temporaryProject, "input", file));
  projectPath = relative(workspace, temporaryProject);
}

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["自动化剪辑MCP/mcp/storycut-server.mjs"],
  cwd: process.cwd(),
});
const client = new Client({ name: "storycut-smoke-test", version: "1.0.0" });
const parseText = (result) => JSON.parse(result.content.find((item) => item.type === "text")?.text ?? "{}");
const pollJob = async (jobId, attempts = 120) => {
  let current = { status: "running" };
  for (let attempt = 0; attempt < attempts && ["running", "cancelling"].includes(current.status); attempt += 1) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 250));
    current = parseText(await client.callTool({
      name: "storycut_job_status",
      arguments: { projectPath, jobId },
    })).job;
  }
  return current;
};

try {
  await client.connect(transport);
  const tools = await client.listTools();
  const status = await client.callTool({ name: "storycut_status", arguments: {} });
  const toolNames = tools.tools.map((tool) => tool.name);
  const requiredTools = [
    "storycut_prepare_semantic_review",
    "storycut_start_professional_render",
    "storycut_start_batch_transcription",
    "storycut_analyze_beats",
    "storycut_media_qa",
    "storycut_list_jobs",
    "storycut_job_status",
    "storycut_cancel_job",
    "storycut_retry_job",
  ];
  for (const name of requiredTools) {
    if (!toolNames.includes(name)) throw new Error(`Missing required StoryCut MCP tool: ${name}`);
  }

  const integration = process.argv.includes("--integration")
    ? {
        probe: await client.callTool({
          name: "storycut_probe_media",
          arguments: { projectPath: "storycut/5-10-douyin" },
        }),
        visual: await client.callTool({
          name: "storycut_visual_analyze",
          arguments: { projectPath: "storycut/5-10-douyin" },
        }),
        validate: await client.callTool({
          name: "storycut_validate",
          arguments: { projectPath: "storycut/5-10-douyin" },
        }),
      }
    : null;

  let semanticReview = null;
  if (testSemanticReview) {
    const result = await client.callTool({
      name: "storycut_prepare_semantic_review",
      arguments: { projectPath, maxFiles: 2 },
    });
    const images = result.content.filter((item) => item.type === "image");
    if (result.isError) throw new Error(result.content.find((item) => item.type === "text")?.text ?? "Semantic review failed");
    if (images.length !== 2 || images.some((item) => item.mimeType !== "image/jpeg" || item.data.length < 100)) {
      throw new Error(`Semantic review should return two JPEG contact sheets; received ${images.length}`);
    }
    semanticReview = {
      images: images.length,
      files: result.structuredContent?.files?.map((item) => basename(item.file ?? item.contactSheet)) ?? [],
      indexPath: result.structuredContent?.indexPath,
    };
  }

  let backgroundJob = null;
  if (testBackgroundJobs) {
    const started = parseText(await client.callTool({
      name: "storycut_start_batch_transcription",
      arguments: { projectPath, mediaFiles, model: "tiny", language: "zh", overwrite: true },
    }));
    const jobId = started.job?.id;
    if (!jobId) throw new Error("Batch transcription did not return a job ID");
    const cancellation = parseText(await client.callTool({
      name: "storycut_cancel_job",
      arguments: { projectPath, jobId },
    }));
    if (cancellation.cancelled !== true) throw new Error(`Running job was not cancelled: ${cancellation.reason ?? "unknown reason"}`);
    const cancelled = await pollJob(jobId);
    if (cancelled.status !== "cancelled") throw new Error(`Cancelled job reached unexpected status: ${cancelled.status}`);

    const retried = parseText(await client.callTool({
      name: "storycut_retry_job",
      arguments: { projectPath, jobId },
    }));
    const retryId = retried.job?.id;
    if (!retryId || retried.retriedFrom !== jobId) throw new Error("Retry did not create a linked replacement job");
    const completed = await pollJob(retryId);
    if (!["completed", "completed_with_warnings"].includes(completed.status)) {
      throw new Error(`Retried batch job did not complete: ${completed.status} ${completed.error ?? ""}`);
    }
    const listed = parseText(await client.callTool({
      name: "storycut_list_jobs",
      arguments: { projectPath },
    })).jobs ?? [];
    if (!listed.some((job) => job.id === jobId && job.status === "cancelled")) throw new Error("Cancelled job was not persisted");
    if (!listed.some((job) => job.id === retryId && ["completed", "completed_with_warnings"].includes(job.status))) {
      throw new Error("Retried job was not persisted after completion");
    }
    backgroundJob = {
      cancelledJobId: jobId,
      retriedJobId: retryId,
      finalStatus: completed.status,
      outputs: completed.outputs?.length ?? 0,
      persistedJobs: listed.length,
    };
  }

  console.log(JSON.stringify({ tools: toolNames, status, integration, semanticReview, backgroundJob }, null, 2));
} finally {
  await client.close().catch(() => {});
  if (temporaryProject) rmSync(temporaryProject, { recursive: true, force: true });
}
