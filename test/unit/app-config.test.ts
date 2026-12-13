import { describe, expect, it } from 'vitest';
import { escapeHtml, resolveAppConfig, type AppConfig } from '../../scripts/app-config.ts';

const defaults: AppConfig = {
  appName: 'Werkstatt-Inventar',
  shortName: 'Inventar',
  inventoryTitle: 'Inventar',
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
        json: '{"shortName": "Mein Lager", "appName": "Meine Werkstatt", "inventoryTitle": "Lager"}',
      },
      { source: 'APP_CONFIG_JSON', json: '{"appName": "Toms Werkstatt", "accentColor": "blue"}' },
    ]);
    expect(config).toEqual({
      appName: 'Toms Werkstatt',
      shortName: 'Mein Lager',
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
    expect(resolve('{"shortName": 3}')).toThrow('"shortName" muss ein nicht leerer Text sein');
    expect(resolve('{"inventoryTitle": " "}')).toThrow('"inventoryTitle" muss ein nicht leerer Text sein');
    expect(resolve('{"accentColor": "gelb"}')).toThrow('Unbekannte Akzentfarbe "gelb"');
  });

  it('maskiert Namen für index.html', () => {
    expect(escapeHtml(`Tom & Lea's <Werkstatt>`)).toBe('Tom &#38; Lea&#39;s &#60;Werkstatt&#62;');
  });
});
