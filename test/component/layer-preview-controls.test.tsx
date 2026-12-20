// The controls over the layer preview of the slicing view (AP-61): a chip per feature group the print has, the
// upright slider and the readout with its steps, in English and German. The 3D part needs WebGL and is not drawn here.
import { fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { LayerPreviewControls } from '../../src/client/components/slicing/LayerPreviewControls';
import type { BlpGroup } from '../../src/client/lib/blp';
import { renderApp, useLanguage } from './harness';

function Harness({ groups, count }: { groups: BlpGroup[]; count: number }) {
  const [shown, setShown] = useState<ReadonlySet<BlpGroup>>(new Set(groups));
  const [layer, setLayer] = useState(count);
  return (
    <LayerPreviewControls
      groups={groups}
      shown={shown}
      onToggle={(group) =>
        setShown((current) => {
          const next = new Set(current);
          if (next.has(group)) next.delete(group);
          else next.add(group);
          return next;
        })
      }
      layer={layer}
      count={count}
      zMm={layer * 0.2}
      onLayer={setLayer}
      top={100}
      bottom={200}
    />
  );
}

describe('LayerPreviewControls', () => {
  it('shows a chip per group of the print and toggles it', () => {
    renderApp(<Harness groups={['walls', 'infill']} count={480} />);
    expect(screen.queryByRole('button', { name: 'Supports' })).toBeNull();
    const walls = screen.getByRole('button', { name: 'Walls' });
    expect(walls.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(walls);
    expect(walls.getAttribute('aria-pressed')).toBe('false');
  });

  it('starts with the whole print and steps through the layers', () => {
    renderApp(<Harness groups={['walls']} count={480} />);
    expect(screen.getByText('Layer all · 480')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Next layer' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Previous layer' }));
    expect(screen.getByText('Layer 479/480 · Z 95.80 mm')).toBeTruthy();
    fireEvent.change(screen.getByRole('slider', { name: 'Layer' }), { target: { value: '240' } });
    expect(screen.getByText('Layer 240/480 · Z 48.00 mm')).toBeTruthy();
  });

  it('speaks German', () => {
    useLanguage('de');
    renderApp(<Harness groups={['walls', 'infill', 'supports']} count={2} />);
    expect(screen.getByRole('button', { name: 'Stützen' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Vorige Schicht' }));
    expect(screen.getByText('Schicht 1/2 · Z 0,20 mm')).toBeTruthy();
  });

  it('has no slider for a print of one layer', () => {
    renderApp(<Harness groups={['walls']} count={1} />);
    expect(screen.queryByRole('slider')).toBeNull();
  });
});
