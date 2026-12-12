import type { SiteRule } from '../shared/types';

export const discordRule: SiteRule = {
  id: 'discord',
  name: 'Discord',
  hosts: ['discord.com', 'ptb.discord.com', 'canary.discord.com'],
  observeRoots: ['#app-mount', 'main[class*="chatContent"]', 'body'],
  selectors: ['div[id^="message-content-"]', '[class*="embedDescription_"]'],
  excludeSelectors: [
    'pre',
    'code',
    '[class*="repliedTextPreview_"]',
    '[class*="timestamp_"]',
    '[class*="edited_"]',
    '[contenteditable="true"]',
  ],
  builtin: true,
};
