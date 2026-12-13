import { describe, expect, it } from 'vitest';
import {
  buildJobBody,
  emptyForm,
  errorsFromDetails,
  formFromJob,
  isHttpUrl,
  normalizeUrl,
} from '../../../src/client/lib/jobForm';
import { makeJob } from '../fixtures';
import { DE } from './messages';

describe('Links', () => {
  it('normalizeUrl ergänzt https://', () => {
    expect(normalizeUrl(' printables.com/model/1 ')).toBe('https://printables.com/model/1');
    expect(normalizeUrl('http://x.de')).toBe('http://x.de');
    expect(normalizeUrl('javascript:alert(1)')).toBe('javascript:alert(1)');
    expect(normalizeUrl('')).toBe('');
  });

  it('isHttpUrl', () => {
    expect(isHttpUrl('https://printables.com/model/1')).toBe(true);
    expect(isHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isHttpUrl('https://localhost')).toBe(false);
    expect(isHttpUrl('kein link')).toBe(false);
  });
});

describe('buildJobBody', () => {
  it('3D: entfernt Papierfelder, leere Links und leere Texte', () => {
    const values = {
      ...emptyForm('3d'),
      title: ' Halter ',
      description: ' Für den Lenker ',
      quantity: '3',
      material: ' PETG ',
      color: '',
      links: ['', 'printables.com/model/1', '  '],
      needed_by: '2026-12-20',
    };
    const { body, errors } = buildJobBody(values, DE);
    expect(errors).toEqual({});
    expect(body).toEqual({
      printer: '3d',
      title: 'Halter',
      description: 'Für den Lenker',
      quantity: 3,
      links: [{ url: 'https://printables.com/model/1', label: null }],
      needed_by: '2026-12-20',
      material: 'PETG',
      color: null,
      color_hex: null,
      spool_id: null,
      paper_size: null,
      color_mode: null,
      duplex: null,
    });
  });

  it('3D: Spule und Farbwert gehen mit, ungültiger Farbwert nicht; Papier verwirft beides', () => {
    const base = { ...emptyForm('3d'), title: 'x', description: 'y', color: 'Schwarz', spool_id: 7 };
    expect(buildJobBody({ ...base, color_hex: '#1A1A1A' }, DE).body).toMatchObject({
      spool_id: 7,
      color_hex: '#1A1A1A',
    });
    expect(buildJobBody({ ...base, color_hex: 'schwarz' }, DE).body).toMatchObject({
      spool_id: 7,
      color_hex: null,
    });
    expect(buildJobBody({ ...base, printer: 'paper', color_hex: '#1A1A1A' }, DE).body).toMatchObject({
      spool_id: null,
      color_hex: null,
    });
  });

  it('Papier: Format, Farbe, beidseitig', () => {
    const { body } = buildJobBody(
      {
        ...emptyForm('paper'),
        title: 'Rezept',
        description: 'Eine Seite',
        material: 'PLA',
        color_mode: 'color',
        duplex: true,
      },
      DE,
    );
    expect(body).toMatchObject({
      material: null,
      paper_size: 'A4',
      color_mode: 'color',
      duplex: true,
      needed_by: null,
    });
  });

  it('meldet Fehler je Feld und Link-Zeile', () => {
    const { body, errors } = buildJobBody(
      {
        ...emptyForm(),
        title: ' ',
        quantity: '0',
        links: ['https://ok.de', 'kein link'],
      },
      DE,
    );
    expect(body).toBeNull();
    expect(Object.keys(errors).sort()).toEqual(['description', 'links.1', 'quantity', 'title']);
  });
});

describe('formFromJob und errorsFromDetails', () => {
  it('übernimmt einen Auftrag ins Formular', () => {
    const values = formFromJob(
      makeJob({
        printer: 'paper',
        quantity: 2,
        paper_size: 'A3',
        duplex: true,
        links: [{ url: 'https://a.de', label: null }],
      }),
    );
    expect(values).toMatchObject({
      printer: 'paper',
      quantity: '2',
      paper_size: 'A3',
      duplex: true,
      links: ['https://a.de'],
    });
    expect(formFromJob(makeJob()).links).toEqual(['']);
  });

  it('ordnet Server-Fehler den Formularzeilen zu (leere Links übersprungen)', () => {
    const values = { ...emptyForm(), links: ['', 'https://a.de', '', 'https://b.de'] };
    const errors = errorsFromDetails(
      [
        { path: 'links.1.url', message: 'Link kaputt' },
        { path: 'title', message: 'Titel fehlt' },
      ],
      values,
    );
    expect(errors).toEqual({ 'links.3': 'Link kaputt', title: 'Titel fehlt' });
  });
});
