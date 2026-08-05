# StoryCut MCP

Local stdio MCP server for licensed-media video analysis and editing. Version
`0.6.0` exposes 19 focused tools and persists long-running job state under each
project's `analysis/jobs/` directory.

## Tools

- `storycut_status`: check scripts and local Whisper availability.
- `storycut_visual_analyze`: score technical frame quality and probable duplicates with local OpenCV.
- `storycut_prepare_semantic_review`: generate contact sheets and return them as images for host-model review.
- `storycut_init_project`: create the StoryCut project structure and rights gate.
- `storycut_probe_media`: inspect local media and generate hashes and metadata.
- `storycut_transcribe`: run faster-whisper with segment and word timestamps.
- `storycut_analyze_beats`: detect local BPM, beat timestamps, confidence, and energy sections.
- `storycut_analyze_reference`: write an irreversible reference-structure draft.
- `storycut_autocut`: create a technical rough cut for review, not a publication-ready edit.
- `storycut_plan_professional_edit`: build a beat-quantized plan from agent-reviewed semantic shot roles.
- `storycut_start_professional_render`: start an approved, cancellable Remotion or FFmpeg render with original sound design, Ducking, media QA, and the quality gate.
- `storycut_start_batch_transcription`: transcribe multiple project inputs in a persistent background job.
- `storycut_professional_quality_gate`: reject weak structure, pacing, audio, captions, and shot diversity before delivery.
- `storycut_media_qa`: detect missing streams, black frames, freezes, and long silence in rendered media.
- `storycut_list_jobs`: list persisted background jobs for a project.
- `storycut_job_status`: inspect progress, outputs, warnings, or failures.
- `storycut_cancel_job`: cancel a running transcription or professional render.
- `storycut_retry_job`: create a new job from a failed, cancelled, or interrupted job's persisted request.
- `storycut_validate`: validate Manifest continuity and asset references.

All requested paths must remain inside `STORYCUT_WORKSPACE_ROOT`. The server only
processes user-owned or licensed local media. It does not download platform
videos, remove watermarks, clone identities, or guarantee performance.

## Professional workflow

1. Run `storycut_status`, initialize the project if needed, and confirm the rights gate.
2. Run `storycut_probe_media` and `storycut_visual_analyze`.
3. Run `storycut_prepare_semantic_review`; inspect every returned image and write semantic shot roles.
4. Run `storycut_analyze_beats` when music is available, then run `storycut_plan_professional_edit` from reviewed roles and the detected beat grid.
5. Obtain explicit approval in `creative/style-choices.json`.
6. Call `storycut_start_professional_render` with `approvalConfirmed: true`.
7. Poll `storycut_job_status`; use cancel or retry when needed.
8. Confirm both rendered-media QA and the professional quality report say `PASS` before delivery.

`storycut_autocut` remains a technical rough-cut path. It is not a substitute
for semantic review, explicit style approval, professional render, or final
human review.

Run the protocol smoke test with:

```bash
npm run storycut:mcp:test
npm run storycut:mcp:test:semantic
npm run storycut:mcp:test:jobs
npm run storycut:mcp:regression
npm run storycut:mcp:regression:remotion
```

Run the media integration test with:

```bash
node "自动化剪辑MCP/mcp/storycut-smoke-test.mjs" --integration
```

The semantic and job tests use temporary project directories and remove them
after the assertions finish. The professional regression uses linked local
licensed clips, renders a temporary output, validates it, and then removes the
temporary project unless `--keep` is supplied directly to the regression script.
