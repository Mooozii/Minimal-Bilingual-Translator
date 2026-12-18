import { normalizeNewlines } from '../shared/format';
import type { TargetLang } from '../shared/types';

export interface FilterOptions {
  skipSimplifiedChinese: boolean;
  skipTraditionalChinese: boolean;
  filterUrls: boolean;
}

export interface ExtractedContent {
  rawText: string;
  maskedText: string;
  domLinks: string[];
}

export interface PreparedTranslation {
  queryText: string;
  leadingPrefix: string;
  trailingSuffix: string;
  placeholders: string[];
}

const SKIP_ELEMENT_SELECTOR =
  '[data-mt-own="1"], code, pre, kbd, samp, script, style, noscript, svg, button, input, textarea, select, [aria-hidden="true"]';

// High-frequency exclusive Simplified Chinese characters (not used in Traditional)
const SIMPLIFIED_MARKERS =
  /[这那为说时发后国学对会里么于过还进着点经动体开种现从分并无实见样头当长门间面问机理发将电战车书话听认写买卖边远选运连达转钱铁银网线纸红绿蓝广库应度座听师场传华]/;
// High-frequency exclusive Traditional Chinese characters (not used in Simplified)
const TRADITIONAL_MARKERS =
  /[這那為說時發後國學對會裡麼於過還進著點經動體開種現從分並無實見樣頭當長門間面問機理將電戰車書話聽認寫買賣邊遠選運連達轉錢鐵銀網線紙紅綠藍廣庫應度座師場傳華]/;

// Tier 1: TLDs unambiguous even without a trailing /path
const STANDALONE_TLDS =
  'com|io|org|net|xyz|ai|app|dev|gg|tv|cn|edu|gov|info|site|online|finance|exchange|market|cc|uk|jp|kr|tw|hk|eth';
// Tier 2: short/word-like TLDs that require /path, ?query, or #hash to avoid prose false positives (e.g., "let.me", "go.to")
const PATH_REQUIRED_TLDS =
  'co|me|to|ly|so|sh|pro|top|vip|art|fun|run|win|club|live|news|tech|cloud|store|shop|blog|wiki|link|page|lol|wtf|im|is|it|de|fr|es|ru|ca|au|in|br|nl|se|ch|eu|us|sg';

const ALL_KNOWN_TLDS = `${STANDALONE_TLDS}|${PATH_REQUIRED_TLDS}`;
const URL_BODY_CHARS = '[^\\s<>"{}|\\\\^`\\[\\]]*';
const URL_PATH_PART = `(?:\\/${URL_BODY_CHARS}|\\?${URL_BODY_CHARS}|#${URL_BODY_CHARS})`;

const URL_MATCH_PATTERN = [
  `(?:https?|ftp):\\/\\/[^\\s<>"{}|\\\\^` + '`' + `\\[\\]]+`,
  `(?<![A-Za-z0-9_@./-])www\\.[a-zA-Z0-9-]+(?:\\.[a-zA-Z0-9-]+)+(?:[/?#]${URL_BODY_CHARS})?`,
  `(?<![A-Za-z0-9_@./-])(?:[a-zA-Z0-9-]+\\.)+(?:${ALL_KNOWN_TLDS})${URL_PATH_PART}`,
  `(?<![A-Za-z0-9_@./-])(?:[a-zA-Z0-9-]+\\.)+(?:${STANDALONE_TLDS})(?=$|[\\s,;!?:)\\]}>"'”’。，！？；：.])`,
].join('|');

function createUrlRegex(): RegExp {
  return new RegExp(URL_MATCH_PATTERN, 'gi');
}

const DOM_LINK_PREFIX = '\uE000MTLK';
const DOM_LINK_SUFFIX = '\uE001';
const DOM_LINK_REGEX = /\uE000MTLK(\d+)\uE001/g;

const TOKEN_PREFIX = '\uE002T';
const TOKEN_SUFFIX = '\uE003';
const TOKEN_REGEX = /\uE002T(\d+)\uE003/g;

// Full or truncated EVM / hex wallet & contract addresses
const HEX_ADDR_PROTECT_REGEX = /(?<![A-Za-z0-9_])0x[a-fA-F0-9]{10,}…?(?![A-Za-z0-9_])/g;
const HEX_ADDR_STRIP_REGEX = /(?<![A-Za-z0-9_])0x[a-fA-F0-9]{4,}…?(?![A-Za-z0-9_])/g;

function trimTrailingUrlPunctuation(raw: string): { url: string; trailing: string } {
  let end = raw.length;
  while (end > 0) {
    const ch = raw[end - 1];
    // Preserve ellipsis '…' (\u2026) as part of truncated URLs
    if (/[.,!?;:'"”’\]}>]/.test(ch)) {
      end -= 1;
      continue;
    }
    if (ch === ')') {
      const slice = raw.slice(0, end);
      const opens = (slice.match(/\(/g) ?? []).length;
      const closes = (slice.match(/\)/g) ?? []).length;
      if (closes > opens) {
        end -= 1;
        continue;
      }
    }
    break;
  }
  return {
    url: raw.slice(0, end),
    trailing: raw.slice(end),
  };
}

function normalizeTextRuns(text: string): string {
  const unified = text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v]+/g, ' ');
  return normalizeNewlines(unified);
}

function stripUrlsForCheck(text: string): string {
  return text
    .replace(DOM_LINK_REGEX, ' ')
    .replace(createUrlRegex(), (match) => trimTrailingUrlPunctuation(match).trailing || ' ')
    .replace(HEX_ADDR_STRIP_REGEX, ' ');
}

function hasTranslatableLetters(text: string): boolean {
  const withoutHandles = text.replace(/(^|\s)[@#][\w.-]+/g, ' ').trim();
  if (withoutHandles.length < 2) return false;
  const remaining = withoutHandles.replace(
    /[\p{Extended_Pictographic}\p{Emoji_Component}\p{P}\p{S}\p{N}\s]/gu,
    '',
  );
  return remaining.length >= 2;
}

function collectPlainText(node: Node, out: string[]): void {
  if (node.nodeType === Node.TEXT_NODE) {
    out.push(node.textContent ?? '');
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;

  const elem = node as HTMLElement;
  if (elem.matches(SKIP_ELEMENT_SELECTOR)) return;

  if (elem.tagName === 'BR') {
    out.push('\n');
    return;
  }

  const children = elem.childNodes;
  for (let i = 0; i < children.length; i++) {
    collectPlainText(children[i], out);
  }
}

function isUrlLikeAnchorText(visibleText: string, href: string): boolean {
  const trimmed = visibleText.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;

  // Direct match against our URL regex (with optional trailing punctuation)
  const stripped = trimmed
    .replace(createUrlRegex(), (m) => trimTrailingUrlPunctuation(m).trailing)
    .replace(/[\p{P}\p{S}\s]/gu, '');
  if (stripped.length === 0) return true;

  // Fallback for truncated domains with uncommon TLDs rendered inside <a href="https://...">
  if (/^https?:\/\//i.test(href)) {
    try {
      const host = new URL(href).hostname.toLowerCase().replace(/^www\./, '');
      const visibleLower = trimmed.toLowerCase().replace(/^https?:\/\//i, '').replace(/^www\./, '');
      if (
        (trimmed.includes('/') || trimmed.endsWith('…')) &&
        (visibleLower.startsWith(host) || host.startsWith(visibleLower.replace(/…$/, '')))
      ) {
        return true;
      }
    } catch {
      // ignore invalid href
    }
  }

  return false;
}

export function extractStructuredText(el: HTMLElement): ExtractedContent {
  const rawParts: string[] = [];
  const maskedParts: string[] = [];
  const domLinks: string[] = [];

  function walk(node: Node): void {
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = node.textContent ?? '';
      rawParts.push(txt);
      maskedParts.push(txt);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;

    const elem = node as HTMLElement;
    if (elem.matches(SKIP_ELEMENT_SELECTOR)) return;

    if (elem.tagName === 'BR') {
      rawParts.push('\n');
      maskedParts.push('\n');
      return;
    }

    if (elem.tagName === 'A') {
      const href = elem.getAttribute('href') ?? '';
      if (href) {
        const anchorParts: string[] = [];
        collectPlainText(elem, anchorParts);
        const visibleText = normalizeTextRuns(anchorParts.join(''));
        if (visibleText && isUrlLikeAnchorText(visibleText, href)) {
          const idx = domLinks.length;
          domLinks.push(visibleText);
          rawParts.push(visibleText);
          maskedParts.push(`${DOM_LINK_PREFIX}${idx}${DOM_LINK_SUFFIX}`);
          return;
        }
      }
    }

    const children = elem.childNodes;
    for (let i = 0; i < children.length; i++) {
      walk(children[i]);
    }

    const display = elem.tagName;
    if (display === 'P' || display === 'DIV' || display === 'LI') {
      const lastRaw = rawParts[rawParts.length - 1];
      if (!lastRaw || !lastRaw.endsWith('\n')) {
        rawParts.push('\n');
      }
      const lastMasked = maskedParts[maskedParts.length - 1];
      if (!lastMasked || !lastMasked.endsWith('\n')) {
        maskedParts.push('\n');
      }
    }
  }

  walk(el);

  return {
    rawText: normalizeTextRuns(rawParts.join('')),
    maskedText: normalizeTextRuns(maskedParts.join('')),
    domLinks,
  };
}

export function extractCleanText(el: HTMLElement): string {
  return extractStructuredText(el).rawText;
}

export function prepareTextForTranslation(text: string, filterUrls: boolean): string {
  return prepareTranslationPayload(text, filterUrls).queryText;
}

export function prepareTranslationPayload(
  input: string | ExtractedContent,
  filterUrls: boolean,
): PreparedTranslation {
  const rawText = typeof input === 'string' ? input.trim() : input.rawText.trim();
  if (!rawText) {
    return { queryText: '', leadingPrefix: '', trailingSuffix: '', placeholders: [] };
  }

  if (!filterUrls) {
    return { queryText: rawText, leadingPrefix: '', trailingSuffix: '', placeholders: [] };
  }

  const domLinks = typeof input === 'string' ? [] : input.domLinks;
  let working = typeof input === 'string' ? rawText : input.maskedText;
  const tokens: string[] = [];

  const pushToken = (value: string): string => {
    const id = tokens.length;
    tokens.push(value);
    return `${TOKEN_PREFIX}${id}${TOKEN_SUFFIX}`;
  };

  // 1. Protect DOM-aware <a> links
  if (domLinks.length > 0) {
    working = working.replace(DOM_LINK_REGEX, (_, idxStr: string) => {
      const val = domLinks[Number(idxStr)] ?? '';
      return val ? pushToken(val) : '';
    });
  }

  // 2. Protect full & bare URLs (preserving trailing sentence punctuation outside the token)
  working = working.replace(createUrlRegex(), (match) => {
    const { url, trailing } = trimTrailingUrlPunctuation(match);
    if (!url) return match;
    return `${pushToken(url)}${trailing}`;
  });

  // 3. Protect standalone hex wallet / contract addresses
  working = working.replace(HEX_ADDR_PROTECT_REGEX, (match) => pushToken(match));

  const expandInternalTokens = (segment: string): string =>
    segment.replace(TOKEN_REGEX, (_, idStr: string) => tokens[Number(idStr)] ?? '');

  // If the entire text contains no translatable natural language after stripping protected items
  const candidateRemaining = working.replace(TOKEN_REGEX, ' ');
  if (!hasTranslatableLetters(candidateRemaining)) {
    return { queryText: '', leadingPrefix: '', trailingSuffix: '', placeholders: [] };
  }

  // Peel leading protected tokens + connecting whitespace/separators
  let leadingPrefix = '';
  const leadMatch = /^(\s*(?:\uE002T\d+\uE003)+(?:[\s,;:|\-–—]*))/.exec(working);
  if (leadMatch) {
    leadingPrefix = expandInternalTokens(leadMatch[1]);
    working = working.slice(leadMatch[1].length);
  }

  // Peel trailing protected tokens + trailing punctuation
  let trailingSuffix = '';
  const trailMatch = /((?:\s+|^)(?:\uE002T\d+\uE003)+[.,!?;:'"”’\]}>]*\s*)$/.exec(working);
  if (trailMatch) {
    trailingSuffix = expandInternalTokens(trailMatch[1]);
    working = working.slice(0, working.length - trailMatch[1].length);
  }

  // Convert remaining mid-sentence tokens into engine-resilient placeholders XURL{n}X
  const placeholders: string[] = [];
  const queryText = working
    .replace(TOKEN_REGEX, (_, idStr: string) => {
      const value = tokens[Number(idStr)] ?? '';
      if (!value) return '';
      const phIndex = placeholders.length;
      placeholders.push(value);
      return `XURL${phIndex}X`;
    })
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim();

  if (!queryText || !hasTranslatableLetters(queryText.replace(/XURL\d+X/g, ' '))) {
    return { queryText: '', leadingPrefix: '', trailingSuffix: '', placeholders: [] };
  }

  return {
    queryText,
    leadingPrefix,
    trailingSuffix,
    placeholders,
  };
}

function normalizeDigits(digitStr: string): number {
  const ascii = digitStr.replace(/[０-９]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
  );
  return Number(ascii);
}

export function restoreTranslatedText(
  translated: string,
  prepared: PreparedTranslation,
): string {
  let body = translated.trim();
  const { leadingPrefix, trailingSuffix, placeholders } = prepared;

  if (placeholders.length > 0) {
    const restored = new Set<number>();

    // Pass 1: exact or whitespace/case-drifted XURL{n}X
    body = body.replace(/X\s*U\s*R\s*L\s*([0-9０-９]+)\s*X/gi, (_m, digits: string) => {
      const idx = normalizeDigits(digits);
      if (idx >= 0 && idx < placeholders.length) {
        restored.add(idx);
        return placeholders[idx];
      }
      return '';
    });

    // Pass 2: trailing X dropped by translation engine
    if (restored.size < placeholders.length) {
      body = body.replace(/X\s*U\s*R\s*L\s*([0-9０-９]+)\b/gi, (_m, digits: string) => {
        const idx = normalizeDigits(digits);
        if (idx >= 0 && idx < placeholders.length && !restored.has(idx)) {
          restored.add(idx);
          return placeholders[idx];
        }
        return '';
      });
    }

    // Pass 3: scrub any broken placeholder fragment so XURL never leaks to the UI
    body = body.replace(/X\s*U\s*R\s*L\s*[0-9０-９]*\s*X?/gi, '');

    // Ensure any placeholder completely omitted by an engine is preserved rather than lost
    for (let i = 0; i < placeholders.length; i++) {
      if (!restored.has(i)) {
        body = body ? `${body} ${placeholders[i]}` : placeholders[i];
      }
    }
  }

  body = body.replace(/[ \t]{2,}/g, ' ').trim();
  return `${leadingPrefix}${body}${trailingSuffix}`.trim();
}

function detectChineseVariant(text: string): 'simplified' | 'traditional' | 'neutral' | null {
  const hanCount = (text.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) ?? []).length;
  const kanaCount = (text.match(/[\u3040-\u309f\u30a0-\u30ff]/g) ?? []).length;
  const hangulCount = (text.match(/[\uac00-\ud7af\u1100-\u11ff]/g) ?? []).length;
  const cyrillicCount = (text.match(/[\u0400-\u04ff]/g) ?? []).length;
  const latinCount = (text.match(/[A-Za-zÀ-ÖØ-öø-ÿ]/g) ?? []).length;

  const totalLetters = hanCount + kanaCount + hangulCount + cyrillicCount + latinCount;
  if (totalLetters === 0) return null;

  // Japanese uses Kana alongside Kanji -> never treat as Chinese
  if (kanaCount >= 2) return null;
  if (hanCount < 2 || hanCount / totalLetters < 0.45) return null;

  const hasTrad = TRADITIONAL_MARKERS.test(text);
  const hasSimp = SIMPLIFIED_MARKERS.test(text);
  if (hasTrad && !hasSimp) return 'traditional';
  if (hasSimp && !hasTrad) return 'simplified';
  return 'neutral';
}

function isAlreadyTargetLanguage(text: string, targetLang: TargetLang): boolean {
  const hanCount = (text.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) ?? []).length;
  const kanaCount = (text.match(/[\u3040-\u309f\u30a0-\u30ff]/g) ?? []).length;
  const hangulCount = (text.match(/[\uac00-\ud7af\u1100-\u11ff]/g) ?? []).length;
  const cyrillicCount = (text.match(/[\u0400-\u04ff]/g) ?? []).length;
  const latinCount = (text.match(/[A-Za-zÀ-ÖØ-öø-ÿ]/g) ?? []).length;

  const totalLetters = hanCount + kanaCount + hangulCount + cyrillicCount + latinCount;
  if (totalLetters === 0) return true;

  switch (targetLang) {
    case 'zh-CN':
    case 'zh-TW': {
      if (kanaCount >= 2) return false;
      return hanCount >= 2 && hanCount / totalLetters >= 0.45;
    }
    case 'en': {
      return (
        latinCount >= 3 &&
        hanCount === 0 &&
        kanaCount === 0 &&
        hangulCount === 0 &&
        cyrillicCount === 0 &&
        latinCount / totalLetters >= 0.85
      );
    }
    case 'ja': {
      return kanaCount >= 2 && (kanaCount + hanCount) / totalLetters >= 0.6;
    }
    case 'ko': {
      return hangulCount >= 2 && hangulCount / totalLetters >= 0.4;
    }
    case 'ru': {
      return cyrillicCount >= 2 && cyrillicCount / totalLetters >= 0.5;
    }
    default:
      return false;
  }
}

function checkTextTranslatable(
  candidateText: string,
  targetLang: TargetLang,
  skipWords: Set<string>,
  options: FilterOptions,
): boolean {
  const trimmed = candidateText.trim();
  if (trimmed.length < 2) return false;

  const withoutUrls = options.filterUrls ? stripUrlsForCheck(trimmed) : trimmed;
  const stripped = withoutUrls.replace(/(^|\s)[@#][\w.-]+/g, ' ').trim();
  if (stripped.length < 2) return false;

  if (!hasTranslatableLetters(stripped)) return false;

  const normalizedToken = stripped.toLowerCase().replace(/[!?.~,;:'"()[\]]+$/g, '');
  if (!normalizedToken.includes(' ') && skipWords.has(normalizedToken)) {
    return false;
  }

  // Respect explicit Simplified / Traditional Chinese skip toggles
  const zhVariant = detectChineseVariant(stripped);
  if (zhVariant !== null) {
    if (zhVariant === 'simplified' && options.skipSimplifiedChinese) return false;
    if (zhVariant === 'traditional' && options.skipTraditionalChinese) return false;
    if (
      zhVariant === 'neutral' &&
      (targetLang === 'zh-CN' ? options.skipSimplifiedChinese : options.skipTraditionalChinese)
    ) {
      return false;
    }
    if (targetLang === 'zh-CN' || targetLang === 'zh-TW') {
      return true;
    }
  }

  if (isAlreadyTargetLanguage(stripped, targetLang)) {
    return false;
  }

  return true;
}

export function shouldTranslateExtracted(
  extracted: ExtractedContent,
  targetLang: TargetLang,
  skipWords: Set<string>,
  options: FilterOptions,
): boolean {
  const textToCheck = options.filterUrls ? extracted.maskedText : extracted.rawText;
  return checkTextTranslatable(textToCheck, targetLang, skipWords, options);
}

export function shouldTranslateText(
  text: string,
  targetLang: TargetLang,
  skipWords: Set<string>,
  options: FilterOptions = {
    skipSimplifiedChinese: true,
    skipTraditionalChinese: true,
    filterUrls: true,
  },
): boolean {
  return checkTextTranslatable(text, targetLang, skipWords, options);
}

export const MAX_SELECTION_CHARS = 2000;

/**
 * Validates selected text for popup translation:
 * skips empty/whitespace, over-limit text, pure numbers/symbols/emojis, and pure URLs.
 */
export function isValidSelectionText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > MAX_SELECTION_CHARS) return false;

  const withoutUrls = stripUrlsForCheck(trimmed).trim();
  if (!withoutUrls) return false;

  const remaining = withoutUrls.replace(
    /[\p{Extended_Pictographic}\p{Emoji_Component}\p{P}\p{S}\p{N}\s]/gu,
    '',
  );
  return /\p{L}/u.test(remaining);
}

/**
 * Smart bidirectional Chinese <-> English resolution for selection translation:
 * if global target language is Chinese (zh-CN/zh-TW) and selected text is predominantly Chinese,
 * temporarily flip target language to English ('en').
 */
export function resolveSelectionTargetLang(
  text: string,
  globalTargetLang: TargetLang,
): TargetLang {
  if (globalTargetLang !== 'zh-CN' && globalTargetLang !== 'zh-TW') {
    return globalTargetLang;
  }

  const hanCount = (text.match(/[\u4e00-\u9fff\u3400-\u34bf]/g) ?? []).length;
  const kanaCount = (text.match(/[\u3040-\u309f\u30a0-\u30ff]/g) ?? []).length;
  const hangulCount = (text.match(/[\uac00-\ud7af\u1100-\u11ff]/g) ?? []).length;
  const cyrillicCount = (text.match(/[\u0400-\u04ff]/g) ?? []).length;
  const latinCount = (text.match(/[A-Za-zÀ-ÖØ-öø-ÿ]/g) ?? []).length;

  const totalLetters = hanCount + kanaCount + hangulCount + cyrillicCount + latinCount;
  if (totalLetters === 0) return globalTargetLang;

  // Exclude Japanese (Kana + Kanji)
  if (kanaCount >= 2 || (kanaCount >= 1 && hanCount <= kanaCount * 2)) {
    return globalTargetLang;
  }

  if (hanCount >= 1 && hanCount / totalLetters >= 0.45) {
    return 'en';
  }

  return globalTargetLang;
}

/**
 * Detects whether selected text is a single English word (allowing hyphens/apostrophes)
 * or a short common English phrase (up to 3 words) suitable for dictionary/phonetic lookup.
 */
export function isDictionaryCandidate(text: string): boolean {
  const compact = text.replace(/\s+/g, ' ').trim();
  if (!compact || compact.length > 40) return false;
  const letterCount = (compact.match(/[A-Za-z]/g) ?? []).length;
  if (letterCount < 2) return false;
  return /^[A-Za-z]+(?:[-'][A-Za-z]+)*(?:\s+[A-Za-z]+(?:[-'][A-Za-z]+)*){0,2}$/.test(compact);
}
