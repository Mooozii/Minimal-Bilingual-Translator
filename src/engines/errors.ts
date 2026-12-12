import { REQUEST_TIMEOUT_MS } from '../shared/constants';
import type { EngineId } from '../shared/types';

export type EngineErrorCode =
  | 'RATE_LIMIT'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'AUTH'
  | 'PARSE'
  | 'BLOCKED';

export class EngineError extends Error {
  readonly code: EngineErrorCode;
  readonly engine: EngineId;
  readonly status?: number;

  constructor(
    engine: EngineId,
    code: EngineErrorCode,
    message: string,
    status?: number,
  ) {
    super(message);
    this.name = 'EngineError';
    this.engine = engine;
    this.code = code;
    this.status = status;
  }
}

export async function fetchWithTimeout(
  engine: EngineId,
  url: string,
  init: RequestInit = {},
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new EngineError(engine, 'TIMEOUT', `${engine} request timed out (${timeoutMs}ms)`);
    }
    const msg = err instanceof Error ? err.message : String(err);
    throw new EngineError(engine, 'NETWORK', `${engine} network error: ${msg}`);
  } finally {
    clearTimeout(timer);
  }
}

export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function runWorker(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const count = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: count }, () => runWorker()));
  return results;
}
