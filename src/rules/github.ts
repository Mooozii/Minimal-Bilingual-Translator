import type { SiteRule } from '../shared/types';

export const githubRule: SiteRule = {
  id: 'github',
  name: 'GitHub',
  hosts: ['github.com'],
  pathPattern: '^/[^/]+/[^/]+/(issues|pull|discussions)',
  observeRoots: ['#repo-content-turbo-frame', '#repo-content-pjax-container', 'main', 'body'],
  selectors: [
    '.js-issue-title',
    '[data-testid="issue-title"]',
    '.markdown-body p',
    '.markdown-body li',
    '.markdown-body blockquote',
    '.markdown-body h1',
    '.markdown-body h2',
    '.markdown-body h3',
    '.markdown-body h4',
  ],
  excludeSelectors: [
    'pre',
    'code',
    '.highlight',
    '.blob-code',
    'nav',
    'header',
    'footer',
    'form',
    'textarea',
    '[contenteditable="true"]',
  ],
  builtin: true,
};
