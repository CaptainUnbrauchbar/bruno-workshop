// Bindings des Workers. `Env` (D1, R2, Variablen und die Pflicht-Secrets APP_PASSWORD und SESSION_SECRET)
// erzeugt `npm run cf-typegen` aus wrangler.jsonc in worker-configuration.d.ts.
//
// - APP_PASSWORD: Login-Passwort/PIN, solange in der App kein anderes gesetzt ist; ein neuer Wert setzt das
//   Passwort zurück. Leer oder nicht gesetzt → API verweigert den Zugriff (503, fail closed).
// - API_TOKEN: früheres Pflicht-Secret für Agenten. Gilt übergangsweise weiter als Bearer-Token, solange es
//   gesetzt ist (die Druckwarteschlange liest damit Filamente). Neue Tokens legt man in der App an
//   (Tabelle `api_tokens`). Nicht mehr in wrangler.jsonc deklariert, deshalb hier von Hand typisiert.
// - SESSION_SECRET: langer Zufallswert (mind. 32 Zeichen), signiert die Session-Cookies und schützt den Hash
//   des in der App gesetzten Passworts. Fehlt er oder ist er zu kurz → 503.
// - AUTH_DISABLED: nur lokal `true` (per .dev.vars), schaltet die Anmeldung ab.
// - PUBLIC_BASE_URL: Basis-URL der QR-Etiketten, leer = Adresse der App.

import type { AuthMethod } from './lib/auth';

export type Bindings = Env & { API_TOKEN?: string };

/** `authMethod` setzt `requireAuth` (nicht auf den öffentlichen Pfaden). */
export type AppEnv = { Bindings: Bindings; Variables: { authMethod: AuthMethod } };
