# Infineon Forum Digest

## Quick Start (Windows)

### Requirements

- Windows 10 or 11
- Node.js 20 or newer
- Google Chrome
- Internet access for forum collection
- A compatible AI coding agent for summarization

### 1. Install dependencies

Open PowerShell or Command Prompt in the project folder.

Run:

```powershell
npm.cmd ci
```

This installs the required Node.js packages.

### 2. Open the review application

Double-click `Open Review.bat`.

The launcher starts the local HTTP server and opens the review application in your default browser.

When finished, close the browser tab and the server's Command Prompt window.

### 3. Collect and summarize discussions

For automated operation, configure a compatible AI agent using the instructions in:

`docs/SCHEDULED_AGENT_TASK.md`

The scheduled workflow performs:

1. Forum collection
2. Summary preparation
3. AI summarization
4. Validated summary import

The review application automatically reads the latest stored summaries whenever its page is loaded or refreshed.

### 4. First-time use

On a new installation, no collected discussions or summaries exist yet.

Run a successful collection and summarization workflow before expecting discussions to appear in the application.

The collector requires a usable Google Chrome desktop session. An unattended task may be interrupted by browser
access challenges or agent execution limits.

### 5. Run tests

```powershell
npm.cmd test
```

Browser tests require Google Chrome.

For detailed commands, persistence behavior, and recovery procedures, see the sections below.

## Discussion Retention

The application uses a **7-day rolling retention period** to prevent the local discussion database from growing indefinitely.

- Each discussion is retained for 7 days after its most recent successful extraction.
- If the collector encounters the same discussion again, its retention period is refreshed.
- Discussions that have not been extracted again within 7 days are eligible for removal during a subsequent successful collection.
- **Bookmarked discussions are exempt from the 7-day limit** and remain available until their bookmark is removed.
- Removing a bookmark restores the normal retention policy. If the discussion has already exceeded 7 days since its last extraction, it may be removed during the next successful collection.

The retention period is calculated using `last_extracted_at`, not the discussion's original posting date.

Retention does not automatically delete discussions while the review application is open. It is evaluated as part of a successful collection run.

**Important:** Bookmark discussions you want to preserve beyond the normal retention period. Dismissing a discussion does not provide the same retention protection.

## Installation and first use (Windows)

Requirements: Windows, **Node.js 20 or newer** (including `npm.cmd`), and an installed **Google Chrome** browser for headed Playwright collection. The collector uses Chrome in a visible desktop session; an unattended run may be blocked if that session or the website requires interaction. Internet access is required for collection, but reading previously imported summaries through the local review application is offline.

Open PowerShell or Command Prompt in the project root (the directory containing `package.json`), then install dependencies from the lockfile:

```powershell
npm.cmd ci
```

Do not copy `node_modules/` when distributing the source or cloning the repository; the installation command recreates it. If the required Chrome browser is absent, install Google Chrome separately. The application does **not** use Playwright's bundled Chromium for its production Chrome-channel collector.

To test the existing application without running collection, double-click `Open Review.bat` (see below). For a brand-new installation with no collector state, run `npm.cmd run collect:persistent` while a usable Chrome desktop session is available, then prepare and import AI summaries using the workflow below. The review page intentionally shows an empty state until the first valid summary import.

### Double-click review launcher

`Open Review.bat` is a simple Windows launcher stored beside `package.json`. Double-click it from File Explorer or create a shortcut to it. It opens a separate command window for the local HTTP review server, waits about three seconds, and opens `http://127.0.0.1:3000` in your default browser. The delay is a startup allowance rather than an active readiness check. If the page loads too quickly, refresh it after the server starts. The server command window remains open while you are reviewing posts.

When finished, close the review browser tab **and** the **Infineon Review Server** command window; closing only the browser tab will not stop the server. Closing the command window normally ends the local server. The launcher does not perform extraction, AI summarization, or import; those run independently. If port 3000 is already occupied, resolve that conflict before using the launcher.

### Scheduled AI-agent workflow

For Codex, Claude Code, or another compatible agent, see [`docs/SCHEDULED_AGENT_TASK.md`](docs/SCHEDULED_AGENT_TASK.md) for a reusable copy/paste scheduled-task instruction. It orchestrates collection, preparation, AI summary submission, validated import, and review-data verification. It does **not** modify the HTML application or require the user to keep the review window open.

The root [`SUMMARIZATION_INSTRUCTIONS.md`](SUMMARIZATION_INSTRUCTIONS.md) defines how to write summaries, not how to schedule the entire workflow. The file under `agent-workspace/` is a synchronized copy made by `summaries:prepare`; edit only the root master.

To run regression tests after installation:

```powershell
npm.cmd test
```

Browser integration tests require the local Chrome installation and a desktop/browser-capable test environment.

## Persistent collection

`npm.cmd run collect:persistent` uses the validated headed Google Chrome configuration and stores its authoritative state in `output/persistent-state.json` (or `INFINEON_STATE_FILE`).

### State schema

The state is versioned (`schema_version: 1`) and contains `initialized`, `checkpoint_url`, `last_successful_collection_at`, and `records`. Each retained record keeps its extracted metadata and original post plus `first_extracted_at` and `last_extracted_at`. All project-generated state times are Singapore ISO timestamps with `+08:00`; forum-supplied dates remain unchanged.

### Collection behavior

With no state file, bootstrap scans exactly pages 1 through 10, collects complete original posts, deduplicates canonical discussion URLs, and commits only after full validation. A corrupt or unreadable state file is not treated as a new installation.

For an existing state, the collector scans from page 1 until it sees the previous checkpoint, finishes that whole page, and collects two more complete pages. The page-1 first URL becomes the next checkpoint only after a complete successful run. The default maximum scan depth is 20 pages and can be set with `INFINEON_MAX_SCAN_PAGES`.

Records merge by canonical URL. Existing metadata is refreshed, the earliest extraction timestamp is retained, and fresh-observation timestamps are updated only for observed records. If a known record's original post refresh fails, its valid prior post is kept and the failure is recorded. Records expire after seven elapsed 24-hour days since `last_extracted_at`; checkpoint identity is stored independently of record retention. A record with a persistent FAE bookmark is exempt from expiration without changing its extraction timestamp. Returning that record to Home removes the exemption and restores normal age-based eligibility. Dismissed and unreviewed records follow the normal policy; dismissal markers remain in review state if collector records expire.

### Failure handling

State is written and fsynced to a validated temporary file. On Windows, a valid primary is staged as `.backup` before the temporary file is renamed into place; the backup is removed only after the new primary validates. A failed scan, missing checkpoint, corrupted state, uncertain review state, or save error leaves the committed state and checkpoint unchanged. If replacement is interrupted, the valid backup is used for recovery on the next run. This is a recoverable staged replacement, not a claim of a single atomic replacement across all Windows filesystems. `output/persistent-collection-diagnostic.json` records successful and failed run outcomes.

The collector intentionally fails closed if it cannot verify that the forum has genuinely reached its final page before the requested two-page overlap. It does not change the browser timezone or infer any forum-provided dates.

## Persistent FAE review

Run `npm.cmd run review` and open the printed `http://127.0.0.1:3000/` URL in Chrome or Edge. Press `Ctrl+C` in that terminal to stop the local server. Set `PORT` before the command when port 3000 is unavailable. The server exposes only the interface and its same-origin review JSON API; it binds to loopback by default.

FAE decisions are stored separately in `output/review-state.json`, keyed by canonical discussion URL. The compact versioned file stores only bookmarked and dismissed decisions, with a Singapore ISO `updated_at` timestamp; a missing URL means unreviewed. The collector-owned `output/persistent-state.json` and importer-owned `output/summaries.json` are read-only inputs to the review app. The server joins retained collector metadata to authoritative summaries by canonical URL. Records without a summary are not displayed. A retained record whose original-post fingerprint differs from its stored summary remains visible with a “Summary pending update” notice until a matching replacement is imported. Summarization never changes bookmark or dismissal decisions. Writes are URL-scoped, serialized by the server, and staged through a fsynced temporary file with a recoverable `.backup` replacement, mirroring the existing collector persistence convention. A malformed review-state file prevents startup rather than being replaced with empty state. This is a recoverable staged replacement, not a universal atomicity guarantee across all crashes or Windows filesystems.

Use the local review URL for persistent review decisions and importer-owned summaries.

## Retention and coordination

The collector reads review state only at the final successful-commit stage. It holds a short-lived exclusive `review-state.json.lock` while it reloads validated review decisions, applies retention, and commits collector state. Review writes use the same lock and reload review state while holding it, so a bookmark committed before collector retention is evaluated cannot be lost through a stale review snapshot. The collector never writes review state, and the review server never writes collector state.

On a demonstrably fresh bootstrap—no collector state and no review-state primary or backup—the collector initializes a valid empty review-state file while holding the shared lock, before it commits the first collector state. If that initialization fails, no collector state is committed. If the later collector-state commit fails, the harmless empty review file can remain, but there is still no collector state to mistake for a completed bootstrap; the next run bootstraps again.

For an existing collector state, a missing review-state file without a valid backup is treated as unsafe and the collection fails before retention can remove records. A valid `.backup` remains available to the review application, but the collector blocks its commit when backup recovery is detected because that backup can predate recent bookmarks. Inspect the primary and backup review files, reconcile any missing decisions, and restore a verified primary review state before running collection again. The collector does not overwrite either file while blocked.

An orphaned lock from a crash is intentionally not auto-deleted: it blocks retention/review writes until investigated and removed manually, favoring preservation over an uncoordinated destructive expiration. The lock is a local single-machine coordination mechanism, not a distributed lock or universal filesystem atomicity guarantee.

## Deterministic summary preparation

Run `npm.cmd run summaries:prepare` to create a portable AI-agent workspace in `agent-workspace/`. It copies the authoritative summarization instructions, writes agent responsibility rules, and prepares `pending-summaries.json` from retained records with usable original-post text. The command prints JSON including `success`, `work_required`, `batch_id`, discussion count, and excluded-source reasons.

Preparation uses canonical discussion URLs and a lowercase UTF-8 SHA-256 of the exact stored original post. New records and edited original posts are included; matching valid summaries from a future `output/summaries.json` inventory are skipped. An absent inventory means all usable retained records are pending. An existing malformed or unsupported inventory fails safely and is not treated as empty. The preparation process does not create or modify the summary store, collector state, review state, or submission output.

AI agents may write only `agent-workspace/summary-submission.json`. A valid complete or partial submission whose `batch_id`, URLs, and source fingerprints match the newly prepared batch remains active on repeated preparation. A valid submission for another batch is archived under `agent-workspace/submission-archive/`; malformed, missing-ID, or batch-inconsistent submissions are quarantined under `agent-workspace/submission-archive/quarantine/`. Archiving uses an exclusive destination, so collisions create a new numbered file without overwriting existing work. The active submission is removed only after its archive is complete.

Preparation stages the pending batch first and does not activate it until required archive or quarantine work succeeds. A failure leaves the prior pending batch and recoverable active/archive evidence for inspection; it is not a multi-file atomic transaction. An empty batch with `work_required: false` is a successful no-work result; do not invoke an AI agent.

## Deterministic summary import

After an authorized AI agent has written `agent-workspace/summary-submission.json`, run `npm.cmd run summaries:import`. The importer reads the prepared batch, the submission, and the current retained collector state, but writes only `output/summaries.json`. The AI agent must never write that authoritative store directly.

The store is versioned (`schema_version: "1.0"`) and has one URL-sorted record per canonical discussion URL:

```json
{
  "canonical_discussion_url": "https://community.infineon.com/...",
  "source_text_sha256": "lowercase SHA-256 of the exact original post",
  "ai_summary": "validated English summary",
  "imported_at": "Singapore ISO timestamp with +08:00"
}
```

Import first validates the complete submission with the portable JSON Schema, then rejects duplicate canonical URLs and requires the submitted batch ID to match the prepared batch. Each submitted record is independently checked against the prepared URL/fingerprint pair and the current retained original-post text. A stale, expired, or unauthorized record is rejected without discarding independently valid records. Partial submissions are therefore safe: accepted records are stored and missing records remain eligible for later preparation. A matching existing URL/fingerprint is left untouched; a valid changed-source replacement updates only that record.

The command emits JSON with `submitted_count`, `imported_count`, `replaced_count`, `unchanged_count`, `rejected_count`, `missing_count`, `rejection_reasons`, and `summary_store_changed`. Structural or batch-level failures exit nonzero and leave the submission and summary store unchanged. Store replacement uses a validated, fsynced temporary file and a recoverable `.backup`; a local `summaries.json.lock` serializes importer commits. If loading needs the backup because the primary cannot be validated, importing is blocked: the backup can predate newer committed summaries and is not silently restored. Inspect and reconcile the primary, backup, and temporary evidence before retrying; do not delete the primary or blindly copy the backup over it. The lock is local coordination rather than a cross-machine transaction guarantee.

Before the first production import, `output/summaries.json` is absent and the local review server shows an operational empty state instead of substituting reference summaries. Refresh the browser after importing new summaries to reload the persisted data. A malformed store, or a store requiring backup recovery, is shown as a review-data error and is not repaired by the review application. For an isolated browser check of the same server, use the five-record artifacts in `test-runs/summarization-smoke-test/`; the automated test starts the server with explicit isolated state, summary-store, and temporary review-state paths.
