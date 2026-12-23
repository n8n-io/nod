---
title: Create animated mascots with Codex
description: A repeatable Codex workflow for creating and validating animated Nod mascots.
sidebar:
  order: 20
---

# Create animated mascots with Codex

Use this workflow when adding a new animated mascot or replacing an existing one. Keep source art and working files outside the repository. The atlas and frame exports are source-art QA outputs. Nod ships the selected mascot as a static PNG with CSS motion. Commit only the app assets and code needed to render the selected mascot.

## 1. Write the brief

Record the canonical reference, fixed identity cues, forbidden parts, animation states, and final atlas layout. ChatGPT v2 uses an `8 ? 11` atlas with `192 ? 208` cells and a `1536 ? 2288` output.

## 2. Prepare the run

Use the installed `work-pets:create-pet` skill and its referenced scripts. Run `prepare_pet_run.py` to create the manifest, prompts, and invisible layout guides. Keep the run in a disposable folder outside the repository.

## 3. Generate the canonical base

Use Codex's native `image_gen` tool with `transparent_background: true`. Preserve the returned original before conversion. Validate native alpha with the skill's loader. Stop and repair the job when the returned image has a painted background, detached effects, clipping, or the wrong silhouette.

## 4. Generate and inspect rows

Generate each state as its own transparent strip, grounded in the accepted canonical base and matching layout guide. Extract frames with `extract_strip_frames.py`, then inspect them with `inspect_frames.py`. A validated directional row may be mirrored frame by frame only when no asymmetric prop changes meaning.

## 5. Assemble and validate

Use `compose_atlas.py` for rows 0–8. Generate cardinal anchors before the two look-direction rows, then use `assemble_extended_atlas.py` for the v2 sheet. Run `validate_atlas.py --require-v2` and the Pets MCP tool `pets_validate_pet_spritesheet` against the exact PNG. Require `valid: true`.

## 6. Review motion

Render state GIFs with `render_animation_previews.py`. Create the contact sheet with `make_contact_sheet.py`, the direction sheet with `make_direction_qa_sheet.py`, and continuity with `measure_direction_continuity.py`. Record all sixteen direction verdicts and run `validate_pet_quality.py`.

## 7. Add the mascot option

Give the mascot a stable token in `src/shared/bot-profile.ts`, accept it in `src/shared/bots.ts`, render it in `BotAvatar`, and add it to `AvatarMenu`. Keep the option usable when the 3D renderer is unavailable. Update `docs/src/content/docs/use/bots.md`.

## 8. Prove the change

Run focused typecheck and UI stylesheet checks. Inspect the avatar picker, selected mascot, state previews, atlas contact sheet, and direction sheet. Keep the atlas, frames, GIFs, source assets, and QA reports in the run folder or Library record. Do not upload or select a pet until the exact bytes pass every required gate.

## Codex tool order

Use native `image_gen` for new visual jobs, `exec_command` for bundled scripts and checks, `view_image` for visual inspection, and Pets MCP tools for final validation and upload lifecycle. Use `html_preview` or `html_render` only for an app mockup or browser preview. Never replace the referenced pet scripts with a hand-built compositor or size-only validator.
