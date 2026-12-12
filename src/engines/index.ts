import type { EngineId, TargetLang } from '../shared/types';
import { translateGoogle, type EngineTranslateResult } from './google';
import { translateMicrosoft } from './microsoft';
import { translateYoudao } from './youdao';

export type { EngineTranslateResult };

export async function runEngine(
  engine: EngineId,
  texts: string[],
  targetLang: TargetLang,
): Promise<EngineTranslateResult> {
  switch (engine) {
    case 'youdao':
      return translateYoudao(texts, targetLang);
    case 'google':
      return translateGoogle(texts, targetLang);
    case 'microsoft':
      return translateMicrosoft(texts, targetLang);
  }
}
