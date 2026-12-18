import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: {
    name: '简译 · 网页自动双语翻译',
    description: '纯免费免Key、极简低占用自动滚动网页双语对照翻译扩展',
    version: '1.1.0',
    permissions: ['storage', 'declarativeNetRequest', 'activeTab', 'offscreen'],
    host_permissions: [
      'https://translate.googleapis.com/*',
      'https://clients5.google.com/*',
      'https://translate.google.com/*',
      'https://edge.microsoft.com/*',
      'https://api-edge.cognitive.microsofttranslator.com/*',
      'https://www.bing.com/*',
      'https://cn.bing.com/*',
      'https://dict.youdao.com/*',
    ],
    declarative_net_request: {
      rule_resources: [
        {
          id: 'translator_headers',
          enabled: true,
          path: 'dnr-rules.json',
        },
      ],
    },
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
    action: {
      default_icon: {
        16: 'icon/16.png',
        32: 'icon/32.png',
        48: 'icon/48.png',
        128: 'icon/128.png',
      },
      default_title: '简译 · 网页自动双语翻译',
    },
  },
});
