// Nutzer anlegen oder bearbeiten (Admin). Nach dem Anlegen bzw. einer neuen PIN zeigt das Sheet die
// Zugangsdaten zum Weitergeben – die PIN ist danach nirgends mehr sichtbar.

import { Copy, Dices, Eye, EyeOff, LoaderCircle, ShieldCheck, Trash, UserCheck, UserX } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { PIN_MAX, PIN_MIN } from '../../shared/jobs';
import type { Role, User } from '../../shared/schemas';
import { ApiError, errorMessage } from '../api/client';
import { useCreateUser, useDeleteUser, useUpdateUser } from '../api/queries';
import { cn } from '../lib/cn';
import { toast } from '../lib/toast';
import { BottomSheet } from './BottomSheet';
import { ConfirmDialog } from './ConfirmDialog';
import { FormField } from './FormField';
import { APP_NAME } from '../lib/appConfig';

function randomPin(): string {
  const values = crypto.getRandomValues(new Uint32Array(6));
  return Array.from(values, (v) => String(v % 10)).join('');
}

interface Credentials {
  name: string;
  pin: string;
  created: boolean;
}

function CredentialsView({ credentials }: { credentials: Credentials }) {
  const address = window.location.origin;
  const text = `${APP_NAME}: ${address}\nName: ${credentials.name}\nPIN: ${credentials.pin}`;
  return (
    <div className="space-y-4">
      <p>
        {credentials.created ? 'Der Zugang ist angelegt.' : 'Die neue PIN ist gespeichert.'} Gib diese Daten
        an <strong>{credentials.name}</strong> weiter – die PIN wird nur jetzt angezeigt.
      </p>
      <dl className="card divide-y divide-stone-200 dark:divide-stone-800">
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <dt className="muted text-sm">Adresse</dt>
          <dd className="truncate font-medium">{address.replace(/^https?:\/\//, '')}</dd>
        </div>
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <dt className="muted text-sm">Name</dt>
          <dd className="text-lg font-bold">{credentials.name}</dd>
        </div>
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <dt className="muted text-sm">PIN</dt>
          <dd className="font-mono text-2xl font-bold tracking-[0.2em]">{credentials.pin}</dd>
        </div>
      </dl>
      <button
        type="button"
        className="btn btn-secondary w-full"
        onClick={() =>
          navigator.clipboard
            .writeText(text)
            .then(() => toast.success('Zugangsdaten kopiert.'))
            .catch(() => toast.error('Kopieren hat nicht geklappt – bitte abschreiben.'))
        }
      >
        <Copy className="size-5" aria-hidden />
        Zugangsdaten kopieren
      </button>
    </div>
  );
}

function PinField({
  value,
  onChange,
  error,
  label,
  hint,
}: {
  value: string;
  onChange: (value: string) => void;
  error?: string;
  label: string;
  hint?: string;
}) {
  const [visible, setVisible] = useState(true);
  return (
    <FormField label={label} error={error} hint={hint}>
      {(props) => (
        <div className="flex gap-2">
          <div className="relative flex-1">
            <input
              {...props}
              className={cn('input pr-12 font-mono tracking-widest', error && 'input-invalid')}
              type={visible ? 'text' : 'password'}
              inputMode="numeric"
              autoComplete="new-password"
              maxLength={PIN_MAX}
              value={value}
              onChange={(e) => onChange(e.target.value.replace(/\s/g, ''))}
            />
            <button
              type="button"
              className="btn btn-ghost btn-icon absolute top-0 right-0"
              onClick={() => setVisible((v) => !v)}
              aria-label={visible ? 'PIN verbergen' : 'PIN anzeigen'}
              aria-pressed={visible}
            >
              {visible ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
            </button>
          </div>
          <button type="button" className="btn btn-secondary" onClick={() => onChange(randomPin())}>
            <Dices className="size-5" aria-hidden />
            Zufall
          </button>
        </div>
      )}
    </FormField>
  );
}

function RoleSwitch({
  value,
  onChange,
  disabled,
}: {
  value: Role;
  onChange: (role: Role) => void;
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label="Rolle" className="flex gap-2">
      {(['user', 'admin'] as const).map((role) => (
        <button
          key={role}
          type="button"
          role="radio"
          aria-checked={value === role}
          disabled={disabled}
          className={cn('chip', value === role && 'chip-active')}
          onClick={() => onChange(role)}
        >
          {role === 'admin' && <ShieldCheck className="size-4" aria-hidden />}
          {role === 'admin' ? 'Admin' : 'Nutzer'}
        </button>
      ))}
    </div>
  );
}

interface UserSheetProps {
  open: boolean;
  onClose: () => void;
  /** `null` = neuen Nutzer anlegen. */
  user: User | null;
  currentUserId: number;
}

export function UserSheet({ open, onClose, user, currentUserId }: UserSheetProps) {
  // Neu aufbauen bei jedem Öffnen, damit kein alter Zustand stehen bleibt.
  return (
    <BottomSheet open={open} onClose={onClose} title={user ? user.name : 'Neuer Nutzer'}>
      {open && (
        <UserForm key={user?.id ?? 'new'} user={user} currentUserId={currentUserId} onClose={onClose} />
      )}
    </BottomSheet>
  );
}

function UserForm({
  user,
  currentUserId,
  onClose,
}: {
  user: User | null;
  currentUserId: number;
  onClose: () => void;
}) {
  const isSelf = user?.id === currentUserId;
  const [name, setName] = useState(user?.name ?? '');
  const [pin, setPin] = useState(user ? '' : randomPin());
  const [role, setRole] = useState<Role>(user?.role ?? 'user');
  const [active, setActive] = useState(user?.active ?? true);
  const [errors, setErrors] = useState<Partial<Record<'name' | 'pin', string>>>({});
  const [credentials, setCredentials] = useState<Credentials | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const create = useCreateUser();
  const update = useUpdateUser();
  const remove = useDeleteUser();
  const pending = create.isPending || update.isPending;

  if (credentials) {
    return (
      <div className="space-y-4">
        <CredentialsView credentials={credentials} />
        <button type="button" className="btn btn-primary w-full" onClick={onClose}>
          Fertig
        </button>
      </div>
    );
  }

  function onError(err: unknown) {
    if (err instanceof ApiError && err.code === 'conflict') setErrors({ name: err.message });
    else if (err instanceof ApiError && err.details.length > 0) {
      const next: typeof errors = {};
      for (const d of err.details) if (d.path === 'name' || d.path === 'pin') next[d.path] = d.message;
      setErrors(next);
    } else toast.error(errorMessage(err));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next: typeof errors = {};
    const trimmed = name.trim();
    if (!trimmed) next.name = 'Bitte einen Namen eingeben.';
    if ((!user || pin !== '') && (pin.length < PIN_MIN || pin.length > PIN_MAX)) {
      next.pin = `Die PIN braucht ${PIN_MIN}–${PIN_MAX} Zeichen.`;
    }
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    if (!user) {
      create.mutate(
        { name: trimmed, pin, role },
        { onSuccess: (created) => setCredentials({ name: created.name, pin, created: true }), onError },
      );
      return;
    }
    const patch = {
      ...(trimmed !== user.name ? { name: trimmed } : {}),
      ...(pin !== '' ? { pin } : {}),
      ...(role !== user.role ? { role } : {}),
      ...(active !== user.active ? { active } : {}),
    };
    if (Object.keys(patch).length === 0) {
      onClose();
      return;
    }
    update.mutate(
      { id: user.id, patch },
      {
        onSuccess: (updated) => {
          if (pin !== '') setCredentials({ name: updated.name, pin, created: false });
          else {
            toast.success(`„${updated.name}“ gespeichert.`);
            onClose();
          }
        },
        onError,
      },
    );
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <FormField
        label="Name"
        error={errors.name}
        hint="Damit meldet sich die Person an. Groß-/Kleinschreibung egal."
      >
        {(props) => (
          <input
            {...props}
            className={cn('input', errors.name && 'input-invalid')}
            maxLength={40}
            autoComplete="off"
            value={name}
            onChange={(e) => setName(e.target.value)}
            data-autofocus={user ? undefined : true}
          />
        )}
      </FormField>
      <PinField
        label={user ? 'Neue PIN (leer = unverändert)' : 'PIN'}
        value={pin}
        onChange={setPin}
        error={errors.pin}
        hint={
          user ? 'Eine neue PIN meldet alle Geräte der Person ab.' : '6 Ziffern sind ein guter Kompromiss.'
        }
      />
      <div>
        <p className="label">Rolle</p>
        <RoleSwitch value={role} onChange={setRole} disabled={isSelf} />
        <p className="muted mt-1 text-sm">
          {isSelf
            ? 'Deine eigene Rolle kannst du nicht ändern.'
            : role === 'admin'
              ? 'Sieht und verwaltet alle Aufträge und Nutzer.'
              : 'Sieht nur die eigenen Aufträge.'}
        </p>
      </div>
      {user && (
        <button
          type="button"
          role="switch"
          aria-checked={active}
          disabled={isSelf}
          onClick={() => setActive((a) => !a)}
          className="card flex min-h-14 w-full items-center gap-3 px-4 text-left disabled:opacity-50"
        >
          {active ? (
            <UserCheck className="size-5 text-emerald-600 dark:text-emerald-400" aria-hidden />
          ) : (
            <UserX className="size-5 text-red-600 dark:text-red-400" aria-hidden />
          )}
          <span className="flex-1">
            <span className="block font-medium">{active ? 'Aktiv' : 'Deaktiviert'}</span>
            <span className="muted block text-xs">
              {active
                ? 'Kann sich anmelden. Antippen zum Sperren.'
                : 'Kann sich nicht anmelden; Aufträge bleiben.'}
            </span>
          </span>
          <span
            className={cn(
              'relative h-7 w-12 rounded-full transition',
              active ? 'bg-accent-400' : 'bg-stone-300 dark:bg-stone-700',
            )}
            aria-hidden
          >
            <span
              className={cn(
                'absolute top-1 size-5 rounded-full bg-white shadow transition-all',
                active ? 'left-6' : 'left-1',
              )}
            />
          </span>
        </button>
      )}

      <button type="submit" className="btn btn-primary w-full" disabled={pending}>
        {pending && <LoaderCircle className="size-5 animate-spin" aria-hidden />}
        {user ? 'Speichern' : 'Zugang anlegen'}
      </button>

      {user && !isSelf && (
        <button
          type="button"
          className="btn btn-ghost w-full text-red-700 dark:text-red-400"
          onClick={() => setConfirmDelete(true)}
        >
          <Trash className="size-5" aria-hidden />
          Nutzer löschen
        </button>
      )}

      {user && (
        <ConfirmDialog
          open={confirmDelete}
          title={`${user.name} löschen?`}
          message={
            <>
              Löscht den Zugang{' '}
              {user.job_count > 0 ? (
                <>
                  und <strong>alle {user.job_count} Aufträge samt Dateien</strong>
                </>
              ) : null}{' '}
              endgültig. Zum vorübergehenden Sperren besser „Deaktiviert“ wählen.
            </>
          }
          confirmLabel="Endgültig löschen"
          pending={remove.isPending}
          onClose={() => setConfirmDelete(false)}
          onConfirm={() =>
            remove.mutate(user.id, {
              onSuccess: () => {
                setConfirmDelete(false);
                toast.success(`„${user.name}“ gelöscht.`);
                onClose();
              },
            })
          }
        />
      )}
    </form>
  );
}
