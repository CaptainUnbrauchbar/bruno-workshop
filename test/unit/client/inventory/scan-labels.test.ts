import { describe, expect, it } from 'vitest';
import './setup';
import {
  LABEL_FORMATS,
  isLocalBase,
  labelFormat,
  labelUrl,
  paginate,
  parseIdList,
  cellPadding,
  slotPosition,
} from '../../../../src/client/lib/inventory/labels';
import { parseScanText, scanTargetPath } from '../../../../src/client/lib/inventory/scan';

describe('parseScanText', () => {
  it('recognises items and locations independent of the host', () => {
    expect(parseScanText('https://inventar.example.de/item/12')).toEqual({ kind: 'item', id: 12 });
    expect(parseScanText('http://localhost:5173/location/3')).toEqual({ kind: 'location', id: 3 });
    expect(parseScanText('  https://x.trycloudflare.com/item/7/  ')).toEqual({ kind: 'item', id: 7 });
  });

  it('also accepts plain paths', () => {
    expect(parseScanText('/item/5')).toEqual({ kind: 'item', id: 5 });
  });

  it('rejects foreign content', () => {
    expect(parseScanText('Hallo Welt')).toBeNull();
    expect(parseScanText('https://example.com/item/abc')).toBeNull();
    expect(parseScanText('https://example.com/item/0')).toBeNull();
    expect(parseScanText('https://example.com/items/4')).toBeNull();
    expect(parseScanText('https://example.com/item/4/edit')).toBeNull();
  });

  it('returns the app path', () => {
    expect(scanTargetPath({ kind: 'location', id: 2 })).toBe('/location/2');
  });
});

describe('label formats', () => {
  it('A4 sheet: 3 × 8 cells of 70 × 37 mm fit on the page', () => {
    const a4 = labelFormat('a4');
    expect(a4.columns * a4.width).toBeLessThanOrEqual(a4.pageWidth);
    expect(a4.marginTop + a4.rows * a4.height).toBeLessThanOrEqual(a4.pageHeight);
    expect(slotPosition(a4, 0)).toEqual({ top: 0.5, left: 0 });
    expect(slotPosition(a4, 4)).toEqual({ top: 37.5, left: 70 });
    expect(slotPosition(a4, 23)).toEqual({ top: 259.5, left: 140 });
  });

  it('A4 sheet: content at the edge of the page keeps out of the strip the printer leaves blank', () => {
    const a4 = labelFormat('a4');
    const content = (index: number) => {
      const { top, left } = slotPosition(a4, index);
      const pad = cellPadding(a4, index, 2.5);
      return {
        top: top + pad.top,
        left: left + pad.left,
        right: a4.pageWidth - (left + a4.width - pad.right),
        bottom: a4.pageHeight - (top + a4.height - pad.bottom),
      };
    };
    // Corners and edges: at least `safeInset` from every side of the page.
    for (const index of [0, 2, 21, 23, 1, 22, 9, 11]) {
      const c = content(index);
      expect(Math.min(c.top, c.left, c.right, c.bottom)).toBeGreaterThanOrEqual(a4.safeInset - 1e-9);
    }
    // Cells inside keep the ordinary padding.
    expect(cellPadding(a4, 4, 2.5)).toEqual({ top: 2.5, right: 2.5, bottom: 2.5, left: 2.5 });
  });

  it('A4 sheet 70 × 36 mm (Avery 3475, 3490): measured grid, 4 mm above, 5 mm below, 1 mm at the sides', () => {
    const f = labelFormat('a4-70x36');
    expect(slotPosition(f, 0)).toEqual({ top: 4, left: 1 });
    expect(slotPosition(f, 4)).toEqual({ top: 40, left: 70.5 });
    expect(slotPosition(f, 23)).toEqual({ top: 256, left: 140 });
    // Space left over around the grid: 5 mm below, 0.5 mm at the right (the label is 69 mm of the 69.5 cell).
    expect(f.pageHeight - (f.marginTop + f.rows * f.height)).toBe(5);
    expect(f.pageWidth - (f.marginLeft + f.columns * f.width)).toBe(0.5);
    // The strip the printer leaves blank only costs the sides; top and bottom keep the ordinary padding.
    expect(cellPadding(f, 0, 2.5)).toEqual({ top: 2.5, right: 2.5, bottom: 2.5, left: 4.5 });
    expect(cellPadding(f, 23, 2.5)).toEqual({ top: 2.5, right: 5, bottom: 2.5, left: 2.5 });
  });

  it('label printer and mini: no extra padding (they print to the edge)', () => {
    expect(cellPadding(labelFormat('roll62'), 0, 1.8)).toEqual({
      top: 1.8,
      right: 1.8,
      bottom: 1.8,
      left: 1.8,
    });
    expect(cellPadding(labelFormat('mini'), 0, 1)).toEqual({ top: 1, right: 1, bottom: 1, left: 1 });
  });

  it('label printer and mini: one label per page at label size', () => {
    for (const id of ['roll62', 'mini'] as const) {
      const f = labelFormat(id);
      expect([f.pageWidth, f.pageHeight]).toEqual([f.width, f.height]);
    }
  });

  it('unknown format → A4', () => {
    expect(labelFormat('quatsch').id).toBe('a4');
    expect(LABEL_FORMATS.map((f) => f.id)).toEqual(['a4', 'a4-70x36', 'roll62', 'mini']);
  });
});

describe('paginate', () => {
  const a4 = labelFormat('a4');
  const roll = labelFormat('roll62');
  const labels = Array.from({ length: 30 }, (_, i) => i + 1);

  it('spreads over pages of 24', () => {
    const pages = paginate(labels, a4);
    expect(pages.map((p) => p.length)).toEqual([24, 6]);
  });

  it('start position leaves cells free on the first page', () => {
    const pages = paginate(labels.slice(0, 5), a4, 22);
    expect(pages).toHaveLength(2);
    expect(pages[0]?.slice(0, 22).every((s) => s === null)).toBe(true);
    expect(pages[0]?.slice(22)).toEqual([1, 2]);
    expect(pages[1]).toEqual([3, 4, 5]);
  });

  it('limits the start position to the sheet', () => {
    expect(paginate([1], a4, 99)[0]?.filter((s) => s === null)).toHaveLength(23);
    expect(paginate([1], a4, -3)[0]).toEqual([1]);
  });

  it('roll formats: one label per page, start position without effect', () => {
    expect(paginate([1, 2, 3], roll, 5)).toEqual([[1], [2], [3]]);
  });

  it('no labels → no pages', () => {
    expect(paginate([], a4, 3)).toEqual([]);
  });
});

describe('QR content', () => {
  it('builds the URL without a double slash', () => {
    expect(labelUrl('https://lager.example.de/', 'item', 7)).toBe('https://lager.example.de/item/7');
    expect(labelUrl('http://localhost:5173', 'location', 2)).toBe('http://localhost:5173/location/2');
  });

  it('recognises addresses a phone cannot reach', () => {
    expect(isLocalBase('http://localhost:5173')).toBe(true);
    expect(isLocalBase('http://127.0.0.1:8787')).toBe(true);
    expect(isLocalBase('http://192.168.178.25:5173')).toBe(true);
    expect(isLocalBase('http://172.20.1.1')).toBe(true);
    expect(isLocalBase('https://inventar.example.de')).toBe(false);
    expect(isLocalBase('https://abc.trycloudflare.com')).toBe(false);
  });
});

describe('parseIdList', () => {
  it('reads comma lists, ignores invalid and duplicate entries', () => {
    expect(parseIdList('1,2, 3,2,x,0,-4')).toEqual([1, 2, 3]);
    expect(parseIdList(null)).toEqual([]);
    expect(parseIdList('')).toEqual([]);
  });
});
