// Client-Logik (src/client/lib) liest Texte und Sprache aus dem Sprach-Store. Die Testdaten sind deutsch, deshalb
// laufen die Unit-Tests mit Deutsch; Tests für Englisch schalten mit `i18n.use('en', en)` um.
import { beforeEach } from 'vitest';
import { de } from '../../src/client/i18n/de';
import { i18n } from '../../src/client/i18n/index';

beforeEach(() => i18n.use('de', de));
