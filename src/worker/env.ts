// Bindings des Workers. `Env` (D1, R2, Variablen und die Pflicht-Secrets APP_PASSWORD und API_TOKEN) erzeugt
// `npm run cf-typegen` aus wrangler.jsonc in worker-configuration.d.ts.
//
// - APP_PASSWORD: Login-Passwort/PIN. Leer oder nicht gesetzt → API verweigert den Zugriff (503, fail closed).
// - API_TOKEN: Bearer-Token für Agenten und Skripte.
// - AUTH_DISABLED: nur lokal `true` (per .dev.vars), schaltet die Anmeldung ab.
// - PUBLIC_BASE_URL: Basis-URL der QR-Etiketten, leer = Adresse der App.

export type Bindings = Env;

export type AppEnv = { Bindings: Bindings };
