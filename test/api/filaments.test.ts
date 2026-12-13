// Filament: Spulen aus der Inventar-App, Auswahl im Auftrag, Verbrauch beim Fertigmelden.
// These tests cover the old HTTP integration, which stays active while INVENTORY_URL is set and the flag
// `inventory_migrated` is not. The app's own tables (the default) and the switch: inventory/spools.test.ts.
import { describe, expect, it } from 'vitest';
import type { ErrorResponse, FilamentOverview, Job } from '../../src/shared/schemas';
import {
  INVENTORY_ENV,
  SAMPLE,
  call,
  fakeInventory,
  json,
  loginAs,
  stubOutbound,
  type CallInit,
  type FakeItem,
} from './helpers';

const PHOTO = '0b8f6c1e-6d1a-4c55-9a7e-2f1d3b4c5a6e.webp';

const spools = (): FakeItem[] => [
  {
    id: 7,
    name: 'PLA Schwarz',
    item_type: 'filament',
    quantity: 812,
    price: 22.99,
    image_key: `items/7/${PHOTO}`,
    attributes: {
      material: 'PLA',
      farbe_name: 'Schwarz',
      farbe_hex: '#1a1a1a',
      hersteller: 'Prusament',
      nenngewicht_g: 1000,
    },
  },
  {
    id: 8,
    name: 'PETG Rot',
    item_type: 'filament',
    quantity: 240,
    price: null,
    image_key: '../../api/items',
    attributes: { material: ' PETG  Matte ', farbe_name: 'Rot', farbe_hex: 'rot', nenngewicht_g: 1000 },
  },
  { id: 9, name: 'PLA leer', item_type: 'filament', quantity: 0, price: 20, attributes: { material: 'PLA' } },
  { id: 10, name: 'Schrauben M3', item_type: 'part', quantity: 100, price: 0.04, attributes: {} },
];

const overview = async (env?: typeof INVENTORY_ENV) =>
  json<FilamentOverview>(await call('/api/filaments', { cookie: await loginAs('max'), env }));

const patch = (cookie: string, id: number, body: unknown) =>
  call(`/api/admin/jobs/${id}`, { method: 'PATCH', cookie, body, env: INVENTORY_ENV });

describe('GET /api/filaments', () => {
  it('without INVENTORY_URL: spools from the own tables, nothing is fetched', async () => {
    const calls = stubOutbound(() => new Response('unexpected', { status: 599 }));
    const result = await overview();
    expect(result).toMatchObject({ connected: true, error: null });
    expect(result.spools.map((s) => s.id)).toEqual([7, 8]);
    expect(calls).toHaveLength(0);
  });

  it('Spulen mit Rest, Preis je kg aus Spulenpreis und Nenngewicht', async () => {
    const calls = stubOutbound(fakeInventory(spools()));
    const result = await overview(INVENTORY_ENV);
    expect(result.connected).toBe(true);
    expect(result.spools).toEqual([
      {
        id: 8,
        name: 'PETG Rot',
        material: 'PETG Matte', // wie im Inventar, nur Leerraum bereinigt
        color_name: 'Rot',
        color_hex: null,
        manufacturer: null,
        remaining_g: 240,
        price_per_kg: null,
        image_url: null, // Key mit „..“ wird verworfen
      },
      {
        id: 7,
        name: 'PLA Schwarz',
        material: 'PLA',
        color_name: 'Schwarz',
        color_hex: '#1A1A1A',
        manufacturer: 'Prusament',
        remaining_g: 812,
        price_per_kg: 22.99,
        image_url: `/api/filaments/7/image/${PHOTO}`,
      },
    ]);
    expect(calls[0]?.url).toBe('https://inventar.test/api/items?type=filament');
    // Zweiter Aufruf aus dem Cache
    await overview(INVENTORY_ENV);
    expect(calls).toHaveLength(1);
  });

  it('Inventar lehnt ab oder ist weg: nicht verbunden, mit Grund', async () => {
    stubOutbound(() => new Response('nein', { status: 401 }));
    const denied = await overview(INVENTORY_ENV);
    expect(denied.connected).toBe(false);
    expect(denied.error).toContain('INVENTORY_API_TOKEN');
  });

  it('schickt das Token der Inventar-App mit', async () => {
    const calls = stubOutbound(fakeInventory(spools()));
    await call('/api/filaments', {
      cookie: await loginAs('max'),
      env: { ...INVENTORY_ENV, INVENTORY_API_TOKEN: 'geheim' },
    });
    expect(calls[0]?.headers.get('Authorization')).toBe('Bearer geheim');
  });

  it('geht über den Service Binding, aber nicht bei localhost', async () => {
    const viaBinding: string[] = [];
    const binding = {
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        viaBinding.push(new Request(input, init).url);
        return Response.json({ items: [] });
      },
    } as unknown as Fetcher;
    const direct = stubOutbound(() => Response.json({ items: [] }));
    const cookie = await loginAs('max');

    await call('/api/filaments', { cookie, env: { ...INVENTORY_ENV, INVENTORY: binding } });
    expect(viaBinding).toEqual(['https://inventar.test/api/items?type=filament']);
    expect(direct).toHaveLength(0);

    await call('/api/filaments', {
      cookie,
      env: { INVENTORY_URL: 'http://localhost:5173', INVENTORY: binding },
    });
    expect(direct.map((c) => c.url)).toEqual(['http://localhost:5173/api/items?type=filament']);
    expect(viaBinding).toHaveLength(1);
  });
});

describe('GET /api/filaments/:id/image/:name', () => {
  const image = async (path: string, env: CallInit['env'] = INVENTORY_ENV) =>
    call(path, { cookie: await loginAs('max'), env });

  it('reicht das Foto der Spule mit Token durch', async () => {
    const calls = stubOutbound(fakeInventory(spools()));
    const res = await image(`/api/filaments/7/image/${PHOTO}`, {
      ...INVENTORY_ENV,
      INVENTORY_API_TOKEN: 'geheim',
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/webp');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(SAMPLE.webp);
    const photo = calls.find((c) => c.url.includes('/api/images/'));
    expect(photo?.url).toBe(`https://inventar.test/api/images/items/7/${PHOTO}`);
    expect(photo?.headers.get('Authorization')).toBe('Bearer geheim');
  });

  it('404 bei veraltetem Namen, Spule ohne Foto, fremdem Teil oder ohne Inventar-App', async () => {
    const calls = stubOutbound(fakeInventory(spools()));
    expect((await image('/api/filaments/7/image/alt.webp')).status).toBe(404);
    expect((await image('/api/filaments/8/image/items.webp')).status).toBe(404);
    expect((await image(`/api/filaments/10/image/${PHOTO}`)).status).toBe(404);
    expect((await image(`/api/filaments/abc/image/${PHOTO}`)).status).toBe(404);
    expect(calls.some((c) => c.url.includes('/api/images/'))).toBe(false);
    expect((await image(`/api/filaments/7/image/${PHOTO}`, { INVENTORY_URL: '' })).status).toBe(404);
  });

  it('nur angemeldet; Inventar liefert kein Bild → 502', async () => {
    const inventory = fakeInventory(spools());
    stubOutbound((c) =>
      c.url.includes('/api/images/')
        ? new Response('<html>', { headers: { 'Content-Type': 'text/html' } })
        : inventory(c),
    );
    expect((await call(`/api/filaments/7/image/${PHOTO}`, { env: INVENTORY_ENV })).status).toBe(401);
    expect((await image(`/api/filaments/7/image/${PHOTO}`)).status).toBe(502);
  });
});

describe('Spule im Auftrag', () => {
  it('3D speichert Spule und Farbwert, Papier verwirft sie', async () => {
    const cookie = await loginAs('max');
    const job = await json<Job>(
      await call('/api/jobs', {
        method: 'POST',
        cookie,
        body: {
          printer: '3d',
          title: 'Clip',
          description: 'x',
          material: 'PLA',
          color: 'Schwarz',
          spool_id: 7,
          color_hex: '#1a1a1a',
        },
      }),
    );
    expect(job).toMatchObject({ spool_id: 7, color_hex: '#1A1A1A' });

    const paper = await json<Job>(
      await call(`/api/jobs/${job.id}`, {
        method: 'PATCH',
        cookie,
        body: { printer: 'paper', paper_size: 'A4' },
      }),
    );
    expect(paper).toMatchObject({ spool_id: null, color_hex: null, material: null });

    const bad = await call('/api/jobs', {
      method: 'POST',
      cookie,
      body: { printer: '3d', title: 'x', description: 'x', color_hex: 'schwarz' },
    });
    expect(bad.status).toBe(400);
  });
});

describe('Verbrauch beim Fertigmelden', () => {
  it('zieht von der Spule ab und rechnet die Kosten mit dem Spulenpreis', async () => {
    const items = spools();
    const calls = stubOutbound(fakeInventory(items));
    const admin = await loginAs('admin');
    const res = await patch(admin, 1, { status: 'done', filament: { spool_id: 7, grams: 25, deduct: true } });
    expect(res.status).toBe(200);
    expect(await json<Job>(res)).toMatchObject({
      status: 'done',
      spool_id: 7,
      filament_used_g: 25,
      filament_cost_eur: 0.57,
      filament_deducted: true,
    });
    const adjust = calls.find((c) => c.method === 'POST');
    expect(adjust?.url).toBe('https://inventar.test/api/items/7/adjust');
    expect(JSON.parse(new TextDecoder().decode(adjust?.body))).toEqual({ delta: -25 });
    expect(items[0]?.quantity).toBe(787);

    // Besitzer sieht Verbrauch und Kosten
    const own = await json<Job>(await call('/api/jobs/1', { cookie: await loginAs('max') }));
    expect(own).toMatchObject({ filament_used_g: 25, filament_cost_eur: 0.57 });

    // Nicht doppelt abziehen, korrigieren ohne Abzug geht
    const again = await patch(admin, 1, { filament: { spool_id: 7, grams: 30, deduct: true } });
    expect(again.status).toBe(409);
    const fixed = await json<Job>(
      await patch(admin, 1, { filament: { spool_id: 7, grams: 30, deduct: false } }),
    );
    expect(fixed).toMatchObject({ filament_used_g: 30, filament_cost_eur: 0.69, filament_deducted: true });
    expect(items[0]?.quantity).toBe(787);
  });

  it('without a spool: cost from the typical price of the material, nothing deducted', async () => {
    const admin = await loginAs('admin');
    const job = await json<Job>(
      await call('/api/admin/jobs/3', {
        method: 'PATCH',
        cookie: admin,
        body: { status: 'done', filament: { spool_id: null, grams: 10, deduct: false } },
      }),
    );
    expect(job).toMatchObject({ filament_used_g: 10, filament_cost_eur: 0.2, filament_deducted: false });
  });

  it('Inventar-Fehler beim Abziehen: 502, Auftrag unverändert', async () => {
    const items = spools();
    const inventory = fakeInventory(items);
    stubOutbound((c) => (c.method === 'POST' ? new Response('kaputt', { status: 500 }) : inventory(c)));
    const admin = await loginAs('admin');
    const res = await patch(admin, 1, { status: 'done', filament: { spool_id: 7, grams: 25, deduct: true } });
    expect(res.status).toBe(502);
    expect((await json<ErrorResponse>(res)).error.code).toBe('inventory_unavailable');
    const job = await json<Job>(await call('/api/jobs/1', { cookie: admin }));
    expect(job).toMatchObject({ status: 'printing', filament_used_g: null, filament_deducted: false });
  });

  it('prüft Eingaben: Papier, fehlende Spule, unbekannte Spule', async () => {
    stubOutbound(fakeInventory(spools()));
    const admin = await loginAs('admin');
    expect((await patch(admin, 5, { filament: { spool_id: null, grams: 5, deduct: false } })).status).toBe(
      400,
    );
    expect((await patch(admin, 1, { filament: { spool_id: null, grams: 5, deduct: true } })).status).toBe(
      400,
    );
    expect((await patch(admin, 1, { filament: { spool_id: 99, grams: 5, deduct: true } })).status).toBe(400);
    expect((await patch(admin, 1, { filament: { spool_id: 7, grams: -1, deduct: false } })).status).toBe(400);
  });
});
