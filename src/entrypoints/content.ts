import '../content/styles.css';
import { startContentScript } from '../content';

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  runAt: 'document_idle',
  main() {
    startContentScript();
  },
});
