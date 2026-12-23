---
name: create-nod-mascot
description: Create, validate, preview, and add an animated Nod mascot option using Codex tools and the repository's pet workflow.
---

# Create a Nod mascot

Use this skill for a new animated mascot in Nod. Keep generated art, source references, frames, GIFs, and QA reports outside the repository in a disposable run folder. The atlas is source-art QA. Nod ships the selected mascot as a static PNG with CSS motion. Commit only the app asset, avatar token, rendering code, picker option, docs, and this skill.

## Workflow

1. Write a brief with the canonical reference, fixed identity cues, forbidden parts, animation states, and atlas layout.
2. Run the scripts referenced by the installed `work-pets:create-pet` skill with `exec_command`, starting with `prepare_pet_run.py`.
3. Generate the canonical base and every animation row with native `image_gen`, always passing `transparent_background: true`. Preserve each returned original before conversion.
4. Validate native alpha before accepting a job. Reject painted backgrounds, clipping, detached effects, sparse frames, and identity drift.
5. Extract and inspect rows with `extract_strip_frames.py` and `inspect_frames.py`. Mirror a validated directional row only when the mascot has no asymmetric prop.
6. Assemble rows 0–8 with `compose_atlas.py`. Generate cardinal anchors, then rows 9–10 with `assemble_extended_atlas.py`.
7. Run `validate_atlas.py --require-v2` and the Pets MCP tool `pets_validate_pet_spritesheet` against the exact final PNG.
8. Render state GIFs with `render_animation_previews.py`, contact sheets with `make_contact_sheet.py`, direction QA with `make_direction_qa_sheet.py`, and continuity with `measure_direction_continuity.py`.
9. Record all sixteen direction semantics and run `validate_pet_quality.py`.
10. Add the stable token to `src/shared/bot-profile.ts`, accept it in `src/shared/bots.ts`, render it in `src/web/components/bot-avatar.tsx`, and add it to the `AvatarMenu` in `src/web/components/bot-settings.tsx`. Update `docs/src/content/docs/use/bots.md`.
11. Run `pnpm exec prettier`, `pnpm run typecheck`, `pnpm run check:ui`, `pnpm run lint`, and the docs build when docs changed. Inspect the picker and rendered mascot with `view_image` or the appropriate preview tool.

## Codex tool order

Use `image_gen` for new visual jobs, `exec_command` for the referenced scripts and checks, `view_image` for visual inspection, and Pets MCP tools for final validation and upload lifecycle. Use `html_preview` or `html_render` for an app mockup only. Do not replace the bundled pet scripts with a hand-built compositor or size-only validator. Do not upload or select a pet until the exact final bytes pass every required gate.
