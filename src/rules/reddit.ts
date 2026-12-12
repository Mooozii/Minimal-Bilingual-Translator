import type { SiteRule } from '../shared/types';

export const redditRule: SiteRule = {
  id: 'reddit',
  name: 'Reddit',
  hosts: ['reddit.com'],
  observeRoots: ['main', '#main-content', 'shreddit-app', 'body'],
  selectors: [
    'h1[slot="title"]',
    '[slot="text-body"] p',
    '[slot="comment"] p',
    '[data-testid="post-title"]',
    '.md p',
  ],
  excludeSelectors: [
    'pre',
    'code',
    'nav',
    'header',
    'footer',
    '[contenteditable="true"]',
    'shreddit-composer',
  ],
  builtin: true,
};
