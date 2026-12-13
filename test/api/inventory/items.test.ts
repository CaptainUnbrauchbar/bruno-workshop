import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { Item } from '../../../src/shared/inventory/schemas';
import type { ErrorResponse, Export } from '../../../src/shared/schemas';
import { api, json } from './helpers';

const names = (items: Item[]) => items.map((i) => i.name).sort();

describe('GET /api/admin/inventory/items', () => {
  it('liefert alle 8 Seed-Teile mit Ortspfad und is_low', async () => {
    const res = await api('/api/admin/inventory/items');
    expect(res.status).toBe(200);
    const { items } = await json<{ items: Item[] }>(res);
    expect(items).toHaveLength(8);
    const schraube = items.find((i) => i.id === 1);
    expect(schraube?.location_path).toBe('Werkstattregal › Sortimentskasten Schrauben');
    expect(schraube?.attributes).toMatchObject({ gewinde: 'M3', laenge_mm: 10 });
    expect(schraube?.is_low).toBe(false);
  });

  it('Suche „m3“ trifft Schraube und Einschmelzgewinde', async () => {
    const { items } = await json<{ items: Item[] }>(await api('/api/admin/inventory/items?q=m3'));
    expect(names(items)).toEqual(['Einschmelzgewinde M3', 'Zylinderkopfschraube M3×10']);
  });

  it('Suche „PETG“ trifft nur das PETG-Filament', async () => {
    const { items } = await json<{ items: Item[] }>(await api('/api/admin/inventory/items?q=PETG'));
    expect(names(items)).toEqual(['PETG Schwarz']);
  });

  it('jedes Wort muss vorkommen; m3x10 trifft M3×10', async () => {
    const both = await json<{ items: Item[] }>(
      await api(`/api/admin/inventory/items?q=${encodeURIComponent('m3 messing')}`),
    );
    expect(names(both.items)).toEqual(['Einschmelzgewinde M3']);
    const x = await json<{ items: Item[] }>(await api('/api/admin/inventory/items?q=m3x10'));
    expect(names(x.items)).toEqual(['Zylinderkopfschraube M3×10']);
  });

  it('sucht im Ortspfad und in Attributwerten, nicht in Attribut-Keys', async () => {
    const byPath = await json<{ items: Item[] }>(await api('/api/admin/inventory/items?q=trockenbox'));
    expect(names(byPath.items)).toEqual(['PETG Schwarz', 'PLA Orange']);
    const byKey = await json<{ items: Item[] }>(await api('/api/admin/inventory/items?q=laenge_mm'));
    expect(byKey.items).toHaveLength(0);
  });

  it('low=1 liefert Einschmelzgewinde und PLA', async () => {
    const { items } = await json<{ items: Item[] }>(await api('/api/admin/inventory/items?low=1'));
    expect(names(items)).toEqual(['Einschmelzgewinde M3', 'PLA Orange']);
    expect(items.every((i) => i.is_low)).toBe(true);
  });

  it('filtert nach Typ, Kategorie und Ort', async () => {
    const filament = await json<{ items: Item[] }>(await api('/api/admin/inventory/items?type=filament'));
    expect(filament.items).toHaveLength(2);
    const lager = await json<{ items: Item[] }>(await api('/api/admin/inventory/items?category=lager'));
    expect(names(lager.items)).toEqual(['Kugellager 608ZZ']);
    const ort = await json<{ items: Item[] }>(await api('/api/admin/inventory/items?location_id=1'));
    expect(ort.items).toHaveLength(3);
  });

  it('behandelt % und _ in der Suche als normale Zeichen', async () => {
    const { items } = await json<{ items: Item[] }>(
      await api(`/api/admin/inventory/items?q=${encodeURIComponent('%')}`),
    );
    expect(items).toHaveLength(0);
  });
});

describe('CRUD /api/admin/inventory/items', () => {
  it('legt ein Teil an, liest, ändert und löscht es', async () => {
    const created = await api('/api/admin/inventory/items', {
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

    const fetched = await json<Item>(await api('/api/admin/inventory/items/9'));
    expect(fetched.location_path).toBe('Werkstattregal › Sortimentskasten Schrauben');

    const patched = await api('/api/admin/inventory/items/9', {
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

    expect((await api('/api/admin/inventory/items/9', { method: 'DELETE' })).status).toBe(204);
    expect((await api('/api/admin/inventory/items/9')).status).toBe(404);
  });

  it('PATCH ersetzt attributes komplett und lässt fehlende Felder unverändert', async () => {
    const res = await api('/api/admin/inventory/items/1', {
      method: 'PATCH',
      body: { attributes: { gewinde: 'M3' } },
    });
    const item = await json<Item>(res);
    expect(item.attributes).toEqual({ gewinde: 'M3' });
    expect(item.name).toBe('Zylinderkopfschraube M3×10');
    expect(item.min_quantity).toBe(50);
  });

  it('vergibt IDs nie neu (AUTOINCREMENT)', async () => {
    await api('/api/admin/inventory/items/8', { method: 'DELETE' });
    const item = await json<Item>(
      await api('/api/admin/inventory/items', { method: 'POST', body: { name: 'Neu' } }),
    );
    expect(item.id).toBe(9);
  });

  it('übernimmt die Einheit der Vorlage bzw. Stk', async () => {
    const item = await json<Item>(
      await api('/api/admin/inventory/items', { method: 'POST', body: { name: 'Kabel', unit: 'm' } }),
    );
    expect(item.unit).toBe('m');
    expect(item.category).toBe('Sonstiges');
  });

  it('lehnt ungültige Eingaben ab, Meldung in der Sprache der Anfrage', async () => {
    const res = await api('/api/admin/inventory/items', {
      method: 'POST',
      body: { name: '', quantity: -1 },
      headers: { 'Accept-Language': 'de-DE,de;q=0.9,en;q=0.5' },
    });
    expect(res.status).toBe(400);
    const { error } = await json<ErrorResponse>(res);
    expect(error.code).toBe('validation_error');
    expect(error.message).toContain('Name darf nicht leer sein');
    expect(error.details?.map((d) => d.path)).toEqual(['name', 'quantity']);
  });

  it('lehnt unbekannte Lagerorte ab', async () => {
    const res = await api('/api/admin/inventory/items', {
      method: 'POST',
      body: { name: 'X', location_id: 99 },
    });
    expect(res.status).toBe(400);
    expect((await json<ErrorResponse>(res)).error.message).toContain('Location #99');
  });

  it('antwortet in der Sprache aus Accept-Language, sonst im Standard der Instanz', async () => {
    const message = async (lang?: string) =>
      (
        await json<ErrorResponse>(
          await api('/api/admin/inventory/items/999', lang ? { headers: { 'Accept-Language': lang } } : {}),
        )
      ).error.message;
    expect(await message()).toBe('Item #999 not found.');
    expect(await message('de')).toBe('Teil #999 wurde nicht gefunden.');
    expect(await message('de-AT,en;q=0.5')).toBe('Teil #999 wurde nicht gefunden.');
    expect(await message('fr-FR,fr;q=0.9')).toBe('Item #999 not found.');
    expect(await message('fr,de;q=0.8,en;q=0.5')).toBe('Teil #999 wurde nicht gefunden.');
  });

  it('meldet 404 als einheitlichen Fehler', async () => {
    const res = await api('/api/admin/inventory/items/999');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      error: { code: 'not_found', message: 'Item #999 not found.' },
    });
  });
});

describe('Preis', () => {
  it('Seed: Preise je Stk und je Spule, sonst null', async () => {
    const { items } = await json<{ items: Item[] }>(await api('/api/admin/inventory/items'));
    const price = (id: number) => items.find((i) => i.id === id)?.price;
    expect(price(1)).toBe(0.08);
    expect(price(7)).toBe(22.99);
    expect(price(2)).toBeNull();
  });

  it('anlegen, ändern, per null löschen; PATCH ohne price lässt ihn stehen', async () => {
    const created = await json<Item>(
      await api('/api/admin/inventory/items', { method: 'POST', body: { name: 'Mutter M4', price: 0.04 } }),
    );
    expect(created.price).toBe(0.04);
    expect(
      (await json<Item>(await api('/api/admin/inventory/items', { method: 'POST', body: { name: 'X' } })))
        .price,
    ).toBeNull();

    const renamed = await json<Item>(
      await api(`/api/admin/inventory/items/${created.id}`, {
        method: 'PATCH',
        body: { name: 'Mutter M4 A2' },
      }),
    );
    expect(renamed.price).toBe(0.04);
    const changed = await json<Item>(
      await api(`/api/admin/inventory/items/${created.id}`, { method: 'PATCH', body: { price: 0.05 } }),
    );
    expect(changed.price).toBe(0.05);
    const cleared = await json<Item>(
      await api(`/api/admin/inventory/items/${created.id}`, { method: 'PATCH', body: { price: null } }),
    );
    expect(cleared.price).toBeNull();
  });

  it('Filament: Preis der Spule bleibt beim Wiegen und Anpassen erhalten', async () => {
    await api('/api/admin/inventory/items/7/weigh', { method: 'POST', body: { bruttogewicht_g: 800 } });
    await api('/api/admin/inventory/items/7/adjust', { method: 'POST', body: { delta: -50 } });
    const item = await json<Item>(await api('/api/admin/inventory/items/7'));
    expect(item).toMatchObject({ price: 22.99, quantity: 500 });
  });

  it('rundet auf 4 Nachkommastellen, negativ oder zu hoch → 400', async () => {
    const rounded = await json<Item>(
      await api('/api/admin/inventory/items/2', { method: 'PATCH', body: { price: 0.123456 } }),
    );
    expect(rounded.price).toBe(0.1235);

    const negative = await api('/api/admin/inventory/items', {
      method: 'POST',
      body: { name: 'X', price: -1 },
    });
    expect(negative.status).toBe(400);
    expect((await json<ErrorResponse>(negative)).error.details?.[0]).toMatchObject({
      path: 'price',
      message: 'Must not be negative',
    });
    const huge = await api('/api/admin/inventory/items/2', { method: 'PATCH', body: { price: 5_000_000 } });
    expect(huge.status).toBe(400);
  });

  it('steht im Export', async () => {
    const exported = await json<Export>(await api('/api/admin/export'));
    expect(exported.inventory.items.find((i) => i.id === 8)?.price).toBe(24.99);
  });
});

describe('POST /api/admin/inventory/items/:id/adjust', () => {
  it('ändert die Menge um delta', async () => {
    const item = await json<Item>(
      await api('/api/admin/inventory/items/1/adjust', { method: 'POST', body: { delta: -5 } }),
    );
    expect(item.quantity).toBe(175);
  });

  it('geht nie unter 0', async () => {
    const item = await json<Item>(
      await api('/api/admin/inventory/items/3/adjust', { method: 'POST', body: { delta: -1000 } }),
    );
    expect(item.quantity).toBe(0);
    expect(item.is_low).toBe(true);
  });

  it('führt bei Filament das Bruttogewicht mit', async () => {
    const item = await json<Item>(
      await api('/api/admin/inventory/items/8/adjust', { method: 'POST', body: { delta: -15 } }),
    );
    expect(item.quantity).toBe(150);
    expect(item.attributes.bruttogewicht_g).toBe(380);
  });

  it('aktualisiert updated_at', async () => {
    await env.DB.prepare("UPDATE items SET updated_at = '2020-01-01T00:00:00Z' WHERE id = 1").run();
    const item = await json<Item>(
      await api('/api/admin/inventory/items/1/adjust', { method: 'POST', body: { delta: 1 } }),
    );
    expect(item.updated_at > '2020-01-01T00:00:00Z').toBe(true);
  });

  it('bleibt bei parallelen Aufrufen konsistent', async () => {
    await Promise.all(
      Array.from({ length: 10 }, () =>
        api('/api/admin/inventory/items/7/adjust', { method: 'POST', body: { delta: -10 } }),
      ),
    );
    const item = await json<Item>(await api('/api/admin/inventory/items/7'));
    expect(item.quantity).toBe(830);
    expect(item.attributes.bruttogewicht_g).toBe(1080);
  });
});

describe('POST /api/admin/inventory/items/:id/weigh', () => {
  it('PETG mit 800 g brutto ergibt 550 g netto', async () => {
    const res = await api('/api/admin/inventory/items/7/weigh', {
      method: 'POST',
      body: { bruttogewicht_g: 800 },
    });
    expect(res.status).toBe(200);
    const item = await json<Item>(res);
    expect(item.quantity).toBe(550);
    expect(item.attributes.bruttogewicht_g).toBe(800);
  });

  it('wird bei Bauteilen mit 400 abgelehnt', async () => {
    const res = await api('/api/admin/inventory/items/1/weigh', {
      method: 'POST',
      body: { bruttogewicht_g: 10 },
    });
    expect(res.status).toBe(400);
    expect((await json<ErrorResponse>(res)).error.code).toBe('validation_error');
  });

  it('braucht ein Leergewicht', async () => {
    await api('/api/admin/inventory/items/8', { method: 'PATCH', body: { attributes: { material: 'PLA' } } });
    const res = await api('/api/admin/inventory/items/8/weigh', {
      method: 'POST',
      body: { bruttogewicht_g: 500 },
    });
    expect(res.status).toBe(400);
    expect((await json<ErrorResponse>(res)).error.message).toContain('empty spool weight');
  });
});

describe('Name beim Anlegen', () => {
  it('Filament ohne Namen: aus Material, Zusatz und Farbe', async () => {
    const res = await api('/api/admin/inventory/items', {
      method: 'POST',
      body: {
        item_type: 'filament',
        attributes: { material: 'PLA', zusatz: 'Basic', farbe_name: 'Weiß', hersteller: 'Bambu Lab' },
      },
    });
    expect(res.status).toBe(201);
    expect((await json<Item>(res)).name).toBe('PLA Basic Weiß');
  });

  it('ein angegebener Name hat Vorrang', async () => {
    const item = await json<Item>(
      await api('/api/admin/inventory/items', {
        method: 'POST',
        body: { item_type: 'filament', name: 'TPU for AMS (68D)', attributes: { material: 'TPU' } },
      }),
    );
    expect(item.name).toBe('TPU for AMS (68D)');
  });

  it('ohne Namen und ohne Material/Farbe bzw. bei Bauteilen: 400 am Namen', async () => {
    for (const body of [{ item_type: 'filament', attributes: { hersteller: 'eSUN' } }, { quantity: 5 }]) {
      const res = await api('/api/admin/inventory/items', { method: 'POST', body });
      expect(res.status).toBe(400);
      const { error } = await json<ErrorResponse>(res);
      expect(error.code).toBe('validation_error');
      expect(error.details?.map((d) => d.path)).toEqual(['name']);
    }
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
      await api('/api/admin/inventory/items', { method: 'POST', body: { ...spule, unit: 'Stk' } }),
    );
    expect(item.quantity).toBe(950);
    expect(item.unit).toBe('g');
  });

  it('PATCH: neues Bruttogewicht bestimmt die Menge', async () => {
    const item = await json<Item>(
      await api('/api/admin/inventory/items/7', {
        method: 'PATCH',
        body: { attributes: { leergewicht_g: 250, bruttogewicht_g: 650 } },
      }),
    );
    expect(item.quantity).toBe(400);
  });

  it('PATCH: ausdrücklich gesetzte Menge gewinnt bei unverändertem Bruttogewicht', async () => {
    const before = await json<Item>(await api('/api/admin/inventory/items/7'));
    const item = await json<Item>(
      await api('/api/admin/inventory/items/7', {
        method: 'PATCH',
        body: { quantity: 500, attributes: before.attributes },
      }),
    );
    expect(item.quantity).toBe(500);
    expect(item.attributes.bruttogewicht_g).toBe(750);
  });

  it('PATCH: geändertes Leergewicht rechnet die Menge neu', async () => {
    const before = await json<Item>(await api('/api/admin/inventory/items/7'));
    const item = await json<Item>(
      await api('/api/admin/inventory/items/7', {
        method: 'PATCH',
        body: { attributes: { ...before.attributes, leergewicht_g: 180 } },
      }),
    );
    expect(item.quantity).toBe(1000);
  });
});

describe('Geschätzter Bestand (stock_level)', () => {
  const schraube = { name: 'Linsenkopfschraube M3×8', category: 'Schrauben', stock_level: 'medium' };

  it('Seed-Teile sind gezählt (stock_level null)', async () => {
    const { items } = await json<{ items: Item[] }>(await api('/api/admin/inventory/items'));
    expect(items.every((i) => i.stock_level === null)).toBe(true);
  });

  it('legt ein geschätztes Teil an; Mittel ist nicht „bald leer“', async () => {
    const res = await api('/api/admin/inventory/items', { method: 'POST', body: schraube });
    expect(res.status).toBe(201);
    const item = await json<Item>(res);
    expect(item).toMatchObject({ stock_level: 'medium', is_low: false, quantity: 0 });
  });

  it('„Wenig“ gilt als bald leer und erscheint bei low=1', async () => {
    const { id } = await json<Item>(
      await api('/api/admin/inventory/items', { method: 'POST', body: schraube }),
    );
    const patched = await json<Item>(
      await api(`/api/admin/inventory/items/${id}`, { method: 'PATCH', body: { stock_level: 'low' } }),
    );
    expect(patched.is_low).toBe(true);
    const { items } = await json<{ items: Item[] }>(await api('/api/admin/inventory/items?low=1'));
    expect(names(items)).toEqual(['Einschmelzgewinde M3', 'Linsenkopfschraube M3×8', 'PLA Orange']);
  });

  it('min_quantity zählt bei geschätztem Bestand nicht', async () => {
    const item = await json<Item>(
      await api('/api/admin/inventory/items/2', { method: 'PATCH', body: { stock_level: 'high' } }),
    );
    expect(item.quantity).toBe(35);
    expect(item.min_quantity).toBe(50);
    expect(item.is_low).toBe(false);
  });

  it('adjust auf geschätztes Teil → 400 mit Hinweis, unbekanntes Teil weiterhin 404', async () => {
    const { id } = await json<Item>(
      await api('/api/admin/inventory/items', { method: 'POST', body: schraube }),
    );
    const res = await api(`/api/admin/inventory/items/${id}/adjust`, { method: 'POST', body: { delta: -1 } });
    expect(res.status).toBe(400);
    expect((await json<ErrorResponse>(res)).error.message).toContain('estimated stock');
    expect(
      (await api('/api/admin/inventory/items/999/adjust', { method: 'POST', body: { delta: -1 } })).status,
    ).toBe(404);
  });

  it('zurück aufs Zählen mit stock_level null und Menge', async () => {
    const { id } = await json<Item>(
      await api('/api/admin/inventory/items', { method: 'POST', body: schraube }),
    );
    const counted = await json<Item>(
      await api(`/api/admin/inventory/items/${id}`, {
        method: 'PATCH',
        body: { stock_level: null, quantity: 120, min_quantity: 30 },
      }),
    );
    expect(counted).toMatchObject({ stock_level: null, quantity: 120, is_low: false });
    const adjusted = await json<Item>(
      await api(`/api/admin/inventory/items/${id}/adjust`, { method: 'POST', body: { delta: -100 } }),
    );
    expect(adjusted).toMatchObject({ quantity: 20, is_low: true });
  });

  it('Filament wird nie geschätzt', async () => {
    const created = await json<Item>(
      await api('/api/admin/inventory/items', {
        method: 'POST',
        body: {
          item_type: 'filament',
          name: 'TPU Klar',
          stock_level: 'low',
          attributes: { leergewicht_g: 200 },
        },
      }),
    );
    expect(created.stock_level).toBeNull();
    const patched = await json<Item>(
      await api('/api/admin/inventory/items/7', { method: 'PATCH', body: { stock_level: 'low' } }),
    );
    expect(patched.stock_level).toBeNull();
  });

  it('lehnt unbekannte Stufen ab', async () => {
    const res = await api('/api/admin/inventory/items', {
      method: 'POST',
      body: { ...schraube, stock_level: 'egal' },
    });
    expect(res.status).toBe(400);
  });
});
