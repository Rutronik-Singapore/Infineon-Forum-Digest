import fs from 'node:fs/promises';

const DEFAULT_LOCK_WAIT_MS = 5_000;
const LOCK_RETRY_MS = 50;

function lockFileFor(reviewStateFile) {
  return `${reviewStateFile}.lock`;
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

// This intentionally has no stale-lock deletion. A crash may require manual lock
// removal, but treating an uncertain lock as unavailable is safer than deleting a
// bookmark using an uncoordinated review-state snapshot.
export async function withReviewStateLock(reviewStateFile, work, { fileSystem = fs, maxWaitMs = DEFAULT_LOCK_WAIT_MS } = {}) {
  const lockFile = lockFileFor(reviewStateFile);
  const deadline = Date.now() + maxWaitMs;
  let handle;
  while (!handle) {
    try { handle = await fileSystem.open(lockFile, 'wx'); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (Date.now() >= deadline) throw new Error(`Review state is busy: could not acquire ${lockFile} within ${maxWaitMs}ms.`);
      await sleep(LOCK_RETRY_MS);
    }
  }
  try {
    await handle.writeFile(`${process.pid}\n`, 'utf8');
    await handle.sync();
    return await work();
  } finally {
    await handle.close();
    await fileSystem.rm(lockFile, { force: true });
  }
}

export { lockFileFor };
