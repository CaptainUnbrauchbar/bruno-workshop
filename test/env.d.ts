// Additional bindings that exist only in the tests (see vitest.config.ts).
import type { D1Migration } from 'cloudflare:test';

declare global {
  namespace Cloudflare {
    interface Env {
      TEST_MIGRATIONS: D1Migration[];
      TEST_SEED: D1Migration[];
      TEST_INVENTORY_MIGRATIONS: D1Migration[];
    }
  }
}
