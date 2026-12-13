// Bindings des Workers. `Env` (D1, R2, Variablen und die Pflicht-Secrets APP_PASSWORD, API_TOKEN und
// SESSION_SECRET) erzeugt `npm run cf-typegen` aus wrangler.jsonc in worker-configuration.d.ts.
//
// - APP_PASSWORD: Login-Passwort/PIN, solange in der App kein anderes gesetzt ist; ein neuer Wert setzt das
//   Passwort zurück. Leer oder nicht gesetzt → API verweigert den Zugriff (503, fail closed).
// - API_TOKEN: Bearer-Token für Agenten und Skripte.
// - SESSION_SECRET: langer Zufallswert (mind. 32 Zeichen), signiert die Session-Cookies und schützt den Hash
//   des in der App gesetzten Passworts. Fehlt er oder ist er zu kurz → 503.
// - AUTH_DISABLED: nur lokal `true` (per .dev.vars), schaltet die Anmeldung ab.
// - PUBLIC_BASE_URL: Basis-URL der QR-Etiketten, leer = Adresse der App.

export type Bindings = Env;

export type AppEnv = { Bindings: Bindings };
