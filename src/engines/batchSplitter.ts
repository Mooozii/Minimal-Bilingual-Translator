const SEP_PLAIN = '|||';

export function joinBatch(texts: string[]): string {
  if (texts.length === 0) return '';
  if (texts.length === 1) return texts[0];
  return texts.join(`\n\n${SEP_PLAIN}\n\n`);
}

export function splitBatch(translated: string, expectedCount: number): string[] | null {
  if (expectedCount <= 0) return [];
  if (expectedCount === 1) return [translated.trim()];

  const parts = translated
    .split(/[\s\u200b]*\|\|\|[\s\u200b]*/)
    .map((s) => s.trim());

  if (parts.length !== expectedCount) {
    return null;
  }
  return parts;
}
