# Portable summarization workflow contract

## Scope

This document defines the deterministic preparation/import handoff. It does not call an AI model, change collector state, or change the existing summarization validation dataset.

## Contracts

Preparation output has `schema_version`, `batch_id`, and `discussions`. Every discussion has:

| Field | Responsibility |
| --- | --- |
| `canonical_discussion_url` | Stable collector identity, copied unchanged by the AI agent. |
| `source_text_sha256` | SHA-256 over the exact `original_post.text`; supplied by preparation and copied unchanged. |
| `original_post_text` | The sole factual source for the AI summary. |

AI submission has `schema_version`, `batch_id`, and `summaries`. Every summary has the same URL and fingerprint plus `ai_summary`. Its structural format is defined by [`schemas/summary-submission.schema.json`](../schemas/summary-submission.schema.json).

The schema rejects unknown fields, missing required fields, invalid lowercase SHA-256 shape, and blank/whitespace-only summaries. It uses `uniqueItems` for exact duplicate objects, but JSON Schema cannot portably enforce uniqueness of one property across otherwise different objects. The deterministic importer rejects duplicate `canonical_discussion_url` values and verifies every URL/hash pair against its prepared batch.

## Authoritative summary store and import

Run `npm.cmd run summaries:import` only after an authorized AI agent has created `agent-workspace/summary-submission.json`. The importer is the only writer of `output/summaries.json`; the agent must never modify it. The versioned store is:

```json
{
  "schema_version": "1.0",
  "summaries": [
    {
      "canonical_discussion_url": "canonical Infineon discussion URL",
      "source_text_sha256": "lowercase SHA-256 of exact original-post text",
      "ai_summary": "nonblank English summary",
      "imported_at": "Singapore ISO timestamp with +08:00"
    }
  ]
}
```

There is one URL-sorted record per canonical discussion URL. The importer validates the full submission using the portable Draft 2020-12 JSON Schema before it evaluates records. It then requires the batch identifier to match the prepared batch and independently checks every record against the batch and current retained collector state. A current original-post fingerprint must still match exactly.

Valid partial submissions are accepted. Missing records remain unsummarized and will be included by a later preparation run. A stale, expired, unauthorized, or source-mismatched record is reported and skipped without losing unrelated accepted or previously stored summaries. Matching stored fingerprints are retained with their original `imported_at`; a valid summary for an edited post replaces only that URL. Store cleanup is intentionally out of scope, so summaries for expired collector records remain stored.

The command emits JSON containing `success`, `batch_id`, submitted/imported/replaced/unchanged/ rejected/missing counts, `rejection_reasons`, per-record rejections, and whether the store changed. Malformed submissions, unsupported versions, duplicate URLs, or a batch-ID mismatch are fatal and leave input files and the store untouched. Record-level staleness is a successful partial import.

Before replacement, the importer validates the existing store and the complete in-memory next store. It writes and validates a fsynced temporary file, stages a valid previous store as `.backup`, and validates the replacement before clearing the backup. `summaries.json.lock` serializes local importers, preventing two importer processes from silently overwriting each other. This is recoverable local-file coordination, not a distributed transaction. If the primary store cannot be validated but its backup can, importing is blocked rather than treating the backup as current: it may be older than the latest committed summaries. Inspect and reconcile both files and any retained temporary or lock evidence before retrying. Do not delete the corrupt primary or blindly copy the backup over it; that can discard information needed to reconcile newer summaries.

## Persistent review application data

The local review application (`npm.cmd run review`) reads retained metadata and exact original-post text from `output/persistent-state.json`, then joins it to `output/summaries.json` using the canonical discussion URL. It displays only retained discussions that have a structurally valid authoritative summary.

If the store is absent or valid but empty, the application remains available and explains that no summarized discussions are ready. It does not fabricate summaries or fall back to reference data. If the summary store is invalid or requires backup recovery, it displays a clear data error and does not show cards or repair either store file. A retained discussion with a stored summary whose fingerprint no longer matches its current original post remains visible with “Summary pending update”; the notice disappears after a matching replacement is imported and the page is refreshed. Bookmark and dismissal decisions remain independent of summary availability.

Use the local HTTP review application for persistent FAE decisions and authoritative summaries. The isolated five-record browser integration test starts that same server implementation with paths under `test-runs/summarization-smoke-test/` and a temporary review-state file; it never targets production review data.

## Lifecycle

| Situation | Future deterministic behavior |
| --- | --- |
| New discussion | Prepare it when no valid matching summary exists. |
| Unchanged original post | Reuse a valid summary with the same fingerprint. |
| Edited original post | Prepare a new summary because the fingerprint differs. |
| Failed/partial submission | Keep prior valid summaries and permit retry/import of valid entries only. |
| Ordinary expiration | A later controlled cleanup may remove the summary. |
| Bookmark | Retain the record and corresponding valid summary while bookmark protection applies. |
| Dismissal | Preserve the review decision; summarization never changes it. |

## Operational guidance

Each chosen AI agent must be explicitly told to read [`SUMMARIZATION_INSTRUCTIONS.md`](../SUMMARIZATION_INSTRUCTIONS.md). No agent-specific scheduler configuration belongs here. A future scheduler may use Codex, Claude Code, or another system, but must retain the same JSON handoff and must not grant the AI agent authority to edit collector, review, or authoritative-summary state directly.

## Workspace preparation

Run `npm.cmd run summaries:prepare` from the project root. It creates or refreshes:

```text
agent-workspace/
├── SUMMARIZATION_INSTRUCTIONS.md
├── SUMMARIZATION_AGENT_RULES.md
└── pending-summaries.json
```

The root instructions are copied on every preparation run so there is one authoritative editable source. `SUMMARIZATION_AGENT_RULES.md` defines the AI agent's permitted read/write scope. An AI agent may create `summary-submission.json`; preparation never creates it. If a previous submission is a valid complete or partial submission for the newly prepared batch, preparation keeps it active. This makes repeated unchanged preparation safe and avoids unnecessary repeat AI work. Structurally valid submissions for an older batch are copied safely to `agent-workspace/submission-archive/`; their URL/fingerprint pairs are not compared with the new batch. Malformed or structurally invalid submissions, including older submissions with invalid records or duplicate URLs, are copied to `agent-workspace/submission-archive/quarantine/`. Submissions identifying the prepared batch are also quarantined when their URL/fingerprint pairs do not match that batch. The source active submission is removed only after the archive copy has been completely published. Archives use exclusive destinations, so filename collisions create another numbered archive rather than overwriting existing AI work.

Preparation reads only retained collector records with a complete extracted original post. It hashes the exact UTF-8 `original_post.text`, includes new or changed records, and skips records with a matching summary inventory fingerprint. Forum Solved status and FAE review status do not change this selection. Missing, failed, or empty original-post content is excluded and reported in the command result.

`output/summaries.json` is optional until the first successful import. If it is absent, all usable retained records require summaries. If it exists, preparation requires a valid version `1.0` inventory with timestamped summary records; malformed or incompatible data stops preparation without treating it as empty. Preparation never creates or modifies that store.

The command emits one JSON result to stdout. `success: true` with `work_required: false` and an empty `discussions` array is a successful no-work result; an orchestrator must not invoke an AI agent in that case. Batch identifiers are deterministic from sorted pending URL/fingerprint pairs, so unchanged inputs produce identical batches and edited original text changes the fingerprint and batch identifier.

Preparation stages a validated replacement pending batch before altering active submission state. It does not replace the active pending batch until any required archive/quarantine succeeds. If an archive or pending-batch commit fails, preparation reports failure; the prior pending batch remains and the active submission or completed archive remains available for inspection. These steps are recoverable but are not a single atomic transaction across all workspace files. Re-run preparation after investigating any retained `.backup`, temporary, active, archive, or quarantine evidence.

## Documentation convention

New reusable project files should use functionality-based terminology and describe artifacts by their purpose. Avoid internal development-milestone labels so a maintainer can understand the documentation without access to project history.
