import { describe, expect, it } from 'vitest';
import './setup';
import {
  LABEL_FORMATS,
  isLocalBase,
  labelFormat,
  labelUrl,
  paginate,
  parseIdList,
  clampEdgeOffset,
  placeContent,
  qrContent,
  calibrate,
  calibrationBounds,
  calibrationOverflow,
  clampCalibrationValue,
  contentInsets,
  defaultCalibration,
  isCalibratable,
  normalizeCalibration,
  slotPosition,
  slotsPerPage,
} from '../../../../src/client/lib/inventory/labels';
import QRCode from 'qrcode';
import {
  findByCode,
  parseScanText,
  scanTargetPath,
  shortCode,
} from '../../../../src/client/lib/inventory/scan';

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

  it('short code of the small labels: item and location, independent of case and surrounding space', () => {
    expect(shortCode('item', 123)).toBe('BW:I123');
    expect(shortCode('location', 45)).toBe('BW:L45');
    expect(parseScanText('BW:I123')).toEqual({ kind: 'item', id: 123 });
    expect(parseScanText(' bw:l45\n')).toEqual({ kind: 'location', id: 45 });
    expect(parseScanText(shortCode('item', 987654))).toEqual({ kind: 'item', id: 987654 });
  });

  it('short code: anything else stays foreign', () => {
    expect(parseScanText('BW:I0')).toBeNull();
    expect(parseScanText('BW:I012')).toBeNull();
    expect(parseScanText('BW:X12')).toBeNull();
    expect(parseScanText('BW:I12A')).toBeNull();
    expect(parseScanText('BW:I')).toBeNull();
    expect(parseScanText('XBW:I12')).toBeNull();
    expect(parseScanText('BW:I99999999999999999999')).toBeNull();
  });

  it('short code: QR version 1 (21 × 21) at error correction M, without byte mode, up to 16-digit ids', () => {
    for (const code of [
      shortCode('item', 1),
      shortCode('location', 999999),
      shortCode('item', 9007199254740991),
    ]) {
      const qr = QRCode.create(code, { errorCorrectionLevel: 'M' });
      expect(qr.version).toBe(1);
      expect(qr.modules.size).toBe(21);
      // Alphanumeric (and numeric for long digit runs), never the byte mode of lower case or links.
      expect(qr.segments.map((s) => s.mode.id)).not.toContain('Byte');
    }
  });

  it('a typed code opens its item or location from the cached lists', () => {
    const items = [
      { id: 12, code: 'T042' },
      { id: 30, code: 'F007' },
    ];
    const locations = [{ id: 5, code: 'O013' }];
    expect(findByCode('t42', items, locations)).toEqual({ kind: 'item', id: 12 });
    expect(findByCode('F007', items, locations)).toEqual({ kind: 'item', id: 30 });
    expect(findByCode('o13', items, locations)).toEqual({ kind: 'location', id: 5 });
    expect(findByCode('T999', items, locations)).toBeNull();
    expect(findByCode('42', items, locations)).toBeNull();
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

  it('A4 sheet 70 × 36 mm (Avery 3475, 3490): measured grid, 4 mm above, 5 mm below, 1 mm trimmed at the sides', () => {
    const f = labelFormat('a4-70x36');
    expect(f.columns * f.width).toBe(f.pageWidth);
    expect(slotPosition(f, 0)).toEqual({ top: 4, left: 0 });
    expect(slotPosition(f, 4)).toEqual({ top: 40, left: 70 });
    expect(slotPosition(f, 23)).toEqual({ top: 256, left: 140 });
    expect(f.pageHeight - (f.marginTop + f.rows * f.height)).toBe(5);
    expect(f.sideTrim).toBe(1);
  });

  it('A4 sheet 25.4 × 10 mm (Avery L4731REV): 7 × 27 with gaps between the columns, measured first label', () => {
    const f = labelFormat('a4-25x10');
    expect(slotsPerPage(f)).toBe(189);
    expect(slotPosition(f, 0)).toEqual({ top: 13.2, left: 8.65 });
    // Row 14, column 4: the middle of the sheet.
    expect(slotPosition(f, 13 * 7 + 3)).toEqual({ top: 143.2, left: 92.35 });
    expect(slotPosition(f, 188)).toEqual({ top: 273.2, left: 176.05 });
    expect(calibrationOverflow(f)).toEqual({ right: false, bottom: false });
  });

  it('QR content: the small sheet carries the short code, every other format the link', () => {
    const base = 'https://lager.example.de';
    expect(qrContent(labelFormat('a4-25x10'), base, 'item', 123)).toBe('BW:I123');
    expect(parseScanText(qrContent(labelFormat('a4-25x10'), base, 'location', 7))).toEqual({
      kind: 'location',
      id: 7,
    });
    for (const id of ['a4', 'a4-70x36', 'roll62', 'mini'] as const) {
      expect(qrContent(labelFormat(id), base, 'item', 123)).toBe('https://lager.example.de/item/123');
    }
  });

  it('A4 sheet 25.4 × 10 mm: the default printer margin does not shrink the content', () => {
    const f = labelFormat('a4-25x10');
    const { scale, at, boxWidth, boxHeight } = placeContent(f, contentInsets(f), 5.5);
    expect(scale).toBeCloseTo(1, 10);
    // 1.5 mm on the left, 0.8 mm on the other sides.
    expect(at(0).left).toBeCloseTo(1.5, 10);
    expect(at(188).top).toBeCloseTo(0.8, 10);
    expect(boxWidth).toBeCloseTo(25.4 - 1.5 - 0.8, 10);
    expect(boxHeight).toBeCloseTo(8.4, 10);
    // Centred: the box stays in the middle of the area inside the insets, so the left inset holds.
    expect(placeContent(f, contentInsets(f), 5.5, true).at(94).left).toBeCloseTo(1.5, 10);
  });

  it('calibration: the defaults reproduce every format exactly', () => {
    for (const f of LABEL_FORMATS) {
      const c = calibrate(f, defaultCalibration(f));
      for (let i = 0; i < slotsPerPage(f); i++) expect(slotPosition(c, i)).toEqual(slotPosition(f, i));
      expect(contentInsets(c)).toEqual(contentInsets(f));
    }
    expect(defaultCalibration(labelFormat('a4'))).toEqual({
      marginTop: 0.5,
      marginLeft: 0,
      pitchX: 70,
      pitchY: 37,
      padding: 2.5,
      paddingLeft: 2.5,
    });
  });

  it('calibration: moves the first, a middle and the last slot', () => {
    const f = labelFormat('a4-25x10');
    const c = calibrate(f, {
      ...defaultCalibration(f),
      marginTop: 13,
      marginLeft: 9,
      pitchX: 28,
      pitchY: 10.05,
    });
    expect(slotPosition(c, 0)).toEqual({ top: 13, left: 9 });
    expect(slotPosition(c, 13 * 7 + 3)).toEqual({ top: 143.65, left: 93 });
    expect(slotPosition(c, 188)).toEqual({ top: 274.3, left: 177 });
    const p = calibrate(f, { ...defaultCalibration(f), padding: 1, paddingLeft: 2 });
    const first = placeContent(p, contentInsets(p), 0).at(0);
    expect(first.left).toBeCloseTo(2, 10);
    expect(first.top).toBeCloseTo(1, 10);
  });

  it('calibration: bounds, steps of 0.05 mm, stored values completed and clamped, overflow detected', () => {
    const f = labelFormat('a4-25x10');
    expect(clampCalibrationValue(f, 'marginTop', -3)).toBe(0);
    expect(clampCalibrationValue(f, 'marginTop', 13.23)).toBe(13.25);
    expect(clampCalibrationValue(f, 'pitchX', 20)).toBe(25.4);
    expect(clampCalibrationValue(f, 'padding', 9)).toBe(2.5);
    expect(clampCalibrationValue(f, 'marginLeft', Number.NaN)).toBe(8.65);
    expect(calibrationBounds(f, 'marginLeft')).toEqual({ min: 0, max: 210 - 25.4 });
    expect(normalizeCalibration(f, { marginTop: 12.9, pitchX: 'x', padding: -1 })).toEqual({
      ...defaultCalibration(f),
      marginTop: 12.9,
      padding: 0,
    });
    expect(normalizeCalibration(f, null)).toEqual(defaultCalibration(f));
    const wide = calibrate(f, { ...defaultCalibration(f), pitchX: 30 });
    expect(calibrationOverflow(wide)).toEqual({ right: true, bottom: false });
    const tall = calibrate(f, { ...defaultCalibration(f), pitchY: 11 });
    expect(calibrationOverflow(tall)).toEqual({ right: false, bottom: true });
  });

  it('calibration: roll and mini labels are not calibrated', () => {
    for (const id of ['roll62', 'mini'] as const) {
      const f = labelFormat(id);
      expect(isCalibratable(f)).toBe(false);
      expect(calibrate(f, { ...defaultCalibration(f), marginTop: 5 })).toBe(f);
    }
  });

  it('paginate: 189 per page of the 25.4 × 10 mm sheet, start position up to the last label', () => {
    const f = labelFormat('a4-25x10');
    const pages = paginate(
      Array.from({ length: 200 }, (_, i) => i),
      f,
    );
    expect(pages.map((p) => p.length)).toEqual([189, 11]);
    expect(paginate([1], f, 500)[0]?.filter((s) => s === null)).toHaveLength(188);
  });

  it('printer margin: every label gets the same scale and stays out of the blank strip', () => {
    for (const id of ['a4', 'a4-70x36'] as const) {
      const f = labelFormat(id);
      const padding = 2.5;
      const offset = 5.5;
      const { scale, at } = placeContent(f, padding, offset);
      expect(scale).toBeLessThan(1);
      const w = (f.width - 2 * padding) * scale;
      const h = (f.height - 2 * padding) * scale;
      for (let i = 0; i < f.columns * f.rows; i++) {
        const { top, left } = slotPosition(f, i);
        const p = at(i);
        expect(left + p.left).toBeGreaterThanOrEqual(offset - 1e-9);
        expect(top + p.top).toBeGreaterThanOrEqual(offset - 1e-9);
        expect(left + p.left + w).toBeLessThanOrEqual(f.pageWidth - offset + 1e-9);
        expect(top + p.top + h).toBeLessThanOrEqual(f.pageHeight - offset + 1e-9);
      }
    }
  });

  it('printer margin: the 70 × 36 mm sheet only has to scale for the sides', () => {
    const f = labelFormat('a4-70x36');
    // Left column: the label starts at 1 mm, the content at 5.5 mm and ends 2.5 mm before 70 mm → 62 of 65 mm.
    expect(placeContent(f, 2.5, 5.5).scale).toBeCloseTo(62 / 65, 10);
    // Middle label: centred in its label, so the content is where it would be without a margin (scaled).
    const middle = placeContent(f, 2.5, 5.5).at(1);
    expect(middle.left).toBeCloseTo((70 - (62 / 65) * 65) / 2, 10);
    // The label sits at the sheet's edge and not at the printer's: the first label is shifted inward by 0.5 mm.
    expect(placeContent(f, 2.5, 5.5).at(0).left).toBeCloseTo(5.5, 10);
  });

  it('printer margin, centred: every label keeps its content in the middle, the scale is smaller', () => {
    const f = labelFormat('a4-70x36');
    const free = placeContent(f, 2.5, 5.5, false);
    const centred = placeContent(f, 2.5, 5.5, true);
    // Left column: the label is 1–70 mm, its middle 35.5 mm; 5.5 mm margin → at most 2 × 30 = 60 of the 65 mm.
    expect(centred.scale).toBeCloseTo(60 / 65, 10);
    expect(centred.scale).toBeLessThan(free.scale);
    const w = 65 * centred.scale;
    const h = 31 * centred.scale;
    for (let i = 0; i < 24; i++) {
      const { top, left } = slotPosition(f, i);
      const column = i % 3;
      const labelLeft = left + (column === 0 ? 1 : 0);
      const labelRight = left + 70 - (column === 2 ? 1 : 0);
      const p = centred.at(i);
      expect(left + p.left + w / 2).toBeCloseTo((labelLeft + labelRight) / 2, 10);
      expect(top + p.top + h / 2).toBeCloseTo(top + 18, 10);
      expect(left + p.left).toBeGreaterThanOrEqual(5.5 - 1e-9);
      expect(left + p.left + w).toBeLessThanOrEqual(210 - 5.5 + 1e-9);
      expect(top + p.top).toBeGreaterThanOrEqual(5.5 - 1e-9);
      expect(top + p.top + h).toBeLessThanOrEqual(297 - 5.5 + 1e-9);
    }
  });

  it('printer margin: no margin → no scaling (but the trimmed 1 mm of the sheet); a larger one scales more', () => {
    expect(placeContent(labelFormat('a4'), 2.5, 0).scale).toBe(1);
    const f = labelFormat('a4-70x36');
    expect(placeContent(f, 2.5, 0).scale).toBeCloseTo(64 / 65, 10);
    expect(placeContent(f, 2.5, 8).scale).toBeLessThan(placeContent(f, 2.5, 5.5).scale);
  });

  it('printer margin: single-label formats are not scaled and the content sits at the padding', () => {
    const roll = placeContent(labelFormat('roll62'), 1.8, 5.5);
    expect(roll.scale).toBe(1);
    expect(roll.at(0).left).toBeCloseTo(1.8, 10);
    expect(roll.at(0).top).toBeCloseTo(1.8, 10);
    expect(placeContent(labelFormat('mini'), 1, 5.5).scale).toBe(1);
  });

  it('setting: steps of 0.5 mm between 0 and the maximum, otherwise the default', () => {
    expect(clampEdgeOffset(5.3)).toBe(5.5);
    expect(clampEdgeOffset(-2)).toBe(0);
    expect(clampEdgeOffset(99)).toBe(15);
    expect(clampEdgeOffset(Number.NaN)).toBe(5.5);
  });

  it('label printer and mini: one label per page at label size', () => {
    for (const id of ['roll62', 'mini'] as const) {
      const f = labelFormat(id);
      expect([f.pageWidth, f.pageHeight]).toEqual([f.width, f.height]);
    }
  });

  it('unknown format → A4', () => {
    expect(labelFormat('quatsch').id).toBe('a4');
    expect(LABEL_FORMATS.map((f) => f.id)).toEqual(['a4', 'a4-70x36', 'a4-25x10', 'roll62', 'mini']);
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
