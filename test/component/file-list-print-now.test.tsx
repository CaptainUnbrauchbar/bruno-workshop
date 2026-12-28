// "Print now" on a request's files (AP-61): every STL that is not deleted has the button, also when the request
// carries several (one slicing takes one STL); a 3MF, a deleted STL and a photo have none, and without the slicing
// address (no admin, no bridge that slices) no file has it. A tap on a model opens its 3D preview, and only the button
// beside it downloads the file.
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FileList } from '../../src/client/components/FileList';
import type { JobFile } from '../../src/shared/schemas';
import { renderApp } from './harness';

const file = (id: number, filename: string, extra: Partial<JobFile> = {}): JobFile => ({
  id,
  job_id: 29,
  kind: 'model',
  filename,
  content_type: 'model/stl',
  size: 1024,
  created_at: '2026-12-20T09:00:00.000Z',
  url: `/api/files/${id}/${filename}`,
  volume_cm3: null,
  size_mm: null,
  deleted_at: null,
  ...extra,
});

const FILES: JobFile[] = [
  file(1, 'base.stl'),
  file(2, 'lid.stl'),
  file(3, 'hinge.STL'),
  file(4, 'project.3mf', { content_type: 'model/3mf' }),
  file(5, 'old.stl', { deleted_at: '2026-12-20T10:00:00.000Z' }),
  file(6, 'photo.webp', { kind: 'image', content_type: 'image/webp' }),
];

const to = (f: JobFile) => `/admin/job/29/slice/${f.id}`;

describe('a file of a request', () => {
  it('opens the 3D preview of a model at a tap, and downloads it with its own button only', () => {
    renderApp(<FileList files={[file(1, 'base.stl')]} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    const download = screen.getByRole('link', { name: 'Download base.stl' });
    expect(download.getAttribute('href')).toBe('/api/files/1/base.stl');
    expect(download.getAttribute('download')).toBe('base.stl');
    // The row itself is no link: nothing is saved by it.
    expect(screen.getAllByRole('link')).toEqual([download]);

    fireEvent.click(screen.getByRole('button', { name: /^3D preview: base\.stl/ }));
    expect(screen.getByRole('dialog', { name: /base\.stl/ })).toBeTruthy();
  });

  it('is downloaded at a tap when there is no preview of it', () => {
    const files = [
      file(1, 'part.step'),
      file(2, 'plan.pdf', { kind: 'document', content_type: 'application/pdf' }),
    ];
    renderApp(<FileList files={files} />);
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('download'))).toEqual([
      'part.step',
      'plan.pdf',
    ]);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('"Print now" on the files of a request', () => {
  it('sits on every live STL of a request with several, each leading to the slicing view of its file', () => {
    renderApp(<FileList files={FILES} printNow={to} />);
    const links = screen.getAllByRole('link', { name: /^Print now/ });
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/admin/job/29/slice/1',
      '/admin/job/29/slice/2',
      '/admin/job/29/slice/3',
    ]);
    expect(screen.getByRole('link', { name: 'Print now (lid.stl)' })).toBeTruthy();
  });

  it('sits on the only STL of a request with one', () => {
    renderApp(<FileList files={[file(1, 'base.stl')]} printNow={to} />);
    expect(screen.getAllByRole('link', { name: /^Print now/ })).toHaveLength(1);
  });

  it('is missing without the slicing address', () => {
    renderApp(<FileList files={FILES} printNow={null} />);
    expect(screen.queryByRole('link', { name: /^Print now/ })).toBeNull();
  });
});
