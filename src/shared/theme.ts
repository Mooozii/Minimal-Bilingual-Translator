import type { UiTheme } from './types';

export function applyUiTheme(theme: UiTheme): () => void {
  const root = document.documentElement;
  const mq = window.matchMedia('(prefers-color-scheme: dark)');

  const update = (): void => {
    const isDark = theme === 'dark' || (theme === 'system' && mq.matches);
    root.classList.toggle('dark', isDark);
  };

  update();

  if (theme === 'system') {
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }
  return () => {};
}
