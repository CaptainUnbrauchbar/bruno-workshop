// The viewport meta of the installed app, decided without the DOM (testable in Node); lib/installedZoom.ts applies
// it.

/** The display mode of the installed app: the manifest asks for `standalone` (vite.config.ts). */
export const INSTALLED_DISPLAY_MODE = '(display-mode: standalone)';

const LOCK = ['maximum-scale=1', 'user-scalable=no'];
const LOCK_KEYS = /^(maximum-scale|user-scalable)\s*=/i;

/**
 * The viewport meta's content for the display mode: every value of `content` kept in its order, the zoom lock
 * appended when the app runs installed and taken out again when it does not.
 */
export function viewportContent(content: string, installed: boolean): string {
  const values = content
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value !== '' && !LOCK_KEYS.test(value));
  return [...values, ...(installed ? LOCK : [])].join(', ');
}
