import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve('.');
const schemaFile = path.join(root, 'schemas', 'summary-submission.schema.json');
const digest = 'a'.repeat(64);

function validateSubmission(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (Object.keys(value).some((key) => !['schema_version', 'batch_id', 'summaries'].includes(key))) return false;
  if (value.schema_version !== '1.0' || typeof value.batch_id !== 'string' || !value.batch_id || !Array.isArray(value.summaries)) return false;
  const urls = new Set();
  return value.summaries.every((summary) => {
    if (!summary || typeof summary !== 'object' || Array.isArray(summary)) return false;
    if (Object.keys(summary).some((key) => !['canonical_discussion_url', 'source_text_sha256', 'ai_summary'].includes(key))) return false;
    if (typeof summary.canonical_discussion_url !== 'string' || !summary.canonical_discussion_url) return false;
    if (!/^https?:\/\//.test(summary.canonical_discussion_url) || !/^[a-f0-9]{64}$/.test(summary.source_text_sha256) || typeof summary.ai_summary !== 'string' || !/\S/.test(summary.ai_summary)) return false;
    if (urls.has(summary.canonical_discussion_url)) return false;
    urls.add(summary.canonical_discussion_url); return true;
  });
}

test('summary submission schema is valid JSON and documents the portable structural contract', async () => {
  const schema = JSON.parse(await fs.readFile(schemaFile, 'utf8'));
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  assert.deepEqual(schema.required, ['schema_version', 'batch_id', 'summaries']);
  assert.equal(schema.properties.summaries.items.additionalProperties, false);
});

test('representative submissions satisfy the contract and invalid structural values fail', () => {
  const valid = { schema_version: '1.0', batch_id: 'validation-batch', summaries: [{ canonical_discussion_url: 'https://example.invalid/discussion/1', source_text_sha256: digest, ai_summary: 'A concise summary.' }] };
  assert.equal(validateSubmission(valid), true);
  assert.equal(validateSubmission({ ...valid, summaries: [{ ...valid.summaries[0], source_text_sha256: 'UPPERCASE' }] }), false);
  assert.equal(validateSubmission({ ...valid, summaries: [{ ...valid.summaries[0], ai_summary: '   ' }] }), false);
  assert.equal(validateSubmission({ ...valid, unexpected: true }), false);
  assert.equal(validateSubmission({ schema_version: '1.0', batch_id: 'missing', summaries: [{}] }), false);
  assert.equal(validateSubmission({ ...valid, summaries: [valid.summaries[0], { ...valid.summaries[0], ai_summary: 'Different text.' }] }), false);
});

