import type { CustomSiteRule, ExtensionSettings, SiteRule } from '../shared/types';
import { discordRule } from './discord';
import { facebookRule } from './facebook';
import { githubRule } from './github';
import { instagramRule } from './instagram';
import { redditRule } from './reddit';
import { tiktokRule } from './tiktok';
import { xRule } from './x';
import { youtubeRule } from './youtube';

export const BUILTIN_RULES: SiteRule[] = [
  xRule,
  discordRule,
  redditRule,
  youtubeRule,
  githubRule,
  instagramRule,
  tiktokRule,
  facebookRule,
];

function matchHost(hostname: string, pattern: string): boolean {
  const host = hostname.toLowerCase();
  const target = pattern.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
  if (!target) return false;
  return host === target || host.endsWith(`.${target}`);
}

function toSiteRule(custom: CustomSiteRule): SiteRule {
  const selectors = custom.selector
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const excludeSelectors = (custom.excludeSelector ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    id: `custom:${custom.id}`,
    name: custom.name || custom.host,
    hosts: [custom.host],
    observeRoots: ['main', 'body'],
    selectors,
    excludeSelectors: ['pre', 'code', '[contenteditable="true"]', ...excludeSelectors],
    builtin: false,
  };
}

export function matchSiteRule(
  hostname: string,
  pathname: string,
  settings: ExtensionSettings,
): SiteRule | null {
  for (const custom of settings.customRules) {
    if (!custom.enabled) continue;
    if (matchHost(hostname, custom.host)) {
      const rule = toSiteRule(custom);
      if (rule.selectors.length > 0) return rule;
    }
  }

  for (const rule of BUILTIN_RULES) {
    if (settings.disabledBuiltinRules.includes(rule.id)) continue;
    const hostMatched = rule.hosts.some((h) => matchHost(hostname, h));
    if (!hostMatched) continue;
    if (rule.pathPattern) {
      const re = new RegExp(rule.pathPattern);
      if (!re.test(pathname)) continue;
    }
    return rule;
  }

  return null;
}
