import { browser } from 'wxt/browser';
import type { ContentRequest } from '../shared/messages';
import { ScrollTranslatorController } from './controller';
import { SelectionTranslator } from './selection';

export function startContentScript(): void {
  const controller = new ScrollTranslatorController();
  const selectionTranslator = new SelectionTranslator();
  void controller.init();
  void selectionTranslator.init();

  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes.mt_settings_v1) {
      void controller.reloadSettings();
      void selectionTranslator.reloadSettings();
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
        void Promise.all([
          controller.reloadSettings(),
          selectionTranslator.reloadSettings(),
        ]).then(() => sendResponse({ ok: true }));
        return true;
      case 'TTS_STATE_UPDATE':
        selectionTranslator.handleTtsStateUpdate(message.playbackId, message.state);
        sendResponse({ ok: true });
        return false;
      default:
        return false;
    }
  });
}
