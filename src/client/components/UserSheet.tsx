// Nutzer anlegen oder bearbeiten (Admin). Nach dem Anlegen bzw. einer neuen PIN zeigt das Sheet die
// Zugangsdaten zum Weitergeben – die PIN ist danach nirgends mehr sichtbar.

import { Copy, Dices, Eye, EyeOff, LoaderCircle, ShieldCheck, Trash, UserCheck, UserX } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { PIN_MAX, PIN_MIN } from '../../shared/jobs';
import type { Role, User } from '../../shared/schemas';
import { ApiError, errorMessage } from '../api/client';
import { useCreateUser, useDeleteUser, useUpdateUser } from '../api/queries';
import { useT } from '../i18n';
import { appName } from '../lib/appConfig';
import { cn } from '../lib/cn';
import { toast } from '../lib/toast';
import { BottomSheet } from './BottomSheet';
import { ConfirmDialog } from './ConfirmDialog';
import { FormField } from './FormField';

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
  const t = useT();
  const address = window.location.origin;
  const text = t.users.credentialsText(appName(), address, credentials.name, credentials.pin);
  return (
    <div className="space-y-4">
      <p>
        {credentials.created ? t.users.createdText : t.users.pinSavedText}
        {t.users.passOnBefore}
        <strong>{credentials.name}</strong>
        {t.users.passOnAfter}
      </p>
      <dl className="card divide-y divide-stone-200 dark:divide-stone-800">
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <dt className="muted text-sm">{t.users.address}</dt>
          <dd className="truncate font-medium">{address.replace(/^https?:\/\//, '')}</dd>
        </div>
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <dt className="muted text-sm">{t.users.name}</dt>
          <dd className="text-lg font-bold">{credentials.name}</dd>
        </div>
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <dt className="muted text-sm">{t.users.pin}</dt>
          <dd className="font-mono text-2xl font-bold tracking-[0.2em]">{credentials.pin}</dd>
        </div>
      </dl>
      <button
        type="button"
        className="btn btn-secondary w-full"
        onClick={() =>
          navigator.clipboard
            .writeText(text)
            .then(() => toast.success(t.users.credentialsCopied))
            .catch(() => toast.error(t.users.copyFailed))
        }
      >
        <Copy className="size-5" aria-hidden />
        {t.users.copyCredentials}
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
  const t = useT();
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
              aria-label={visible ? t.users.hidePin : t.users.showPin}
              aria-pressed={visible}
            >
              {visible ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
            </button>
          </div>
          <button type="button" className="btn btn-secondary" onClick={() => onChange(randomPin())}>
            <Dices className="size-5" aria-hidden />
            {t.users.random}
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
  const t = useT();
  return (
    <div role="radiogroup" aria-label={t.users.role} className="flex gap-2">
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
          {role === 'admin' ? t.users.roleAdmin : t.users.roleUser}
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
  const t = useT();
  // Neu aufbauen bei jedem Öffnen, damit kein alter Zustand stehen bleibt.
  return (
    <BottomSheet open={open} onClose={onClose} title={user ? user.name : t.users.newUser}>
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
  const t = useT();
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
          {t.users.done}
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
    if (!trimmed) next.name = t.users.nameRequired;
    if ((!user || pin !== '') && (pin.length < PIN_MIN || pin.length > PIN_MAX)) {
      next.pin = t.users.pinLength;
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
            toast.success(t.users.saved(updated.name));
            onClose();
          }
        },
        onError,
      },
    );
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <FormField label={t.users.name} error={errors.name} hint={t.users.nameHint}>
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
        label={user ? t.users.newPin : t.users.pin}
        value={pin}
        onChange={setPin}
        error={errors.pin}
        hint={user ? t.users.newPinHint : t.users.pinHint}
      />
      <div>
        <p className="label">{t.users.role}</p>
        <RoleSwitch value={role} onChange={setRole} disabled={isSelf} />
        <p className="muted mt-1 text-sm">
          {isSelf ? t.users.ownRole : role === 'admin' ? t.users.adminRoleHint : t.users.userRoleHint}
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
            <span className="block font-medium">{active ? t.users.active : t.users.deactivated}</span>
            <span className="muted block text-xs">
              {active ? t.users.activeHint : t.users.deactivatedHint}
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
        {user ? t.common.save : t.users.create}
      </button>

      {user && !isSelf && (
        <button
          type="button"
          className="btn btn-ghost w-full text-red-700 dark:text-red-400"
          onClick={() => setConfirmDelete(true)}
        >
          <Trash className="size-5" aria-hidden />
          {t.users.deleteUser}
        </button>
      )}

      {user && (
        <ConfirmDialog
          open={confirmDelete}
          title={t.users.deleteTitle(user.name)}
          message={
            <>
              {t.users.deleteBefore}
              {user.job_count > 0 && (
                <>
                  {' '}
                  {t.users.deleteAnd} <strong>{t.users.deleteJobs(user.job_count)}</strong>
                </>
              )}
              {t.users.deleteAfter}
            </>
          }
          confirmLabel={t.users.deleteConfirm}
          pending={remove.isPending}
          onClose={() => setConfirmDelete(false)}
          onConfirm={() =>
            remove.mutate(user.id, {
              onSuccess: () => {
                setConfirmDelete(false);
                toast.success(t.users.deleted(user.name));
                onClose();
              },
            })
          }
        />
      )}
    </form>
  );
}
