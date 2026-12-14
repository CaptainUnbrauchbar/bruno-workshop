// Shown instead of a page only admins may open (lib/access.ts). The API refuses anyway; this is the clear
// message instead of empty lists.

import { ShieldCheck } from 'lucide-react';
import { Link } from 'react-router';
import { useT } from '../i18n';
import { EmptyState } from './EmptyState';

export function AdminOnlyNotice() {
  const t = useT();
  return (
    <EmptyState
      icon={ShieldCheck}
      title={t.app.adminOnlyTitle}
      action={
        <Link to="/" className="btn btn-primary">
          {t.app.toMyJobs}
        </Link>
      }
    >
      {t.app.adminOnlyText}
    </EmptyState>
  );
}
