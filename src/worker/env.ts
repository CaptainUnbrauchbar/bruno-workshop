// Bindings des Workers. `Env` (D1 `DB`, R2 `FILES` und `IMAGES`, Variablen `INVENTORY_URL` und `PUBLIC_BASE_URL`)
// erzeugt `npm run cf-typegen` aus wrangler.jsonc in worker-configuration.d.ts. Nutzer und PINs stehen in D1.
//
// Optional und deshalb hier von Hand typisiert (kein Pflicht-Secret, die App läuft auch ohne):
// - INVENTORY_API_TOKEN: Bearer-Token der Inventar-App (`wrangler secret put INVENTORY_API_TOKEN`).
// - INVENTORY: Service Binding auf den Worker der Inventar-App (nötig, wenn beide auf workers.dev laufen). Steht
//   in wrangler.jsonc, gilt hier aber als optional, damit die App auch ohne ihn (und in Tests) läuft.

import type { SessionUser } from '../shared/schemas';

export type Bindings = Omit<Env, 'INVENTORY'> & {
  INVENTORY_API_TOKEN?: string;
  INVENTORY?: Fetcher;
};

export type AuthMethod = 'session' | 'token';

export type AppEnv = {
  Bindings: Bindings;
  /** Setzt `requireAuth` für alle geschützten Routen. `sessionTokenHash` ist bei API-Tokens leer. */
  Variables: { user: SessionUser; sessionTokenHash: string; authMethod: AuthMethod };
};
