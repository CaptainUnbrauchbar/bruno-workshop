// Bindings des Workers. `Env` (D1, R2, vars) erzeugt `npm run cf-typegen` in worker-configuration.d.ts.
// Secrets werden hier von Hand typisiert, weil sie lokal optional sind (siehe .dev.vars.example).

export interface Bindings extends Env {
  /** Login-Passwort/PIN (ab Phase 3). Fehlt es in Produktion, verweigert die API den Zugriff. */
  APP_PASSWORD?: string;
  /** Bearer-Token für Agenten und Skripte (ab Phase 3). */
  API_TOKEN?: string;
  /** Nur lokal: `true` schaltet die Anmeldung ab. */
  AUTH_DISABLED?: string;
}

export type AppEnv = { Bindings: Bindings };
