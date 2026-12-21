// Shown instead of a page only admins may open (lib/access.ts), or the camera page to someone not allowed to watch
// the camera. The API refuses anyway; this is the clear message instead of empty lists.

import { ShieldCheck } from 'lucide-react';
import { Link } from 'react-router';
import { useT } from '../i18n';
import { EmptyState } from './EmptyState';

export function AdminOnlyNotice({ camera = false }: { camera?: boolean }) {
  const t = useT();
  return (
    <EmptyState
      icon={ShieldCheck}
      title={camera ? t.app.cameraOnlyTitle : t.app.adminOnlyTitle}
      action={
        <Link to="/" className="btn btn-primary">
          {t.app.toMyJobs}
        </Link>
      }
    >
      {camera ? t.app.cameraOnlyText : t.app.adminOnlyText}
    </EmptyState>
  );
}
