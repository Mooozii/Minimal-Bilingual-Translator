import { ENGINE_LABELS, ENGINE_SHORT_LABELS } from '../shared/constants';
import { alignParagraphNewlines } from '../shared/format';
import type { EngineId, ExtensionSettings } from '../shared/types';
import { scheduleDomWrite } from './rafQueue';

export const OWN_ATTR = 'data-mt-own';

export function applyDisplaySettings(settings: ExtensionSettings): void {
  const root = document.documentElement;
  if (!root) return;

  if (settings.fontSizeMode === 'custom') {
    const px = `${settings.customFontSizePx}px`;
    root.style.setProperty('--mt-font-size', px);
    root.style.setProperty('--mt-font-size-resolved', px);
  } else {
    root.style.setProperty('--mt-font-size', '1em');
    root.style.removeProperty('--mt-font-size-resolved');
  }

  if (settings.fontColorMode === 'custom') {
    root.style.setProperty('--mt-color', settings.customFontColor || '#2563eb');
    root.style.setProperty('--mt-opacity', '1');
  } else if (settings.fontColorMode === 'muted') {
    root.style.setProperty('--mt-color', 'inherit');
    root.style.setProperty('--mt-opacity', '0.78');
  } else {
    // Match original source color & crispness
    root.style.setProperty('--mt-color', 'inherit');
    root.style.setProperty('--mt-opacity', '1');
  }

  root.classList.toggle('mt-hide-meta', !settings.showEngineBadge);
  root.classList.toggle('mt-hide-fullscreen', settings.hideInFullscreen);
  root.classList.toggle('mt-click-collapse', settings.clickToToggleCollapse);

  scheduleDomWrite(() => {
    if (!settings.clickToToggleCollapse) {
      const collapsed = document.querySelectorAll('.mt-trans.mt-collapsed');
      for (let i = 0; i < collapsed.length; i++) {
        collapsed[i].classList.remove('mt-collapsed');
      }
    }

    const boxes = document.querySelectorAll<HTMLElement>('.mt-trans:not(.mt-loading)');
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      if (box.classList.contains('mt-replace-clickable')) continue;
      const baseTitle = box.getAttribute('data-mt-base-title');
      if (!baseTitle) continue;
      box.title = settings.clickToToggleCollapse
        ? `${baseTitle}（点击收起/展开）`
        : baseTitle;
    }
  });
}

function findOwnChild(host: HTMLElement, className?: string): HTMLElement | null {
  const children = host.children;
  for (let i = children.length - 1; i >= 0; i--) {
    const child = children[i] as HTMLElement;
    if (child.getAttribute(OWN_ATTR) === '1') {
      if (!className || child.classList.contains(className)) {
        return child;
      }
    }
  }
  return null;
}

function removeOwnChildrenSync(host: HTMLElement): void {
  host.classList.remove('mt-host-replaced');
  host.style.removeProperty('--mt-orig-size');
  const children = Array.from(host.children);
  for (const child of children) {
    if (child.getAttribute(OWN_ATTR) === '1') {
      child.remove();
    }
  }
}

export function removeOwnChildren(host: HTMLElement): void {
  scheduleDomWrite(() => {
    if (!host.isConnected) return;
    removeOwnChildrenSync(host);
  });
}

function computeLineHeightRatio(cs: CSSStyleDeclaration): string {
  const fs = parseFloat(cs.fontSize);
  if (cs.lineHeight && cs.lineHeight !== 'normal' && Number.isFinite(fs) && fs > 0) {
    const lh = parseFloat(cs.lineHeight);
    if (Number.isFinite(lh) && lh > 0) {
      const ratio = Math.min(1.8, Math.max(1.2, lh / fs));
      return ratio.toFixed(3);
    }
  }
  return '1.4';
}

export function renderLoading(host: HTMLElement): void {
  scheduleDomWrite(() => {
    if (!host.isConnected) return;
    removeOwnChildrenSync(host);
    const el = document.createElement('span');
    el.setAttribute(OWN_ATTR, '1');
    el.setAttribute('translate', 'no');
    el.className = 'mt-trans mt-loading';
    el.textContent = '译文加载中…';
    host.appendChild(el);
  });
}

export function renderTranslation(
  host: HTMLElement,
  translatedText: string,
  meta: {
    usedEngine: EngineId;
    degraded?: boolean;
    fromCache?: boolean;
    replaceMode?: boolean;
    sourceText?: string;
  },
): void {
  const displayText = alignParagraphNewlines(translatedText, meta.sourceText);

  scheduleDomWrite(() => {
    if (!host.isConnected) return;
    const cs = getComputedStyle(host);
    const origFontSize = cs.fontSize || '15px';
    const lineHeightRatio = computeLineHeightRatio(cs);
    removeOwnChildrenSync(host);

    if (meta.replaceMode) {
      host.style.setProperty('--mt-orig-size', origFontSize);
      host.classList.add('mt-host-replaced');
    }

    const box = document.createElement('span');
    box.setAttribute(OWN_ATTR, '1');
    box.setAttribute('translate', 'no');
    box.className = meta.replaceMode ? 'mt-trans mt-replace-clickable' : 'mt-trans';
    box.style.setProperty('--mt-line-height', lineHeightRatio);

    const hints: string[] = [ENGINE_LABELS[meta.usedEngine]];
    if (meta.degraded) hints.push('自动降级');
    if (meta.fromCache) hints.push('本地缓存');
    const baseHint = hints.join(' · ');
    box.setAttribute('data-mt-base-title', baseHint);

    if (meta.replaceMode) {
      box.title = `${baseHint}（点击显示/隐藏原文）`;
    } else if (document.documentElement.classList.contains('mt-click-collapse')) {
      box.title = `${baseHint}（点击收起/展开）`;
    } else {
      box.title = baseHint;
    }

    const textNode = document.createElement('span');
    textNode.className = 'mt-text';
    textNode.textContent = displayText;

    const pill = document.createElement('span');
    pill.className = 'mt-collapsed-pill';
    pill.textContent = '译';

    const badge = document.createElement('span');
    badge.className = 'mt-meta';
    badge.textContent = meta.degraded
      ? `${ENGINE_SHORT_LABELS[meta.usedEngine]}*`
      : ENGINE_SHORT_LABELS[meta.usedEngine];

    box.append(textNode, pill, badge);

    box.addEventListener('click', (e) => {
      const selection = window.getSelection();
      if (selection && selection.toString().length > 0) return;

      if (meta.replaceMode) {
        e.stopPropagation();
        host.classList.toggle('mt-host-replaced');
        return;
      }

      if (!document.documentElement.classList.contains('mt-click-collapse')) {
        return;
      }
      e.stopPropagation();
      box.classList.toggle('mt-collapsed');
    });

    host.appendChild(box);
  });
}

export function renderError(
  host: HTMLElement,
  errorMsg: string,
  onRetry: () => void,
): void {
  scheduleDomWrite(() => {
    if (!host.isConnected) return;
    removeOwnChildrenSync(host);

    const box = document.createElement('span');
    box.setAttribute(OWN_ATTR, '1');
    box.setAttribute('translate', 'no');
    box.className = 'mt-error';
    box.title = errorMsg;

    const label = document.createElement('span');
    label.textContent = '翻译失败';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mt-retry-btn';
    btn.textContent = '重试';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      onRetry();
    });

    box.append(label, btn);
    host.appendChild(box);
  });
}

export function renderManualTrigger(host: HTMLElement, onClick: () => void): void {
  scheduleDomWrite(() => {
    if (!host.isConnected) return;
    if (findOwnChild(host)) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute(OWN_ATTR, '1');
    btn.setAttribute('translate', 'no');
    btn.className = 'mt-trigger';
    btn.textContent = '译';
    btn.title = '点击翻译';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      onClick();
    });

    host.appendChild(btn);
  });
}

export function clearAllInjected(root: ParentNode = document): void {
  scheduleDomWrite(() => {
    const replaced = root.querySelectorAll('.mt-host-replaced');
    for (let i = 0; i < replaced.length; i++) {
      const host = replaced[i] as HTMLElement;
      host.classList.remove('mt-host-replaced');
      host.style.removeProperty('--mt-orig-size');
    }

    const nodes = root.querySelectorAll(`[${OWN_ATTR}="1"]`);
    for (let i = 0; i < nodes.length; i++) {
      nodes[i].remove();
    }
  });
}
