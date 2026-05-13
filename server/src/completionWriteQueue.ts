/**
 * Serializes completion-related SQLite writes across `setImmediate` ticks so
 * bursty stream finalization yields the event loop between inserts.
 */
type Job = () => void;

const queue: Job[] = [];
let draining = false;

function drain(): void {
  const job = queue.shift();
  if (!job) {
    draining = false;
    return;
  }
  try {
    job();
  } catch {
    /* best-effort telemetry */
  }
  setImmediate(drain);
}

/** Queue a DB write (or small batch) to run after the current I/O phase; spreads work across ticks. */
export function enqueueCompletionWrite(job: Job): void {
  queue.push(job);
  if (!draining) {
    draining = true;
    setImmediate(drain);
  }
}
