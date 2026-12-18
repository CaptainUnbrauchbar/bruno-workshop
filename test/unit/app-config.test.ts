import { describe, expect, it } from 'vitest';
import { escapeHtml, instanceConfig, resolveAppConfig, type AppConfig } from '../../scripts/app-config.ts';
import { appNamesFor } from '../../src/shared/i18n/appNames.ts';

const defaults: AppConfig = {
  language: 'de',
  appName: 'Werkstatt',
  shortName: 'Drucken',
  queueTitle: 'Warteschlange',
  accentColor: 'amber',
};

describe('settings (app.config.ts + overrides)', () => {
  it('takes the defaults without an override', () => {
    expect(resolveAppConfig(defaults, [{ source: 'leer', json: '  ' }])).toEqual(defaults);
  });

  it('overrides single values, later sources win', () => {
    const config = resolveAppConfig(defaults, [
      {
        source: 'app.config.local.json',
        json: '{"shortName": "Mein Drucker", "queueTitle": "Meine Schlange", "inventoryTitle": "Lager"}',
      },
      { source: 'APP_CONFIG_JSON', json: '{"queueTitle": "Schlange", "accentColor": "blue"}' },
    ]);
    expect(config).toEqual({
      language: 'de',
      appName: 'Werkstatt',
      shortName: 'Mein Drucker',
      queueTitle: 'Schlange',
      inventoryTitle: 'Lager',
      accentColor: 'blue',
    });
  });

  it('reports errors with origin and hint', () => {
    const resolve = (json: string) => () => resolveAppConfig(defaults, [{ source: 'local', json }]);
    expect(resolve('{shortName: x}')).toThrow('local: not valid JSON');
    expect(resolve('["x"]')).toThrow('local: expected an object');
    expect(resolve('{"shortname": "x"}')).toThrow(/unknown setting "shortname".*shortName/);
    expect(resolve('{"appName": ""}')).toThrow('"appName" must be a non-empty text');
    expect(resolve('{"language": "fr"}')).toThrow('"language" must be one of these languages: en, de');
    expect(resolve('{"shortName": 3}')).toThrow('"shortName" must be a non-empty text');
    expect(resolve('{"inventoryTitle": " "}')).toThrow('"inventoryTitle" must be a non-empty text');
    expect(resolve('{"adminName": ""}')).toThrow('"adminName" must be a non-empty text');
    expect(resolve('{"adminName": 7}')).toThrow('"adminName" must be a non-empty text');
    expect(resolve(`{"adminName": "${'x'.repeat(61)}"}`)).toThrow(
      '"adminName" must be at most 60 characters',
    );
    expect(resolve('{"accentColor": "gelb"}')).toThrow('unknown accent colour "gelb"');
  });

  it('takes the texts of the sign-in page, trimmed, sentences up to 160 characters', () => {
    const config = resolveAppConfig(defaults, [
      {
        source: 'local',
        json: JSON.stringify({
          loginTitle: ' Werkstatt ',
          loginTagline: 'Druckaufträge einreichen und verfolgen',
          loginFooter: 'x'.repeat(120),
        }),
      },
    ]);
    expect(instanceConfig(config)).toMatchObject({
      loginTitle: 'Werkstatt',
      loginTagline: 'Druckaufträge einreichen und verfolgen',
      loginFooter: 'x'.repeat(120),
    });
    const resolve = (json: string) => () => resolveAppConfig(defaults, [{ source: 'local', json }]);
    expect(resolve('{"loginFooter": ""}')).toThrow('"loginFooter" must be a non-empty text');
    expect(resolve(`{"loginTagline": "${'x'.repeat(161)}"}`)).toThrow(
      '"loginTagline" must be at most 160 characters',
    );
  });

  it('names are optional and then follow the language', () => {
    const config = resolveAppConfig({ language: 'en', accentColor: 'amber' }, [
      { source: 'local', json: '{"language": "de", "shortName": "Mein Drucker"}' },
    ]);
    const instance = instanceConfig(config);
    expect(instance).toEqual({
      language: 'de',
      appName: null,
      shortName: 'Mein Drucker',
      queueTitle: null,
      inventoryTitle: null,
      adminName: null,
      loginTitle: null,
      loginTagline: null,
      loginFooter: null,
    });
    expect(appNamesFor(instance, 'de')).toEqual({
      appName: 'bruno workshop',
      shortName: 'Mein Drucker',
      queueTitle: 'Warteschlange',
      inventoryTitle: 'Inventar',
    });
    expect(appNamesFor(instance, 'en')).toEqual({
      appName: 'bruno workshop',
      shortName: 'Mein Drucker',
      queueTitle: 'Queue',
      inventoryTitle: 'Inventory',
    });
  });

  it('the default names are the brand in every language, only the headings are translated', () => {
    const instance = instanceConfig({ language: 'en', accentColor: 'amber' });
    expect(appNamesFor(instance, 'en')).toEqual({
      appName: 'bruno workshop',
      shortName: 'bruno',
      queueTitle: 'Queue',
      inventoryTitle: 'Inventory',
    });
    expect(appNamesFor(instance, 'de')).toEqual({
      appName: 'bruno workshop',
      shortName: 'bruno',
      queueTitle: 'Warteschlange',
      inventoryTitle: 'Inventar',
    });
  });

  it('a fixed inventoryTitle holds in every language', () => {
    const instance = instanceConfig({ language: 'en', inventoryTitle: 'Lager', accentColor: 'amber' });
    expect(appNamesFor(instance, 'en').inventoryTitle).toBe('Lager');
    expect(appNamesFor(instance, 'de').inventoryTitle).toBe('Lager');
  });

  it('adminName is optional, trimmed and the same in every language', () => {
    const base = { language: 'en', accentColor: 'amber' } as const;
    expect(instanceConfig(resolveAppConfig(base, [])).adminName).toBeNull();
    const config = resolveAppConfig(base, [{ source: 'local', json: '{"adminName": " Alex "}' }]);
    expect(instanceConfig(config).adminName).toBe('Alex');
  });

  it('escapes names for index.html', () => {
    expect(escapeHtml(`Tom & Lea's <Drucker>`)).toBe('Tom &#38; Lea&#39;s &#60;Drucker&#62;');
  });
});
