import { browser } from 'wxt/browser';
import { EngineError } from '../engines/errors';
import { COOLDOWN_MS } from '../shared/constants';
import type { EngineId } from '../shared/types';

interface CooldownRecord {
  failures: number;
  cooldownUntil: number;
}

const SESSION_COOLDOWN_KEY = 'mt_engine_cooldowns';

const state: Record<EngineId, CooldownRecord> = {
  youdao: { failures: 0, cooldownUntil: 0 },
  google: { failures: 0, cooldownUntil: 0 },
  microsoft: { failures: 0, cooldownUntil: 0 },
};

let hydrated = false;

async function ensureHydrated(): Promise<void> {
  if (hydrated) return;
  hydrated = true;
  try {
    const data = await browser.storage.session.get(SESSION_COOLDOWN_KEY);
    const saved = data[SESSION_COOLDOWN_KEY] as Partial<Record<EngineId, CooldownRecord>> | undefined;
    if (saved) {
      for (const id of ['youdao', 'google', 'microsoft'] as EngineId[]) {
        if (saved[id]) {
          state[id] = saved[id]!;
        }
      }
    }
  } catch {
    // ignore storage.session errors
  }
}

async function persist(): Promise<void> {
  try {
    await browser.storage.session.set({ [SESSION_COOLDOWN_KEY]: state });
  } catch {
    // ignore storage.session errors
  }
}

export async function isInCooldown(engine: EngineId): Promise<boolean> {
  await ensureHydrated();
  return Date.now() < state[engine].cooldownUntil;
}

export async function recordEngineSuccess(engine: EngineId): Promise<void> {
  await ensureHydrated();
  if (state[engine].failures !== 0 || state[engine].cooldownUntil !== 0) {
    state[engine] = { failures: 0, cooldownUntil: 0 };
    await persist();
  }
}

export async function recordEngineFailure(engine: EngineId, err: unknown): Promise<void> {
  await ensureHydrated();
  const rec = state[engine];
  rec.failures += 1;
  const immediate =
    err instanceof EngineError &&
    (err.code === 'RATE_LIMIT' || err.code === 'BLOCKED');

  if (immediate || rec.failures >= 2) {
    rec.cooldownUntil = Date.now() + COOLDOWN_MS;
  }
  await persist();
}

export async function resetAllCooldowns(): Promise<void> {
  hydrated = true;
  state.youdao = { failures: 0, cooldownUntil: 0 };
  state.google = { failures: 0, cooldownUntil: 0 };
  state.microsoft = { failures: 0, cooldownUntil: 0 };
  await persist();
}
