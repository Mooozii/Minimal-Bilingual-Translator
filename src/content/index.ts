import { browser } from 'wxt/browser';
import type { ContentRequest } from '../shared/messages';
import { ScrollTranslatorController } from './controller';

export function startContentScript(): void {
  const controller = new ScrollTranslatorController();
  void controller.init();

  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes.mt_settings_v1) {
      void controller.reloadSettings();
    }
  });

  browser.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
    const message = rawMessage as ContentRequest | undefined;
    if (!message || typeof message.type !== 'string') return false;

    switch (message.type) {
      case 'GET_PAGE_STATE':
        sendResponse(controller.getPageState());
        return false;
      case 'TRANSLATE_PAGE':
        controller.translateCurrentPage();
        sendResponse({ ok: true });
        return false;
      case 'CLEAR_PAGE':
        controller.clearPage();
        sendResponse({ ok: true });
        return false;
      case 'APPLY_SETTINGS':
        void controller.reloadSettings().then(() => sendResponse({ ok: true }));
        return true;
      default:
        return false;
    }
  });
}
