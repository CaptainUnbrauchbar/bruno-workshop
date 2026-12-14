import { describe, expect, it } from 'vitest';
import './setup';
import {
  LABEL_FORMATS,
  isLocalBase,
  labelFormat,
  labelUrl,
  paginate,
  parseIdList,
  slotPosition,
} from '../../../../src/client/lib/inventory/labels';
import { parseScanText, scanTargetPath } from '../../../../src/client/lib/inventory/scan';

describe('parseScanText', () => {
  it('erkennt Teile und Orte unabhängig vom Host', () => {
    expect(parseScanText('https://inventar.example.de/item/12')).toEqual({ kind: 'item', id: 12 });
    expect(parseScanText('http://localhost:5173/location/3')).toEqual({ kind: 'location', id: 3 });
    expect(parseScanText('  https://x.trycloudflare.com/item/7/  ')).toEqual({ kind: 'item', id: 7 });
  });

  it('akzeptiert auch reine Pfade', () => {
    expect(parseScanText('/item/5')).toEqual({ kind: 'item', id: 5 });
  });

  it('lehnt fremde Inhalte ab', () => {
    expect(parseScanText('Hallo Welt')).toBeNull();
    expect(parseScanText('https://example.com/item/abc')).toBeNull();
    expect(parseScanText('https://example.com/item/0')).toBeNull();
    expect(parseScanText('https://example.com/items/4')).toBeNull();
    expect(parseScanText('https://example.com/item/4/edit')).toBeNull();
  });

  it('liefert den App-Pfad', () => {
    expect(scanTargetPath({ kind: 'location', id: 2 })).toBe('/location/2');
  });
});

describe('Etiketten-Formate', () => {
  it('A4-Bogen: 3 × 8 Felder à 70 × 37 mm passen auf die Seite', () => {
    const a4 = labelFormat('a4');
    expect(a4.columns * a4.width).toBeLessThanOrEqual(a4.pageWidth);
    expect(a4.marginTop + a4.rows * a4.height).toBeLessThanOrEqual(a4.pageHeight);
    expect(slotPosition(a4, 0)).toEqual({ top: 0.5, left: 0 });
    expect(slotPosition(a4, 4)).toEqual({ top: 37.5, left: 70 });
    expect(slotPosition(a4, 23)).toEqual({ top: 259.5, left: 140 });
  });

  it('Etikettendrucker und Mini: ein Etikett pro Seite in Etikettengröße', () => {
    for (const id of ['roll62', 'mini'] as const) {
      const f = labelFormat(id);
      expect([f.pageWidth, f.pageHeight]).toEqual([f.width, f.height]);
    }
  });

  it('unbekanntes Format → A4', () => {
    expect(labelFormat('quatsch').id).toBe('a4');
    expect(LABEL_FORMATS.map((f) => f.id)).toEqual(['a4', 'roll62', 'mini']);
  });
});

describe('paginate', () => {
  const a4 = labelFormat('a4');
  const roll = labelFormat('roll62');
  const labels = Array.from({ length: 30 }, (_, i) => i + 1);

  it('verteilt auf Seiten zu 24', () => {
    const pages = paginate(labels, a4);
    expect(pages.map((p) => p.length)).toEqual([24, 6]);
  });

  it('Startposition lässt Felder auf der ersten Seite frei', () => {
    const pages = paginate(labels.slice(0, 5), a4, 22);
    expect(pages).toHaveLength(2);
    expect(pages[0]?.slice(0, 22).every((s) => s === null)).toBe(true);
    expect(pages[0]?.slice(22)).toEqual([1, 2]);
    expect(pages[1]).toEqual([3, 4, 5]);
  });

  it('begrenzt die Startposition auf den Bogen', () => {
    expect(paginate([1], a4, 99)[0]?.filter((s) => s === null)).toHaveLength(23);
    expect(paginate([1], a4, -3)[0]).toEqual([1]);
  });

  it('Rollen-Formate: ein Etikett pro Seite, Startposition ohne Wirkung', () => {
    expect(paginate([1, 2, 3], roll, 5)).toEqual([[1], [2], [3]]);
  });

  it('keine Etiketten → keine Seiten', () => {
    expect(paginate([], a4, 3)).toEqual([]);
  });
});

describe('QR-Inhalt', () => {
  it('baut die URL ohne doppelten Schrägstrich', () => {
    expect(labelUrl('https://lager.example.de/', 'item', 7)).toBe('https://lager.example.de/item/7');
    expect(labelUrl('http://localhost:5173', 'location', 2)).toBe('http://localhost:5173/location/2');
  });

  it('erkennt Adressen, die ein Handy nicht erreicht', () => {
    expect(isLocalBase('http://localhost:5173')).toBe(true);
    expect(isLocalBase('http://127.0.0.1:8787')).toBe(true);
    expect(isLocalBase('http://192.168.178.25:5173')).toBe(true);
    expect(isLocalBase('http://172.20.1.1')).toBe(true);
    expect(isLocalBase('https://inventar.example.de')).toBe(false);
    expect(isLocalBase('https://abc.trycloudflare.com')).toBe(false);
  });
});

describe('parseIdList', () => {
  it('liest Komma-Listen, ignoriert Ungültiges und Doppelte', () => {
    expect(parseIdList('1,2, 3,2,x,0,-4')).toEqual([1, 2, 3]);
    expect(parseIdList(null)).toEqual([]);
    expect(parseIdList('')).toEqual([]);
  });
});
