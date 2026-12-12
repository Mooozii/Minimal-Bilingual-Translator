import type { SiteRule } from '../shared/types';

export const xRule: SiteRule = {
  id: 'x',
  name: 'X / Twitter',
  hosts: ['x.com', 'twitter.com'],
  observeRoots: ['body'],
  selectors: [
    '[data-testid="tweetText"]',
    '[data-testid="birdwatch-pivot"]',
    'article div[lang][dir="auto"]',
    'article span[lang][dir="auto"]',
    'article p[lang][dir="auto"]',
    'main div[lang][dir="auto"]',
  ],
  excludeSelectors: [
    '[data-testid="User-Name"]',
    'nav',
    'aside',
    'time',
    'code',
    'pre',
    'button',
    'form',
    'textarea',
    'input',
    '[contenteditable="true"]',
  ],
  builtin: true,
};
