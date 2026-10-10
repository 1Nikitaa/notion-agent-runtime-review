export interface BackoffOptions {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

const DEFAULT_OPTIONS: BackoffOptions = {
  maxAttempts: 5,
  baseDelayMs: 200,
  maxDelayMs: 10_000,
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Runs `fn`, retrying on failure with exponential backoff and full jitter.
 * `isRetryable` decides whether a given error is worth another attempt; by
 * default everything is retried up to maxAttempts.
 */
export async function withBackoff<T>(
  fn: () => Promise<T>,
  isRetryable: (err: unknown) => boolean = () => true,
  options: Partial<BackoffOptions> = {}
): Promise<T> {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  let lastError: unknown;

  for (let attempt = 0; attempt < opts.maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (!isRetryable(err) || attempt === opts.maxAttempts - 1) {
        break;
      }
      const ceiling = Math.min(opts.maxDelayMs, opts.baseDelayMs * 2 ** attempt);
      await sleep(Math.random() * ceiling);
    }
  }

  throw lastError;
}
