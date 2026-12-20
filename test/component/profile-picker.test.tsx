// The profile of a slicing (AP-61) as OrcaSlicer names it: layer height buttons with the number only, the variant
// (High Quality, Balanced Quality, Standard – the same in both languages), tree supports; combinations the server does
// not have for the printer's nozzle are disabled. The summary names it "0.16 mm High Quality"; the nozzle shows as
// information.
import { fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { SlicingProfile } from '../../src/shared/bridgeSlicing';
import { NozzleInfo } from '../../src/client/components/slicing/NozzleInfo';
import {
  plainPresetName,
  ProfilePicker,
  profileTexts,
  profileTextsOfName,
  variantLabel,
} from '../../src/client/components/slicing/ProfilePicker';
import { DE, EN } from '../unit/client/messages';
import { NOZZLE_PROFILES, orca } from '../unit/client/nozzleProfiles';
import { renderApp, useLanguage } from './harness';

function Harness({ profiles, start }: { profiles: SlicingProfile[]; start: string }) {
  const [value, setValue] = useState(start);
  return (
    <>
      <ProfilePicker profiles={profiles} value={value} onChange={setValue} />
      <output data-testid="value">{value}</output>
    </>
  );
}

const pressed = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-pressed');
const disabled = (name: string) => (screen.getByRole('button', { name }) as HTMLButtonElement).disabled;

describe('ProfilePicker', () => {
  it('shows the layer heights as numbers only, and disables what the nozzle does not have', () => {
    renderApp(<Harness profiles={NOZZLE_PROFILES['0.4']} start={orca(0.2, 'high_quality', true).id} />);
    for (const name of ['0.16 mm', '0.20 mm', '0.24 mm'])
      expect(screen.getByRole('button', { name })).toBeTruthy();
    expect(screen.queryByText('Fine')).toBeNull();
    expect(screen.queryByText('Draft')).toBeNull();
    // Never the server's file name.
    expect(screen.queryByText(/@BBL P2S|\(server\)/, { ignore: 'script, style, output' })).toBeNull();
    expect(pressed('0.20 mm')).toBe('true');
    expect(pressed('High Quality')).toBe('true');
    expect(screen.queryByRole('button', { name: 'Balanced Quality' })).toBeNull();

    // 0.24 mm exists in Standard only: picked by itself, High Quality disabled.
    fireEvent.click(screen.getByRole('button', { name: '0.24 mm' }));
    expect(screen.getByTestId('value').textContent).toBe(orca(0.24, 'standard', true).id);
    expect(pressed('Standard')).toBe('true');
    expect(disabled('High Quality')).toBe(true);

    fireEvent.click(screen.getByRole('switch', { name: /Tree supports/ }));
    expect(screen.getByTestId('value').textContent).toBe(orca(0.24, 'standard', false).id);
  });

  it('offers the three variants of the 0.2 nozzle, each at its layer height', () => {
    renderApp(<Harness profiles={NOZZLE_PROFILES['0.2']} start={orca(0.1, 'standard', true, 0.2).id} />);
    expect(screen.getByRole('button', { name: 'Balanced Quality' })).toBeTruthy();
    expect(disabled('High Quality')).toBe(true);
    expect(disabled('Balanced Quality')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '0.12 mm' }));
    expect(screen.getByTestId('value').textContent).toBe(orca(0.12, 'balanced_quality', true, 0.2).id);
    expect(disabled('Standard')).toBe(true);
  });

  it('keeps the variants’ names in German', () => {
    useLanguage('de');
    renderApp(
      <Harness profiles={NOZZLE_PROFILES['0.6']} start={orca(0.24, 'balanced_quality', true, 0.6).id} />,
    );
    expect(screen.getByRole('button', { name: '0,24 mm' })).toBeTruthy();
    expect(pressed('Balanced Quality')).toBe('true');
    expect(screen.getByText('Variante')).toBeTruthy();
  });
});

describe('profileTexts', () => {
  it('names a server preset as OrcaSlicer does, tree supports on their own line', () => {
    expect(profileTexts(orca(0.16, 'high_quality', true), EN)).toEqual({
      title: '0.16 mm High Quality',
      supports: 'Tree supports',
      base: null,
    });
    useLanguage('de');
    expect(profileTexts(orca(0.12, 'balanced_quality', false, 0.2), DE)).toEqual({
      title: '0,12 mm Balanced Quality',
      supports: 'Ohne Stützen',
      base: null,
    });
  });

  it('keeps an own profile’s name, with the OrcaSlicer preset it builds on', () => {
    const mine: SlicingProfile = {
      ...orca(0.2, 'standard', true),
      id: 'desktop:Hooks',
      name: 'Hooks',
      source: 'desktop',
      variant: undefined,
      inherits: '0.20mm Standard @BBL P2S',
    };
    useLanguage('de');
    expect(profileTexts(mine, DE)).toEqual({
      title: 'Hooks',
      supports: '0,20 mm · Baumstützen',
      base: '0.20mm Standard @BBL P2S',
    });
  });

  it('never shows the server’s file name, also without facets', () => {
    const bare: SlicingProfile = {
      ...orca(0.2, 'high_quality', true),
      layer_height_mm: null,
      variant: null,
      speed: null,
    };
    expect(profileTexts(bare, EN).title).toBe('0.20mm High Quality');
    expect(plainPresetName('0.30mm Standard @BBL P2S 0.6 nozzle - tree supports (server)')).toBe(
      '0.30mm Standard',
    );
    expect(plainPresetName('My own (server)')).toBe('My own');
  });

  it('says "Supports" for an own profile with normal supports', () => {
    const mine: SlicingProfile = {
      ...orca(0.2, 'standard', true),
      id: 'desktop:Hooks',
      name: 'Hooks',
      source: 'desktop',
      variant: undefined,
      support_type: 'normal(auto)',
      tree_supports: false,
    };
    expect(profileTexts(mine, EN).supports).toBe('0.20 mm · Supports');
    useLanguage('de');
    expect(profileTexts(mine, DE).supports).toBe('0,20 mm · Stützen');
  });

  it('names a slicing’s profile the list no longer has from its name, never the file name', () => {
    const gone = { id: 'server:x', name: '0.30mm Standard @BBL P2S 0.6 nozzle - tree supports (server)' };
    expect(profileTextsOfName(gone, EN)).toEqual({ title: '0.30 mm Standard', supports: 'Tree supports' });
    expect(
      profileTextsOfName(
        { id: 'server:y', name: '0.12mm Balanced Quality @BBL P2S 0.2 nozzle (server)' },
        EN,
      ),
    ).toEqual({ title: '0.12 mm Balanced Quality', supports: 'No supports' });
    expect(profileTextsOfName({ id: 'server:z', name: 'Odd @BBL P2S (server)' }, EN).title).toBe('Odd');
    expect(profileTextsOfName({ id: 'desktop:Hooks', name: 'Hooks' }, EN)).toEqual({
      title: 'Hooks',
      supports: null,
    });
  });

  it('words a variant a newer bridge names', () => {
    expect(variantLabel('ultra_fine', EN)).toBe('Ultra Fine');
    expect(variantLabel('standard', DE)).toBe('Standard');
  });
});

describe('NozzleInfo', () => {
  it('shows the nozzle, HF for a high-flow one', () => {
    renderApp(<NozzleInfo nozzle={{ diameter_mm: 0.8, flow: 'high_flow', known: true }} row />);
    expect(screen.getByText('Nozzle')).toBeTruthy();
    expect(screen.getByText('0.8 mm')).toBeTruthy();
    expect(screen.getByText('HF')).toBeTruthy();
  });

  it('says when the printer has not reported its nozzle, in German too', () => {
    useLanguage('de');
    renderApp(<NozzleInfo nozzle={{ diameter_mm: null, flow: null, known: false }} row />);
    expect(screen.getByText('unbekannt')).toBeTruthy();
    expect(screen.getByText(/noch nicht bekannt/)).toBeTruthy();
    expect(screen.queryByText('HF')).toBeNull();
  });

  it('shows a diameter of a kind it cannot read, and that its kind is unknown', () => {
    renderApp(<NozzleInfo nozzle={{ diameter_mm: 0.4, flow: null, known: false }} row />);
    expect(screen.getByText('0.4 mm')).toBeTruthy();
    expect(screen.getByText('kind unknown')).toBeTruthy();
    expect(screen.getByText(/standard or high flow/)).toBeTruthy();
    expect(screen.queryByText(/not known yet/)).toBeNull();
    expect(screen.queryByText('HF')).toBeNull();
  });

  it('says so in German too', () => {
    useLanguage('de');
    renderApp(<NozzleInfo nozzle={{ diameter_mm: 0.6, flow: null, known: false }} row />);
    expect(screen.getByText('0,6 mm')).toBeTruthy();
    expect(screen.getByText('Art unbekannt')).toBeTruthy();
  });
});
