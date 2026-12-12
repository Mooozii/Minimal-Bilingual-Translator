import type { SiteRule } from '../shared/types';

export const youtubeRule: SiteRule = {
  id: 'youtube',
  name: 'YouTube',
  hosts: ['youtube.com'],
  observeRoots: ['#comments', '#description-inline-expander', 'ytd-watch-flexy', 'ytd-app'],
  selectors: [
    'ytd-comment-view-model #content-text',
    'ytd-comment-renderer #content-text',
    '#description-inline-expander yt-attributed-string',
    '#description-inner #attributed-snippet-text',
  ],
  excludeSelectors: [
    'pre',
    'code',
    '#author-text',
    '#published-time-text',
    '[contenteditable="true"]',
  ],
  builtin: true,
};
