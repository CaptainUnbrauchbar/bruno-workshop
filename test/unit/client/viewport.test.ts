import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { INSTALLED_DISPLAY_MODE, viewportContent } from '../../../src/client/lib/viewport';

const BASE = 'width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content';
const LOCKED = `${BASE}, maximum-scale=1, user-scalable=no`;

describe('viewportContent', () => {
  it('locks zoom in the installed app and keeps every other value in its order', () => {
    expect(viewportContent(BASE, true)).toBe(LOCKED);
  });

  it('leaves a browser tab zoomable', () => {
    expect(viewportContent(BASE, false)).toBe(BASE);
  });

  it('takes the lock out again when the app no longer runs installed', () => {
    expect(viewportContent(LOCKED, false)).toBe(BASE);
  });

  it('never adds the lock twice', () => {
    expect(viewportContent(LOCKED, true)).toBe(LOCKED);
    expect(viewportContent('width=device-width,maximum-scale=5 , user-scalable=yes', true)).toBe(
      'width=device-width, maximum-scale=1, user-scalable=no',
    );
  });

  it('finds no lock in index.html: a browser tab zooms, the lock comes at runtime only', () => {
    const html = readFileSync('index.html', 'utf8');
    const content = /<meta\s+name="viewport"\s+content="([^"]*)"/.exec(html)?.[1];
    expect(content).toContain('width=device-width');
    expect(viewportContent(content ?? '', false)).toBe(content);
  });
});

describe('the installed display mode', () => {
  it('is the display mode the manifest asks for', () => {
    const display = /display: '([\w-]+)'/.exec(readFileSync('vite.config.ts', 'utf8'))?.[1];
    expect(INSTALLED_DISPLAY_MODE).toBe(`(display-mode: ${display})`);
  });

  it('is the media query of the touch-action rule in index.css', () => {
    expect(readFileSync('src/client/index.css', 'utf8')).toContain(`@media ${INSTALLED_DISPLAY_MODE}`);
  });
});
