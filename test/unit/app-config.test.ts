import { describe, expect, it } from 'vitest';
import { escapeHtml, instanceConfig, resolveAppConfig, type AppConfig } from '../../scripts/app-config.ts';
import { appNamesFor } from '../../src/shared/i18n/appNames.ts';

const defaults: AppConfig = {
  language: 'de',
  appName: 'Druckwarteschlange',
  shortName: 'Drucken',
  queueTitle: 'Warteschlange',
  accentColor: 'amber',
};

describe('Einstellungen (app.config.ts + Überschreibungen)', () => {
  it('nimmt ohne Überschreibung die Standardwerte', () => {
    expect(resolveAppConfig(defaults, [{ source: 'leer', json: '  ' }])).toEqual(defaults);
  });

  it('überschreibt einzelne Werte, spätere Quellen gewinnen', () => {
    const config = resolveAppConfig(defaults, [
      {
        source: 'app.config.local.json',
        json: '{"shortName": "Mein Drucker", "queueTitle": "Meine Schlange", "inventoryTitle": "Lager"}',
      },
      { source: 'APP_CONFIG_JSON', json: '{"queueTitle": "Schlange", "accentColor": "blue"}' },
    ]);
    expect(config).toEqual({
      language: 'de',
      appName: 'Druckwarteschlange',
      shortName: 'Mein Drucker',
      queueTitle: 'Schlange',
      inventoryTitle: 'Lager',
      accentColor: 'blue',
    });
  });

  it('meldet Fehler mit Herkunft und Hinweis', () => {
    const resolve = (json: string) => () => resolveAppConfig(defaults, [{ source: 'lokal', json }]);
    expect(resolve('{shortName: x}')).toThrow('lokal: kein gültiges JSON');
    expect(resolve('["x"]')).toThrow('lokal: erwartet ein Objekt');
    expect(resolve('{"shortname": "x"}')).toThrow(/unbekannte Einstellung "shortname".*shortName/);
    expect(resolve('{"appName": ""}')).toThrow('"appName" muss ein nicht leerer Text sein');
    expect(resolve('{"language": "fr"}')).toThrow('"language" muss eine dieser Sprachen sein: en, de');
    expect(resolve('{"shortName": 3}')).toThrow('"shortName" muss ein nicht leerer Text sein');
    expect(resolve('{"inventoryTitle": " "}')).toThrow('"inventoryTitle" muss ein nicht leerer Text sein');
    expect(resolve('{"accentColor": "gelb"}')).toThrow('Unbekannte Akzentfarbe "gelb"');
  });

  it('Namen sind optional und folgen dann der Sprache', () => {
    const config = resolveAppConfig({ language: 'en', accentColor: 'amber' }, [
      { source: 'lokal', json: '{"language": "de", "shortName": "Mein Drucker"}' },
    ]);
    const instance = instanceConfig(config);
    expect(instance).toEqual({
      language: 'de',
      appName: null,
      shortName: 'Mein Drucker',
      queueTitle: null,
      inventoryTitle: null,
    });
    expect(appNamesFor(instance, 'de')).toEqual({
      appName: 'Druckwarteschlange',
      shortName: 'Mein Drucker',
      queueTitle: 'Warteschlange',
      inventoryTitle: 'Inventar',
    });
    expect(appNamesFor(instance, 'en')).toEqual({
      appName: 'Print Queue',
      shortName: 'Mein Drucker',
      queueTitle: 'Queue',
      inventoryTitle: 'Inventory',
    });
  });

  it('a fixed inventoryTitle holds in every language', () => {
    const instance = instanceConfig({ language: 'en', inventoryTitle: 'Lager', accentColor: 'amber' });
    expect(appNamesFor(instance, 'en').inventoryTitle).toBe('Lager');
    expect(appNamesFor(instance, 'de').inventoryTitle).toBe('Lager');
  });

  it('maskiert Namen für index.html', () => {
    expect(escapeHtml(`Tom & Lea's <Drucker>`)).toBe('Tom &#38; Lea&#39;s &#60;Drucker&#62;');
  });
});
