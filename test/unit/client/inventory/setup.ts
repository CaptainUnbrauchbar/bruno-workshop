// The DOM-free logic of the inventory (src/client/lib/inventory) reads texts and language from the language store.
// Its test data is German, so these tests run with German; tests for English switch with `i18n.use('en', EN)`.
// Imported by every test file of this folder.
import { beforeEach } from 'vitest';
import { i18n } from '../../../../src/client/i18n';
import { DE } from '../messages';

beforeEach(() => i18n.use('de', DE));
