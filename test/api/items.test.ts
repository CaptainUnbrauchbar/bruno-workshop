import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { ErrorResponse, Item } from '../../src/shared/schemas';
import { api, json } from './helpers';

const names = (items: Item[]) => items.map((i) => i.name).sort();

describe('GET /api/items', () => {
  it('liefert alle 8 Seed-Teile mit Ortspfad und is_low', async () => {
    const res = await api('/api/items');
    expect(res.status).toBe(200);
    const { items } = await json<{ items: Item[] }>(res);
    expect(items).toHaveLength(8);
    const schraube = items.find((i) => i.id === 1);
    expect(schraube?.location_path).toBe('Werkstattregal › Sortimentskasten Schrauben');
    expect(schraube?.attributes).toMatchObject({ gewinde: 'M3', laenge_mm: 10 });
    expect(schraube?.is_low).toBe(false);
  });

  it('Suche „m3“ trifft Schraube und Einschmelzgewinde', async () => {
    const { items } = await json<{ items: Item[] }>(await api('/api/items?q=m3'));
    expect(names(items)).toEqual(['Einschmelzgewinde M3', 'Zylinderkopfschraube M3×10']);
  });

  it('Suche „PETG“ trifft nur das PETG-Filament', async () => {
    const { items } = await json<{ items: Item[] }>(await api('/api/items?q=PETG'));
    expect(names(items)).toEqual(['PETG Schwarz']);
  });

  it('jedes Wort muss vorkommen; m3x10 trifft M3×10', async () => {
    const both = await json<{ items: Item[] }>(await api(`/api/items?q=${encodeURIComponent('m3 messing')}`));
    expect(names(both.items)).toEqual(['Einschmelzgewinde M3']);
    const x = await json<{ items: Item[] }>(await api('/api/items?q=m3x10'));
    expect(names(x.items)).toEqual(['Zylinderkopfschraube M3×10']);
  });

  it('sucht im Ortspfad und in Attributwerten, nicht in Attribut-Keys', async () => {
    const byPath = await json<{ items: Item[] }>(await api('/api/items?q=trockenbox'));
    expect(names(byPath.items)).toEqual(['PETG Schwarz', 'PLA Orange']);
    const byKey = await json<{ items: Item[] }>(await api('/api/items?q=laenge_mm'));
    expect(byKey.items).toHaveLength(0);
  });

  it('low=1 liefert Einschmelzgewinde und PLA', async () => {
    const { items } = await json<{ items: Item[] }>(await api('/api/items?low=1'));
    expect(names(items)).toEqual(['Einschmelzgewinde M3', 'PLA Orange']);
    expect(items.every((i) => i.is_low)).toBe(true);
  });

  it('filtert nach Typ, Kategorie und Ort', async () => {
    const filament = await json<{ items: Item[] }>(await api('/api/items?type=filament'));
    expect(filament.items).toHaveLength(2);
    const lager = await json<{ items: Item[] }>(await api('/api/items?category=lager'));
    expect(names(lager.items)).toEqual(['Kugellager 608ZZ']);
    const ort = await json<{ items: Item[] }>(await api('/api/items?location_id=1'));
    expect(ort.items).toHaveLength(3);
  });

  it('behandelt % und _ in der Suche als normale Zeichen', async () => {
    const { items } = await json<{ items: Item[] }>(await api(`/api/items?q=${encodeURIComponent('%')}`));
    expect(items).toHaveLength(0);
  });
});

describe('CRUD /api/items', () => {
  it('legt ein Teil an, liest, ändert und löscht es', async () => {
    const created = await api('/api/items', {
      method: 'POST',
      body: {
        name: 'Mutter M3',
        category: 'Muttern',
        location_id: 2,
        quantity: 100,
        attributes: { gewinde: 'M3' },
      },
    });
    expect(created.status).toBe(201);
    const item = await json<Item>(created);
    expect(item).toMatchObject({ id: 9, item_type: 'part', unit: 'Stk', quantity: 100, min_quantity: null });
    expect(item.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);

    const fetched = await json<Item>(await api('/api/items/9'));
    expect(fetched.location_path).toBe('Werkstattregal › Sortimentskasten Schrauben');

    const patched = await api('/api/items/9', {
      method: 'PATCH',
      body: {
        name: 'Sechskantmutter M3',
        attributes: { gewinde: 'M3', form: 'Sechskant' },
        location_id: null,
      },
    });
    expect(patched.status).toBe(200);
    const updated = await json<Item>(patched);
    expect(updated.name).toBe('Sechskantmutter M3');
    expect(updated.attributes).toEqual({ gewinde: 'M3', form: 'Sechskant' });
    expect(updated.location_id).toBeNull();
    expect(updated.location_path).toBeNull();
    expect(updated.quantity).toBe(100);
    expect(updated.category).toBe('Muttern');

    expect((await api('/api/items/9', { method: 'DELETE' })).status).toBe(204);
    expect((await api('/api/items/9')).status).toBe(404);
  });

  it('PATCH ersetzt attributes komplett und lässt fehlende Felder unverändert', async () => {
    const res = await api('/api/items/1', { method: 'PATCH', body: { attributes: { gewinde: 'M3' } } });
    const item = await json<Item>(res);
    expect(item.attributes).toEqual({ gewinde: 'M3' });
    expect(item.name).toBe('Zylinderkopfschraube M3×10');
    expect(item.min_quantity).toBe(50);
  });

  it('vergibt IDs nie neu (AUTOINCREMENT)', async () => {
    await api('/api/items/8', { method: 'DELETE' });
    const item = await json<Item>(await api('/api/items', { method: 'POST', body: { name: 'Neu' } }));
    expect(item.id).toBe(9);
  });

  it('übernimmt die Einheit der Vorlage bzw. Stk', async () => {
    const item = await json<Item>(
      await api('/api/items', { method: 'POST', body: { name: 'Kabel', unit: 'm' } }),
    );
    expect(item.unit).toBe('m');
    expect(item.category).toBe('Sonstiges');
  });

  it('lehnt ungültige Eingaben mit deutscher Meldung ab', async () => {
    const res = await api('/api/items', { method: 'POST', body: { name: '', quantity: -1 } });
    expect(res.status).toBe(400);
    const { error } = await json<ErrorResponse>(res);
    expect(error.code).toBe('validation_error');
    expect(error.message).toContain('Name darf nicht leer sein');
    expect(error.details?.map((d) => d.path)).toEqual(['name', 'quantity']);
  });

  it('lehnt unbekannte Lagerorte ab', async () => {
    const res = await api('/api/items', { method: 'POST', body: { name: 'X', location_id: 99 } });
    expect(res.status).toBe(400);
    expect((await json<ErrorResponse>(res)).error.message).toContain('Lagerort #99');
  });

  it('meldet 404 als einheitlichen Fehler', async () => {
    const res = await api('/api/items/999');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      error: { code: 'not_found', message: 'Teil #999 wurde nicht gefunden.' },
    });
  });
});

describe('POST /api/items/:id/adjust', () => {
  it('ändert die Menge um delta', async () => {
    const item = await json<Item>(await api('/api/items/1/adjust', { method: 'POST', body: { delta: -5 } }));
    expect(item.quantity).toBe(175);
  });

  it('geht nie unter 0', async () => {
    const item = await json<Item>(
      await api('/api/items/3/adjust', { method: 'POST', body: { delta: -1000 } }),
    );
    expect(item.quantity).toBe(0);
    expect(item.is_low).toBe(true);
  });

  it('führt bei Filament das Bruttogewicht mit', async () => {
    const item = await json<Item>(await api('/api/items/8/adjust', { method: 'POST', body: { delta: -15 } }));
    expect(item.quantity).toBe(150);
    expect(item.attributes.bruttogewicht_g).toBe(380);
  });

  it('aktualisiert updated_at', async () => {
    await env.DB.prepare("UPDATE items SET updated_at = '2020-01-01T00:00:00Z' WHERE id = 1").run();
    const item = await json<Item>(await api('/api/items/1/adjust', { method: 'POST', body: { delta: 1 } }));
    expect(item.updated_at > '2020-01-01T00:00:00Z').toBe(true);
  });

  it('bleibt bei parallelen Aufrufen konsistent', async () => {
    await Promise.all(
      Array.from({ length: 10 }, () => api('/api/items/7/adjust', { method: 'POST', body: { delta: -10 } })),
    );
    const item = await json<Item>(await api('/api/items/7'));
    expect(item.quantity).toBe(830);
    expect(item.attributes.bruttogewicht_g).toBe(1080);
  });
});

describe('POST /api/items/:id/weigh', () => {
  it('PETG mit 800 g brutto ergibt 550 g netto', async () => {
    const res = await api('/api/items/7/weigh', { method: 'POST', body: { bruttogewicht_g: 800 } });
    expect(res.status).toBe(200);
    const item = await json<Item>(res);
    expect(item.quantity).toBe(550);
    expect(item.attributes.bruttogewicht_g).toBe(800);
  });

  it('wird bei Bauteilen mit 400 abgelehnt', async () => {
    const res = await api('/api/items/1/weigh', { method: 'POST', body: { bruttogewicht_g: 10 } });
    expect(res.status).toBe(400);
    expect((await json<ErrorResponse>(res)).error.code).toBe('validation_error');
  });

  it('braucht ein Leergewicht', async () => {
    await api('/api/items/8', { method: 'PATCH', body: { attributes: { material: 'PLA' } } });
    const res = await api('/api/items/8/weigh', { method: 'POST', body: { bruttogewicht_g: 500 } });
    expect(res.status).toBe(400);
    expect((await json<ErrorResponse>(res)).error.message).toContain('Leergewicht');
  });
});

describe('Filament anlegen und bearbeiten', () => {
  const spule = {
    item_type: 'filament',
    name: 'PLA Weiß',
    category: 'Filament',
    quantity: 0,
    attributes: { material: 'PLA', nenngewicht_g: 1000, leergewicht_g: 200, bruttogewicht_g: 1150 },
  };

  it('berechnet quantity aus Brutto- und Leergewicht und setzt Einheit g', async () => {
    const item = await json<Item>(
      await api('/api/items', { method: 'POST', body: { ...spule, unit: 'Stk' } }),
    );
    expect(item.quantity).toBe(950);
    expect(item.unit).toBe('g');
  });

  it('PATCH: neues Bruttogewicht bestimmt die Menge', async () => {
    const item = await json<Item>(
      await api('/api/items/7', {
        method: 'PATCH',
        body: { attributes: { leergewicht_g: 250, bruttogewicht_g: 650 } },
      }),
    );
    expect(item.quantity).toBe(400);
  });

  it('PATCH: ausdrücklich gesetzte Menge gewinnt bei unverändertem Bruttogewicht', async () => {
    const before = await json<Item>(await api('/api/items/7'));
    const item = await json<Item>(
      await api('/api/items/7', { method: 'PATCH', body: { quantity: 500, attributes: before.attributes } }),
    );
    expect(item.quantity).toBe(500);
    expect(item.attributes.bruttogewicht_g).toBe(750);
  });

  it('PATCH: geändertes Leergewicht rechnet die Menge neu', async () => {
    const before = await json<Item>(await api('/api/items/7'));
    const item = await json<Item>(
      await api('/api/items/7', {
        method: 'PATCH',
        body: { attributes: { ...before.attributes, leergewicht_g: 180 } },
      }),
    );
    expect(item.quantity).toBe(1000);
  });
});
