import { extractGenericElements } from '../rules/generic';
import { matchSiteRule } from '../rules';
import { sendBackgroundMessage, type TranslateResponse } from '../shared/messages';
import { getEffectiveSiteMode, getSettings } from '../shared/storage';
import type { ExtensionSettings, PageState, SiteMode, SiteRule } from '../shared/types';
import {
  extractStructuredText,
  prepareTranslationPayload,
  restoreTranslatedText,
  shouldTranslateExtracted,
  type FilterOptions,
} from './filter';
import {
  applyDisplaySettings,
  clearAllInjected,
  OWN_ATTR,
  removeOwnChildren,
  renderError,
  renderLoading,
  renderManualTrigger,
  renderTranslation,
} from './injector';
import { SELECTION_HOST_ATTR } from './selection';
import { watchSpaNavigation } from './spa';

type NodeStatus = 'idle' | 'loading' | 'done' | 'error' | 'manual_ready';

interface NodeRecord {
  status: NodeStatus;
  timerId: number | null;
  sourceText: string;
  generation: number;
}

const SHOW_MORE_SELECTOR = '[data-testid="tweet-text-show-more-link"]';
const X_SHOW_MORE_CANDIDATE_SELECTOR = `${SHOW_MORE_SELECTOR}, article button, article [role="button"]`;
const X_SHOW_MORE_LABEL_RE = /^(show more|显示更多|查看更多|顯示更多|もっと見る|더 보기)$/i;

export class ScrollTranslatorController {
  private settings: ExtensionSettings | null = null;
  private matchedRule: SiteRule | null = null;
  private effectiveMode: SiteMode = 'manual';
  private genericActive = false;
  private skipWords = new Set<string>();

  // Strictly WeakMap / WeakSet for zero DOM memory leaks on virtual-scroll sites
  private translatedSnapshots = new WeakMap<HTMLElement, string>();
  private nodeRecords = new WeakMap<HTMLElement, NodeRecord>();

  private io: IntersectionObserver | null = null;
  private mo: MutationObserver | null = null;
  private observedRoot: HTMLElement | null = null;
  private spaWatcher: ReturnType<typeof watchSpaNavigation> | null = null;
  private fullscreenHandler: (() => void) | null = null;
  private scanTimer: number | null = null;
  private rootRetryTimer: number | null = null;
  private rescanTimers: number[] = [];
  private pendingScanRoots: HTMLElement[] = [];
  private pendingMutationTargets = new Set<HTMLElement>();
  private translatedCount = 0;

  // X long-tweet auto-expand & click-expand watchers
  private showMoreIo: IntersectionObserver | null = null;
  private expandedShowMoreButtons = new WeakSet<HTMLElement>();
  private showMoreTimers = new WeakMap<HTMLElement, number>();
  private lastAutoExpandAt = 0;
  private xShowMoreClickHandler: ((e: MouseEvent) => void) | null = null;
  private showMoreCheckTimers: number[] = [];

  private getFilterOptions(): FilterOptions {
    return {
      skipSimplifiedChinese: this.settings?.skipSimplifiedChinese ?? true,
      skipTraditionalChinese: this.settings?.skipTraditionalChinese ?? true,
      filterUrls: this.settings?.filterUrls ?? true,
    };
  }

  async init(): Promise<void> {
    this.destroy();
    this.settings = await getSettings();
    applyDisplaySettings(this.settings);

    this.skipWords = new Set(this.settings.skipWords.map((w) => w.toLowerCase()));
    this.matchedRule = matchSiteRule(location.hostname, location.pathname, this.settings);
    this.effectiveMode = getEffectiveSiteMode(
      this.settings,
      location.hostname,
      this.matchedRule !== null,
    );
    this.genericActive = false;

    this.setupFullscreenWatcher();
    this.spaWatcher = watchSpaNavigation(
      () => {
        void this.handleRouteChange();
      },
      () => {
        this.ensureObserverHealth();
      },
    );

    if (this.effectiveMode === 'disabled') {
      return;
    }

    if (this.matchedRule) {
      this.setupXShowMoreListeners();
      this.setupObservers();
      this.scanMatchedRoot();
    }
  }

  async reloadSettings(): Promise<void> {
    const prevSettings = this.settings;
    const nextSettings = await getSettings();

    const needsFullRescan =
      !prevSettings ||
      prevSettings.engine !== nextSettings.engine ||
      prevSettings.targetLang !== nextSettings.targetLang ||
      prevSettings.defaultMode !== nextSettings.defaultMode ||
      prevSettings.replaceMode !== nextSettings.replaceMode ||
      prevSettings.skipSimplifiedChinese !== nextSettings.skipSimplifiedChinese ||
      prevSettings.skipTraditionalChinese !== nextSettings.skipTraditionalChinese ||
      prevSettings.filterUrls !== nextSettings.filterUrls ||
      JSON.stringify(prevSettings.siteModes) !== JSON.stringify(nextSettings.siteModes) ||
      JSON.stringify(prevSettings.disabledBuiltinRules) !==
        JSON.stringify(nextSettings.disabledBuiltinRules) ||
      JSON.stringify(prevSettings.customRules) !== JSON.stringify(nextSettings.customRules);

    if (!needsFullRescan) {
      const expandChanged = prevSettings.autoExpandXLongTweet !== nextSettings.autoExpandXLongTweet;
      this.settings = nextSettings;
      applyDisplaySettings(nextSettings);

      if (expandChanged && this.matchedRule?.id === 'x') {
        if (nextSettings.autoExpandXLongTweet && this.effectiveMode === 'auto') {
          this.ensureShowMoreObserver();
          const root = this.resolveObserveRoot() ?? document.body;
          if (root) this.scanShowMoreButtons(root);
        } else {
          this.showMoreIo?.disconnect();
          this.showMoreIo = null;
        }
      }
      return;
    }

    this.clearPage();
    await this.init();
  }

  private setupFullscreenWatcher(): void {
    if (this.fullscreenHandler) return;
    this.fullscreenHandler = () => {
      document.documentElement.classList.toggle(
        'mt-in-fullscreen',
        Boolean(document.fullscreenElement),
      );
    };
    document.addEventListener('fullscreenchange', this.fullscreenHandler);
    this.fullscreenHandler();
  }

  private setupXShowMoreListeners(): void {
    if (this.matchedRule?.id !== 'x') return;
    if (this.xShowMoreClickHandler) return;

    this.xShowMoreClickHandler = (e: MouseEvent) => {
      const target = e.target as Element | null;
      const btn =
        this.safeClosest(target, SHOW_MORE_SELECTOR) ??
        this.safeClosest(target, 'article button, article [role="button"]');
      if (!btn || !this.isXShowMoreCandidate(btn)) return;
      const tweetScope =
        btn.closest<HTMLElement>('article[data-testid="tweet"], article') ?? btn.parentElement;
      if (tweetScope) {
        this.scheduleTweetTextRecheck(tweetScope);
      }
    };
    document.addEventListener('click', this.xShowMoreClickHandler, true);
  }

  private teardownXShowMoreListeners(): void {
    if (this.xShowMoreClickHandler) {
      document.removeEventListener('click', this.xShowMoreClickHandler, true);
      this.xShowMoreClickHandler = null;
    }
  }

  private isAutoExpandXEnabled(): boolean {
    return Boolean(
      this.matchedRule?.id === 'x' &&
        this.settings?.autoExpandXLongTweet &&
        this.effectiveMode === 'auto',
    );
  }

  private isShowMoreLabel(text: string | null | undefined): boolean {
    const trimmed = (text ?? '').trim();
    return trimmed.length > 0 && trimmed.length <= 20 && X_SHOW_MORE_LABEL_RE.test(trimmed);
  }

  private isXShowMoreCandidate(el: HTMLElement): boolean {
    if (this.safeMatches(el, SHOW_MORE_SELECTOR)) return true;
    const role = el.getAttribute('role');
    if (el.tagName !== 'BUTTON' && role !== 'button') return false;
    if (!el.closest('article')) return false;
    return this.isShowMoreLabel(el.textContent);
  }

  private isSafeInPlaceShowMoreButton(el: HTMLElement): boolean {
    if (!this.isXShowMoreCandidate(el)) return false;
    const role = el.getAttribute('role');
    if (el.tagName !== 'BUTTON' && role !== 'button') return false;
    if (el.tagName === 'A' || el.hasAttribute('href')) return false;
    if (el.closest('a[href]') || el.querySelector('a[href]')) return false;
    if (!el.isConnected || el.offsetParent === null) return false;
    return true;
  }

  private scheduleTweetTextRecheck(scope: HTMLElement): void {
    const selector =
      this.matchedRule?.selectors.join(', ') || '[data-testid="tweetText"], div[lang][dir="auto"]';
    for (const delay of [120, 400, 900]) {
      const id = window.setTimeout(() => {
        if (!scope.isConnected) return;
        const nodes = this.safeQueryAll(scope, selector);
        for (let i = 0; i < nodes.length; i++) {
          this.checkNodeTextChanged(nodes[i]);
        }
      }, delay);
      this.showMoreCheckTimers.push(id);
    }
  }

  private ensureShowMoreObserver(): void {
    if (this.showMoreIo || !this.isAutoExpandXEnabled()) return;

    this.showMoreIo = new IntersectionObserver(
      (entries) => {
        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i];
          const btn = entry.target as HTMLElement;
          if (!btn.isConnected) {
            this.showMoreIo?.unobserve(btn);
            continue;
          }

          if (!entry.isIntersecting) {
            const pendingTimer = this.showMoreTimers.get(btn);
            if (pendingTimer !== undefined) {
              window.clearTimeout(pendingTimer);
              this.showMoreTimers.delete(btn);
            }
            continue;
          }

          if (this.expandedShowMoreButtons.has(btn) || !this.isSafeInPlaceShowMoreButton(btn)) {
            this.showMoreIo?.unobserve(btn);
            continue;
          }

          if (this.showMoreTimers.has(btn)) continue;
          const delay = Math.max(180, this.lastAutoExpandAt + 240 - Date.now());
          const timerId = window.setTimeout(() => {
            this.showMoreTimers.delete(btn);
            if (!this.isAutoExpandXEnabled()) return;
            if (this.expandedShowMoreButtons.has(btn) || !this.isSafeInPlaceShowMoreButton(btn)) {
              this.showMoreIo?.unobserve(btn);
              return;
            }
            this.expandedShowMoreButtons.add(btn);
            this.showMoreIo?.unobserve(btn);
            this.lastAutoExpandAt = Date.now();

            const tweetScope =
              btn.closest<HTMLElement>('article[data-testid="tweet"], article') ??
              btn.parentElement;
            btn.click();
            if (tweetScope) {
              this.scheduleTweetTextRecheck(tweetScope);
            }
          }, delay);
          this.showMoreTimers.set(btn, timerId);
        }
      },
      {
        threshold: 0.1,
        rootMargin: '0px',
      },
    );
  }

  private scanShowMoreButtons(root: HTMLElement): void {
    if (!this.isAutoExpandXEnabled()) return;
    this.ensureShowMoreObserver();
    if (!this.showMoreIo) return;

    if (!this.expandedShowMoreButtons.has(root) && this.isSafeInPlaceShowMoreButton(root)) {
      this.showMoreIo.observe(root);
    }

    const buttons = this.safeQueryAll(root, X_SHOW_MORE_CANDIDATE_SELECTOR);
    for (let i = 0; i < buttons.length; i++) {
      const btn = buttons[i];
      if (!this.expandedShowMoreButtons.has(btn) && this.isSafeInPlaceShowMoreButton(btn)) {
        this.showMoreIo.observe(btn);
      }
    }
  }

  private ensureObserverHealth(): void {
    if (this.effectiveMode === 'disabled' || !this.matchedRule) return;
    if (!this.mo || !this.observedRoot || !this.observedRoot.isConnected) {
      this.disconnectDomObservers();
      this.setupXShowMoreListeners();
      this.setupObservers();
      this.scanMatchedRoot();
    }
  }

  private async handleRouteChange(): Promise<void> {
    // Keep spaWatcher & fullscreenHandler alive across SPA channel/route transitions!
    this.disconnectDomObservers();
    this.translatedSnapshots = new WeakMap<HTMLElement, string>();
    this.nodeRecords = new WeakMap<HTMLElement, NodeRecord>();
    this.translatedCount = 0;

    if (!this.settings) {
      this.settings = await getSettings();
    }
    applyDisplaySettings(this.settings);

    this.matchedRule = matchSiteRule(location.hostname, location.pathname, this.settings);
    this.effectiveMode = getEffectiveSiteMode(
      this.settings,
      location.hostname,
      this.matchedRule !== null,
    );
    this.genericActive = false;

    if (this.matchedRule?.id !== 'x') {
      this.teardownXShowMoreListeners();
    } else {
      this.setupXShowMoreListeners();
    }

    if (this.effectiveMode === 'disabled') return;
    if (this.matchedRule) {
      this.setupObservers();
      this.scanMatchedRoot();
      // Staggered rescans catch async virtual-list mounts (e.g. Discord channel switch)
      for (const delay of [150, 550, 1400]) {
        const id = window.setTimeout(() => {
          this.ensureObserverHealth();
          this.scanMatchedRoot();
        }, delay);
        this.rescanTimers.push(id);
      }
    }
  }

  translateCurrentPage(): void {
    if (!this.settings) return;
    if (this.effectiveMode === 'disabled') return;

    this.ensureIntersectionObserver();
    if (this.matchedRule) {
      this.effectiveMode = 'auto';
      if (!this.mo) this.setupObservers();
      this.scanMatchedRoot(true);
      return;
    }

    this.genericActive = true;
    const candidates = extractGenericElements(document);
    for (const el of candidates) {
      this.registerCandidate(el, true);
    }
  }

  clearPage(): void {
    this.destroy();
    this.translatedSnapshots = new WeakMap<HTMLElement, string>();
    this.nodeRecords = new WeakMap<HTMLElement, NodeRecord>();
    this.translatedCount = 0;
    this.genericActive = false;
    clearAllInjected(document);
  }

  getPageState(): PageState {
    return {
      hostname: location.hostname,
      matchedRuleName: this.matchedRule?.name ?? null,
      effectiveMode: this.effectiveMode,
      translatedCount: this.translatedCount,
      genericActive: this.genericActive,
    };
  }

  private disconnectDomObservers(): void {
    if (this.scanTimer !== null) {
      window.clearTimeout(this.scanTimer);
      this.scanTimer = null;
    }
    if (this.rootRetryTimer !== null) {
      window.clearTimeout(this.rootRetryTimer);
      this.rootRetryTimer = null;
    }
    for (const id of this.rescanTimers) {
      window.clearTimeout(id);
    }
    this.rescanTimers = [];
    for (const id of this.showMoreCheckTimers) {
      window.clearTimeout(id);
    }
    this.showMoreCheckTimers = [];
    this.pendingScanRoots = [];
    this.pendingMutationTargets.clear();
    this.io?.disconnect();
    this.io = null;
    this.showMoreIo?.disconnect();
    this.showMoreIo = null;
    this.mo?.disconnect();
    this.mo = null;
    this.observedRoot = null;
  }

  private destroy(): void {
    this.disconnectDomObservers();
    this.teardownXShowMoreListeners();
    this.spaWatcher?.destroy();
    this.spaWatcher = null;
    if (this.fullscreenHandler) {
      document.removeEventListener('fullscreenchange', this.fullscreenHandler);
      this.fullscreenHandler = null;
    }
  }

  private ensureIntersectionObserver(): void {
    if (this.io) return;

    this.io = new IntersectionObserver(
      (entries) => {
        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i];
          const el = entry.target as HTMLElement;
          if (!el.isConnected) {
            this.io?.unobserve(el);
            continue;
          }

          const rec = this.nodeRecords.get(el);
          if (!rec) continue;

          if (entry.isIntersecting) {
            this.onEnterViewport(el, rec);
          } else {
            this.onLeaveViewport(rec);
          }
        }
      },
      {
        threshold: 0.01,
        rootMargin: '80px 0px',
      },
    );
  }

  private setupObservers(): void {
    this.ensureIntersectionObserver();
    if (this.isAutoExpandXEnabled()) {
      this.ensureShowMoreObserver();
    }
    this.attachMutationObserver(0);
  }

  private resolveObserveRoot(): HTMLElement | null {
    if (this.matchedRule) {
      for (const sel of this.matchedRule.observeRoots) {
        const found = document.querySelector<HTMLElement>(sel);
        if (found) return found;
      }
    }
    return document.body;
  }

  private isOwnNode(node: Node): boolean {
    const el = node instanceof HTMLElement ? node : node.parentElement;
    if (!el) return false;
    return (
      el.getAttribute(OWN_ATTR) === '1' ||
      el.getAttribute(SELECTION_HOST_ATTR) === '1' ||
      Boolean(el.closest(`[${OWN_ATTR}="1"], [${SELECTION_HOST_ATTR}="1"]`))
    );
  }

  private attachMutationObserver(attempt: number): void {
    const root = this.resolveObserveRoot();
    if (!root) {
      if (attempt < 10) {
        this.rootRetryTimer = window.setTimeout(() => this.attachMutationObserver(attempt + 1), 300);
      }
      return;
    }

    const wantsSpecificRoot = Boolean(
      this.matchedRule?.observeRoots.some((sel) => sel !== 'body'),
    );
    const isSpecificRoot =
      this.matchedRule &&
      this.matchedRule.observeRoots.some((sel) => sel !== 'body' && this.safeMatches(root, sel));

    if (wantsSpecificRoot && !isSpecificRoot && attempt < 6) {
      this.rootRetryTimer = window.setTimeout(() => {
        const better = this.resolveObserveRoot();
        if (better && better !== root) {
          this.mo?.disconnect();
          this.mo = null;
          this.observedRoot = null;
          this.attachMutationObserver(10);
          this.scanMatchedRoot();
        }
      }, 600);
    }

    this.observedRoot = root;
    const ruleSelector = this.matchedRule?.selectors.join(', ') ?? '';

    this.mo = new MutationObserver((mutations) => {
      let hasExternalMutation = false;

      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        const targetEl =
          m.target instanceof HTMLElement ? m.target : m.target.parentElement;
        if (targetEl && this.isOwnNode(targetEl)) {
          continue;
        }

        if (m.type === 'characterData') {
          if (ruleSelector && targetEl) {
            const host = this.safeClosest(targetEl, ruleSelector);
            if (host) {
              this.pendingMutationTargets.add(host);
              hasExternalMutation = true;
            }
          }
          continue;
        }

        if (m.type === 'childList') {
          let hasNonOwnChange = false;

          for (let j = 0; j < m.addedNodes.length; j++) {
            const added = m.addedNodes[j];
            if (this.isOwnNode(added)) continue;
            hasNonOwnChange = true;
            if (added instanceof HTMLElement) {
              this.pendingScanRoots.push(added);
            }
          }

          if (!hasNonOwnChange) {
            for (let j = 0; j < m.removedNodes.length; j++) {
              if (!this.isOwnNode(m.removedNodes[j])) {
                hasNonOwnChange = true;
                break;
              }
            }
          }

          if (hasNonOwnChange) {
            hasExternalMutation = true;
            if (ruleSelector && targetEl) {
              const host = this.safeClosest(targetEl, ruleSelector);
              if (host) {
                this.pendingMutationTargets.add(host);
              }
            }
          }
        }
      }

      if (hasExternalMutation) {
        this.scheduleMutationFlush();
      }
    });

    this.mo.observe(root, { childList: true, subtree: true, characterData: true });
  }

  private scheduleMutationFlush(): void {
    if (this.scanTimer !== null) return;
    this.scanTimer = window.setTimeout(() => {
      this.scanTimer = null;
      this.spaWatcher?.checkNow();

      const roots = this.pendingScanRoots.splice(0, this.pendingScanRoots.length);
      for (let i = 0; i < roots.length; i++) {
        const root = roots[i];
        if (!root.isConnected) continue;
        this.scanSubtree(root, false);
      }

      if (this.pendingMutationTargets.size > 0) {
        const targets = Array.from(this.pendingMutationTargets);
        this.pendingMutationTargets.clear();
        for (let i = 0; i < targets.length; i++) {
          const el = targets[i];
          if (el.isConnected) {
            this.checkNodeTextChanged(el);
          }
        }
      }
    }, 120);
  }

  private checkNodeTextChanged(el: HTMLElement): void {
    if (!this.settings || !el.isConnected || this.isExcluded(el)) return;

    const rec = this.nodeRecords.get(el);
    const prevSnapshot = this.translatedSnapshots.get(el);
    if (!rec || prevSnapshot === undefined) {
      this.registerCandidate(el, false);
      return;
    }

    const extracted = extractStructuredText(el);
    if (extracted.rawText === prevSnapshot) return;

    this.translatedSnapshots.set(el, extracted.rawText);
    if (rec.timerId !== null) {
      window.clearTimeout(rec.timerId);
      rec.timerId = null;
    }
    rec.generation += 1;

    if (
      !shouldTranslateExtracted(
        extracted,
        this.settings.targetLang,
        this.skipWords,
        this.getFilterOptions(),
      )
    ) {
      removeOwnChildren(el);
      rec.status = 'done';
      return;
    }

    if (rec.status === 'manual_ready') {
      rec.sourceText = extracted.rawText;
      return;
    }

    rec.status = 'idle';
    if (this.effectiveMode === 'auto' || this.genericActive) {
      void this.translateNode(el, false);
    }
  }

  private scanMatchedRoot(forceAuto = false): void {
    const root = this.resolveObserveRoot() ?? document.body;
    if (!root) return;
    this.scanSubtree(root, forceAuto);
  }

  private scanSubtree(root: HTMLElement, forceAuto: boolean): void {
    if (!this.matchedRule || !this.settings) return;

    if (this.isAutoExpandXEnabled()) {
      this.scanShowMoreButtons(root);
    }

    const selector = this.matchedRule.selectors.join(', ');
    if (!selector) return;

    const candidates: HTMLElement[] = [];
    if (this.safeMatches(root, selector)) {
      candidates.push(root);
    }
    const found = this.safeQueryAll(root, selector);
    for (let i = 0; i < found.length; i++) {
      candidates.push(found[i]);
    }

    for (let i = 0; i < candidates.length; i++) {
      this.registerCandidate(candidates[i], forceAuto);
    }
  }

  private safeMatches(el: Element | null, selector: string): boolean {
    if (!el || !selector) return false;
    try {
      return el.matches(selector);
    } catch {
      return false;
    }
  }

  private safeClosest(el: Element | null, selector: string): HTMLElement | null {
    if (!el || !selector) return null;
    try {
      return el.closest<HTMLElement>(selector);
    } catch {
      return null;
    }
  }

  private safeQueryAll(root: ParentNode, selector: string): HTMLElement[] {
    if (!selector) return [];
    try {
      return Array.from(root.querySelectorAll<HTMLElement>(selector));
    } catch {
      return [];
    }
  }

  private isExcluded(el: HTMLElement): boolean {
    if (el.getAttribute(OWN_ATTR) === '1' || el.closest(`[${OWN_ATTR}="1"]`)) return true;
    if (el.isContentEditable) return true;
    if (this.matchedRule && this.matchedRule.excludeSelectors.length > 0) {
      const excl = this.matchedRule.excludeSelectors.join(', ');
      if (this.safeMatches(el, excl) || this.safeClosest(el, excl)) return true;
    }
    return false;
  }

  private hasDirectVisibleText(el: HTMLElement): boolean {
    for (let i = 0; i < el.childNodes.length; i++) {
      const child = el.childNodes[i];
      if (child.nodeType === Node.TEXT_NODE && (child.textContent ?? '').trim().length > 0) {
        return true;
      }
    }
    return false;
  }

  private isWrapperForMatchingDescendants(el: HTMLElement, ruleSel: string): boolean {
    const hasContainerStructure = Boolean(
      el.querySelector('article, section, ul, li, [role="dialog"], [role="article"]'),
    );
    if (this.hasDirectVisibleText(el) && !hasContainerStructure) return false;

    const descendants = this.safeQueryAll(el, ruleSel);
    for (let i = 0; i < descendants.length; i++) {
      const desc = descendants[i];
      if (!this.isExcluded(desc) && (desc.textContent ?? '').trim().length > 0) {
        return true;
      }
    }
    return false;
  }

  private isOnlyWrappingExcludedContent(el: HTMLElement): boolean {
    if (this.hasDirectVisibleText(el)) return false;
    if (el.children.length === 0) return false;
    for (let i = 0; i < el.children.length; i++) {
      const child = el.children[i] as HTMLElement;
      if ((child.textContent ?? '').trim().length === 0) continue;
      if (!this.isExcluded(child)) {
        return false;
      }
    }
    return true;
  }

  private registerCandidate(el: HTMLElement, forceAuto: boolean): void {
    if (!this.settings || !this.io) return;
    if (this.isExcluded(el)) return;

    if (this.translatedSnapshots.has(el)) {
      if (forceAuto) {
        const rec = this.nodeRecords.get(el);
        if (rec && (rec.status === 'idle' || rec.status === 'manual_ready')) {
          rec.status = 'idle';
          this.io.unobserve(el);
          this.io.observe(el);
        }
      }
      return;
    }

    if (typeof getComputedStyle === 'function' && getComputedStyle(el).display === 'contents') {
      return;
    }

    if (this.matchedRule) {
      const ruleSel = this.matchedRule.selectors.join(', ');
      const parentMatch = ruleSel ? this.safeClosest(el.parentElement, ruleSel) : null;
      if (parentMatch && this.translatedSnapshots.has(parentMatch)) {
        return;
      }
      if (ruleSel && this.isWrapperForMatchingDescendants(el, ruleSel)) {
        return;
      }
      if (this.isOnlyWrappingExcludedContent(el)) {
        return;
      }
    }

    const extracted = extractStructuredText(el);
    if (
      !shouldTranslateExtracted(
        extracted,
        this.settings.targetLang,
        this.skipWords,
        this.getFilterOptions(),
      )
    ) {
      return;
    }

    this.translatedSnapshots.set(el, extracted.rawText);
    this.nodeRecords.set(el, {
      status: 'idle',
      timerId: null,
      sourceText: extracted.rawText,
      generation: 0,
    });
    this.io.observe(el);
  }

  private onEnterViewport(el: HTMLElement, rec: NodeRecord): void {
    if (!this.settings) return;
    if (rec.status !== 'idle') return;

    const shouldAuto = this.effectiveMode === 'auto' || this.genericActive;
    if (!shouldAuto) {
      rec.status = 'manual_ready';
      renderManualTrigger(el, () => {
        void this.translateNode(el, true);
      });
      return;
    }

    if (rec.timerId !== null) return;
    rec.timerId = window.setTimeout(() => {
      rec.timerId = null;
      if (!el.isConnected) return;
      void this.translateNode(el, false);
    }, this.settings.dwellDelayMs);
  }

  private onLeaveViewport(rec: NodeRecord): void {
    if (rec.timerId !== null) {
      window.clearTimeout(rec.timerId);
      rec.timerId = null;
    }
  }

  private async translateNode(el: HTMLElement, forceRefresh: boolean): Promise<void> {
    if (!this.settings || !el.isConnected) return;
    const rec = this.nodeRecords.get(el);
    if (!rec || rec.status === 'loading' || rec.status === 'done') return;

    const extracted = extractStructuredText(el);
    this.translatedSnapshots.set(el, extracted.rawText);

    if (
      !shouldTranslateExtracted(
        extracted,
        this.settings.targetLang,
        this.skipWords,
        this.getFilterOptions(),
      )
    ) {
      removeOwnChildren(el);
      rec.status = 'done';
      this.io?.unobserve(el);
      return;
    }

    const prepared = prepareTranslationPayload(extracted, this.settings.filterUrls);
    if (!prepared.queryText) {
      removeOwnChildren(el);
      rec.status = 'done';
      this.io?.unobserve(el);
      return;
    }

    rec.sourceText = prepared.queryText;
    rec.status = 'loading';
    const gen = rec.generation;
    renderLoading(el);

    try {
      const res = await sendBackgroundMessage<TranslateResponse>({
        type: 'TRANSLATE_TEXT',
        text: prepared.queryText,
        targetLang: this.settings.targetLang,
        preferredEngine: this.settings.engine,
        forceRefresh,
      });

      if (!el.isConnected || rec.generation !== gen) return;

      if (res && res.ok && typeof res.translatedText === 'string' && res.usedEngine) {
        rec.status = 'done';
        this.translatedCount += 1;
        this.io?.unobserve(el);
        const restoredText = restoreTranslatedText(res.translatedText, prepared);
        renderTranslation(el, restoredText, {
          usedEngine: res.usedEngine,
          degraded: res.degraded,
          fromCache: res.fromCache,
          replaceMode: this.settings.replaceMode,
          sourceText: extracted.rawText,
        });
      } else {
        rec.status = 'error';
        renderError(el, res?.error ?? '请求失败', () => {
          rec.status = 'idle';
          void this.translateNode(el, true);
        });
      }
    } catch (err) {
      if (!el.isConnected || rec.generation !== gen) return;
      rec.status = 'error';
      const msg = err instanceof Error ? err.message : String(err);
      renderError(el, msg, () => {
        rec.status = 'idle';
        void this.translateNode(el, true);
      });
    }
  }
}
