// The inventory section: every route lives under /api/admin/inventory/ and is therefore covered by the one rule
// `app.use('/api/admin/*', requireAdmin)` in src/worker/index.ts. test/api/inventory/access.test.ts checks that for
// every route of the OpenAPI document.

import { createRouter } from '../../lib/openapi';
import categories from './categories';
import images from './images';
import items from './items';
import locations from './locations';
import transfer from './transfer';

const app = createRouter();

app.route('/', items);
app.route('/', images);
app.route('/', locations);
app.route('/', categories);
app.route('/', transfer);

export default app;
