# Summarization Agent Rules

## Permitted actions

The AI agent may read `SUMMARIZATION_INSTRUCTIONS.md`, this file, and `pending-summaries.json`. It may generate English summaries using only supplied original-post text, create or replace `summary-submission.json` with a submission matching the prepared batch, and report incomplete or unsuccessful summarization.

## Prohibited actions

The AI agent must not modify collector state, checkpoints, `persistent-state.json`, `review-state.json`, the authoritative summary store, source code in `src/`, files in `schemas/`, the root or workspace summarization instructions, the prepared batch, FAE decisions, or unrelated project files. It must not run live collection, browse the live forum, invoke the importer without separately trusted authorization, or change these rules. Its only normal write is `summary-submission.json`.

Markdown instructions are operational rules, not an operating-system-enforced permission boundary. Filesystem permissions and an agent sandbox are optional independent safeguards.
