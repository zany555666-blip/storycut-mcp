# StoryCut Runtime

The Skill has an executable local runtime at `scripts/storycut.mjs`. It does not download reference media and does not call platform APIs.

## End-to-end commands

For one-click local production after licensed clips are in `input/`:

```bash
node "自动化剪辑MCP/skills/storycut/scripts/autocut.mjs" \
  --project storycut/my-project \
  --duration 26000 \
  --hook "原创 Hook" \
  --cta "原创 CTA" \
  --language zh
```

This produces `analysis/candidates.json`, `analysis/transcript.json`, `creative/autocut-storyboard.json`, `timeline/manifest.json`, `output/autocut.mp4`, and `qa/autocut-report.md`. `faster-whisper small` is the default ASR; use `--asr-model large-v3-turbo` on a stronger machine or `--no-asr` to disable it. Its built-in visual scorer is technical. Use the MCP semantic-review contact sheets for host-model visual inspection; the agent must provide semantic labels and original copy rather than treating filename order as content understanding.

```bash
node "自动化剪辑MCP/skills/storycut/scripts/storycut.mjs" init \
  --project storycut/my-project \
  --input ./licensed-clips

node "自动化剪辑MCP/skills/storycut/scripts/storycut.mjs" probe \
  --project storycut/my-project

node "自动化剪辑MCP/skills/storycut/scripts/storycut.mjs" analyze \
  --project storycut/my-project \
  --reference ./licensed-reference.mp4 \
  --duration 26000

node "自动化剪辑MCP/skills/storycut/scripts/storycut.mjs" manifest \
  --project storycut/my-project \
  --duration 26000 \
  --platform douyin

node "自动化剪辑MCP/skills/storycut/scripts/storycut.mjs" validate \
  --project storycut/my-project

node "自动化剪辑MCP/skills/storycut/scripts/storycut.mjs" assemble \
  --project storycut/my-project
```

`manifest` creates a mechanical first assembly only. The agent must then replace its generic clips with an original storyboard, copy, caption timing, rights metadata, and approved style choices before calling it a finished edit.

## MCP professional path

The `storycut-video-editor` MCP server is the supported desktop path for a
professional edit:

```text
status -> init/rights -> probe -> visual analyze -> semantic review
       -> semantic annotations -> professional plan -> approved style
       -> background professional render -> job status -> quality gate
```

`storycut_prepare_semantic_review` samples 20%, 50%, and 80% of each selected
clip, writes contact sheets to `analysis/semantic-review/`, and returns the JPEG
images to the host. `storycut_start_batch_transcription` and
`storycut_start_professional_render` return immediately with a job ID. Poll
`storycut_job_status`; use `storycut_cancel_job` and `storycut_retry_job` rather
than starting untracked duplicate work. Job records survive server restarts in
`analysis/jobs/`.

Professional rendering requires an approved `creative/style-choices.json`,
`approvalConfirmed: true`, and a rights state that is not `BLOCKED`. It writes
a reproducible professional Manifest, streams asset hashing so large videos are
not loaded into memory, and automatically runs the professional quality gate.
Only a `PASS` report with resolved rights conditions is eligible for delivery.

## Adapter outputs

When the workspace includes Remotion, use the Manifest as the source for a Composition. When a user asks for NLE handoff, export FCPXML/EDL plus SRT. FFmpeg remains the fallback renderer and QA tool.

## Required agent behavior

1. Run `init` and `probe` for local assets.
2. Record the rights gate before rendering.
3. Use `analyze` only for irreversible structure abstractions.
4. Generate at least three original concepts before choosing one.
5. Ask for caption and voice approval before a complete render.
6. Run `validate`, render, then inspect technical and content QA.
