export function normalizeNewlines(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\u00a0\u200b\u3000]+$/gm, '')
    .replace(/^[ \t\u00a0\u200b\u3000]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function alignParagraphNewlines(translated: string, sourceText?: string): string {
  const normTrans = normalizeNewlines(translated);
  if (!sourceText) return normTrans;

  const normSrc = normalizeNewlines(sourceText);
  if (!normSrc.includes('\n\n')) {
    return normTrans.replace(/\n{2,}/g, '\n');
  }
  return normTrans;
}
