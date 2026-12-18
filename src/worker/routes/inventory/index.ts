// The inventory section: every route that changes something lives under /api/admin/inventory/ and is therefore
// covered by the one rule `app.use('/api/admin/*', requireAdmin)` in src/worker/index.ts. Reading for people with an
// inventory permission lives under /api/inventory/ (`requireInventoryRead`, filtered by kind of item in read.ts).
// test/api/inventory/access.test.ts checks both for every route of the OpenAPI document.

import { createRouter } from '../../lib/openapi';
import categories from './categories';
import images from './images';
import items from './items';
import locations from './locations';
import read from './read';
import transfer from './transfer';
import usage from './usage';

const app = createRouter();

app.route('/', items);
app.route('/', images);
app.route('/', locations);
app.route('/', categories);
app.route('/', transfer);
app.route('/', read);
app.route('/', usage);

export default app;
