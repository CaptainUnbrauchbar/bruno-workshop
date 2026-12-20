// The 3D preview's own error boundary: a viewer that fails (its chunk did not load on a weak signal) shows a line
// in the sheet instead of taking the whole route down; another model tries again.
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ViewerBoundary } from '../../src/client/components/ModelPreview';
import { CATALOGS, useLanguage } from './harness';

function Broken(): never {
  throw new TypeError(
    'Failed to fetch dynamically imported module: https://app.example.net/assets/ModelViewer-x.js',
  );
}

describe('the 3D preview’s error boundary', () => {
  it('shows its fallback instead of the failed viewer, in both languages', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (const lang of ['en', 'de'] as const) {
      useLanguage(lang);
      const text = CATALOGS[lang].files.viewerFailed;
      const { unmount } = render(
        <ViewerBoundary fallback={<p>{text}</p>}>
          <Broken />
        </ViewerBoundary>,
      );
      expect(screen.getByText(text)).toBeTruthy();
      unmount();
    }
  });

  it('a viewer that works is shown as it is', () => {
    render(
      <ViewerBoundary fallback={<p>failed</p>}>
        <p>viewer</p>
      </ViewerBoundary>,
    );
    expect(screen.getByText('viewer')).toBeTruthy();
    expect(screen.queryByText('failed')).toBeNull();
  });
});
