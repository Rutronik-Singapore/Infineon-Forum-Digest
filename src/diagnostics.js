import fs from 'node:fs/promises';
import path from 'node:path';
import { singaporeIsoTimestamp } from './timestamps.js';

export async function ensureOutputDirectory(outputDirectory) {
  await fs.mkdir(outputDirectory, { recursive: true });
}

export function createDiagnostics() {
  return [];
}

export async function captureFailure(page, outputDirectory, label, diagnostics, error) {
  const safeLabel = label.replace(/[^a-z0-9_-]/gi, '-').toLowerCase();
  const screenshotPath = path.join(outputDirectory, `diagnostic-${safeLabel}.png`);
  let screenshot = null;

  try {
    await page.screenshot({ path: screenshotPath, fullPage: true, timeout: 15_000 });
    screenshot = screenshotPath;
  } catch (screenshotError) {
    diagnostics.push({
      timestamp: singaporeIsoTimestamp(),
      level: 'warning',
      event: 'screenshot_failed',
      label,
      message: screenshotError.message,
    });
  }

  diagnostics.push({
    timestamp: singaporeIsoTimestamp(),
    level: 'error',
    event: 'collection_failed',
    label,
    message: error.message,
    screenshot,
  });
}

export function field(value, failure = null) {
  if (failure) return { value: null, state: 'extraction_failed', error: failure };
  if (value === null || value === undefined || value === '') return { value: null, state: 'absent' };
  return { value, state: 'extracted' };
}
