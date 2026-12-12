interface NavigationLike {
  addEventListener: (type: 'navigate', listener: () => void) => void;
  removeEventListener: (type: 'navigate', listener: () => void) => void;
}

export function watchSpaNavigation(
  onRouteChange: (newHref: string) => void,
  onTick?: () => void,
): {
  checkNow: () => void;
  destroy: () => void;
} {
  let lastHref = location.href;

  const checkNow = (): void => {
    const current = location.href;
    if (current !== lastHref) {
      lastHref = current;
      onRouteChange(current);
    }
  };

  const onEvent = (): void => {
    setTimeout(checkNow, 50);
  };

  window.addEventListener('popstate', onEvent);
  window.addEventListener('hashchange', onEvent);

  const nav = (window as unknown as { navigation?: NavigationLike }).navigation;
  nav?.addEventListener('navigate', onEvent);

  const intervalId = window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      checkNow();
      onTick?.();
    }
  }, 1000);

  return {
    checkNow,
    destroy: () => {
      window.removeEventListener('popstate', onEvent);
      window.removeEventListener('hashchange', onEvent);
      nav?.removeEventListener('navigate', onEvent);
      window.clearInterval(intervalId);
    },
  };
}
