import { describe, expect, it } from 'vitest';
import {
  canCommentJob,
  canDeleteJob,
  canEditJob,
  canViewJob,
  fileExtension,
  fileKindForName,
  filePurgeDate,
  fileUrl,
  nextStatus,
  replaceExtension,
  sanitizeFilename,
} from '../../src/shared/jobs';

const owner = { id: 2, role: 'user' as const };
const other = { id: 3, role: 'user' as const };
const admin = { id: 1, role: 'admin' as const };

describe('permissions', () => {
  it('view: owner and admins', () => {
    const job = { user_id: 2, status: 'printing' as const };
    expect(canViewJob(owner, job)).toBe(true);
    expect(canViewJob(admin, job)).toBe(true);
    expect(canViewJob(other, job)).toBe(false);
  });

  it('change: owner only while waiting, admin always', () => {
    expect(canEditJob(owner, { user_id: 2, status: 'queued' })).toBe(true);
    for (const status of ['printing', 'done', 'picked_up', 'rejected'] as const) {
      expect(canEditJob(owner, { user_id: 2, status }), status).toBe(false);
      expect(canEditJob(admin, { user_id: 2, status }), status).toBe(true);
    }
    expect(canEditJob(other, { user_id: 2, status: 'queued' })).toBe(false);
  });

  it('delete: owner only while waiting (withdraw), afterwards the job stays in the archive', () => {
    const allowed = {
      queued: true,
      printing: false,
      done: false,
      picked_up: false,
      rejected: false,
    } as const;
    for (const [status, expected] of Object.entries(allowed)) {
      expect(canDeleteJob(owner, { user_id: 2, status: status as keyof typeof allowed }), status).toBe(
        expected,
      );
      expect(canDeleteJob(admin, { user_id: 2, status: status as keyof typeof allowed }), status).toBe(true);
    }
    expect(canDeleteJob(other, { user_id: 2, status: 'queued' })).toBe(false);
  });
});

describe('canCommentJob', () => {
  it('owner and admins in every status, nobody else', () => {
    for (const status of ['queued', 'printing', 'done', 'picked_up', 'rejected'] as const) {
      expect(canCommentJob(owner, { user_id: 2, status })).toBe(true);
      expect(canCommentJob(admin, { user_id: 2, status })).toBe(true);
      expect(canCommentJob(other, { user_id: 2, status })).toBe(false);
    }
  });
});

describe('filePurgeDate', () => {
  it('90 days after completion, open jobs never', () => {
    expect(
      filePurgeDate({ status: 'picked_up', status_changed_at: '2026-12-04T17:00:00Z' })?.toISOString(),
    ).toBe('2027-03-04T17:00:00.000Z');
    expect(filePurgeDate({ status: 'rejected', status_changed_at: '2026-12-05T13:00:00Z' })).not.toBeNull();
    expect(filePurgeDate({ status: 'done', status_changed_at: '2026-12-05T13:00:00Z' })).toBeNull();
    expect(filePurgeDate({ status: 'picked_up', status_changed_at: 'kaputt' })).toBeNull();
  });
});

describe('nextStatus', () => {
  it('follows the normal flow', () => {
    expect(nextStatus('queued')).toBe('printing');
    expect(nextStatus('printing')).toBe('done');
    expect(nextStatus('done')).toBe('picked_up');
    expect(nextStatus('picked_up')).toBeNull();
    expect(nextStatus('rejected')).toBeNull();
  });
});

describe('file names', () => {
  it('fileExtension', () => {
    expect(fileExtension('Halter.STL')).toBe('stl');
    expect(fileExtension('modell.v2.3mf')).toBe('3mf');
    expect(fileExtension('C:\\Users\\x\\teil.step')).toBe('step');
    expect(fileExtension('README')).toBe('');
    expect(fileExtension('.hidden')).toBe('');
  });

  it('fileKindForName', () => {
    expect(fileKindForName('a.stl')).toBe('model');
    expect(fileKindForName('a.STP')).toBe('model');
    expect(fileKindForName('a.pdf')).toBe('document');
    expect(fileKindForName('a.webp')).toBe('image');
    expect(fileKindForName('a.png')).toBeNull();
    expect(fileKindForName('a.exe')).toBeNull();
  });

  it('sanitizeFilename removes paths, control and special characters and shortens keeping the extension', () => {
    expect(sanitizeFilename('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFilename('C:\\temp\\Mein "Teil".stl')).toBe('Mein Teil.stl');
    expect(sanitizeFilename('a\u0000b\nc.stl')).toBe('abc.stl');
    expect(sanitizeFilename('   ')).toBe('datei');
    expect(sanitizeFilename('..')).toBe('datei');
    const long = sanitizeFilename(`${'x'.repeat(200)}.stl`);
    expect(long).toHaveLength(120);
    expect(long.endsWith('.stl')).toBe(true);
  });

  it('replaceExtension', () => {
    expect(replaceExtension('IMG_1234.HEIC', 'webp')).toBe('IMG_1234.webp');
    expect(replaceExtension('foto', 'jpg')).toBe('foto.jpg');
    expect(replaceExtension('', 'jpg')).toBe('foto.jpg');
  });

  it('fileUrl encodes the name', () => {
    expect(fileUrl({ id: 3, filename: 'Mein Teil #2.stl' })).toBe('/api/files/3/Mein%20Teil%20%232.stl');
  });
});
