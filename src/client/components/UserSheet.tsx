// Creating or editing a user (admin). After creating an account or setting a new PIN, the sheet shows the
// sign-in details to pass on – after that the PIN is visible nowhere.
// Admins need a longer secret (ADMIN_PIN_MIN): the form says so and checks it before sending, also when an
// account becomes an admin (that needs a new PIN in the same step).
// Permissions (requests per printer, place in the queue, camera, slicing, inventory read-only per kind, API tokens)
// are set here for people who are not admins, in groups; admins have all of them anyway. A new account starts with
// the defaults ticked (DEFAULT_PERMISSIONS). A permission that comes with another one (`camera.always` brings
// `camera.own`) shows ticked and locked while the other is ticked; what the admin ticked is stored as it is.

import { Eye, EyeOff, LoaderCircle, ShieldCheck, UserCheck, UserX } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { ADMIN_PIN_MIN, PIN_MAX } from '../../shared/jobs';
import {
  DEFAULT_PERMISSIONS,
  IMPLIED_BY,
  PERMISSION_GROUPS,
  normalizePermissions,
  type Permission,
} from '../../shared/permissions';
import type { Role, User } from '../../shared/schemas';
import { ApiError, errorMessage } from '../api/client';
import { useCreateUser, useDeleteUser, useUpdateUser } from '../api/queries';
import { useT } from '../i18n';
import { appName } from '../lib/appConfig';
import { cn } from '../lib/cn';
import { userPinIssue } from '../lib/pinRules';
import { toast } from '../lib/toast';
import { BottomSheet } from './BottomSheet';
import { ConfirmDialog } from './ConfirmDialog';
import { FormField } from './FormField';

/** Random digits: 6 for friends, the longer minimum for admins. */
function randomPin(role: Role): string {
  const values = crypto.getRandomValues(new Uint32Array(role === 'admin' ? ADMIN_PIN_MIN : 6));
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
  role,
}: {
  value: string;
  onChange: (value: string) => void;
  error?: string;
  label: string;
  hint?: string;
  /** Role the account will have: decides the length of a random PIN and the keyboard. */
  role: Role;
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
              inputMode={role === 'admin' ? 'text' : 'numeric'}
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
          <button type="button" className="btn btn-secondary" onClick={() => onChange(randomPin(role))}>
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

function PermissionsField({
  value,
  onChange,
  role,
  tokensWillBeDeleted,
}: {
  value: readonly Permission[];
  onChange: (permissions: Permission[]) => void;
  role: Role;
  /** The person had the permission `api_tokens` and is about to lose it. */
  tokensWillBeDeleted: boolean;
}) {
  const t = useT();
  return (
    <fieldset>
      <legend className="label">{t.users.permissions}</legend>
      {role === 'admin' ? (
        <p className="muted text-sm">{t.users.adminHasAllPermissions}</p>
      ) : (
        <div className="space-y-3">
          {PERMISSION_GROUPS.map((group) => (
            <div key={group.id} role="group" aria-labelledby={`permission-group-${group.id}`}>
              <p id={`permission-group-${group.id}`} className="lbl mb-1 block px-1">
                {t.users.permissionGroups[group.id]}
              </p>
              <div className="card divide-y divide-stone-200 dark:divide-stone-800">
                {group.permissions.map((permission) => {
                  const by = IMPLIED_BY[permission];
                  const implied = by !== undefined && value.includes(by);
                  return (
                    <label
                      key={permission}
                      className={cn(
                        'flex min-h-14 items-center gap-3 px-4 py-2',
                        implied ? 'cursor-default' : 'cursor-pointer',
                      )}
                    >
                      <input
                        type="checkbox"
                        className="size-5 shrink-0 accent-accent disabled:opacity-60"
                        checked={implied || value.includes(permission)}
                        disabled={implied}
                        onChange={(e) =>
                          onChange(
                            normalizePermissions(
                              e.target.checked
                                ? [...value, permission]
                                : value.filter((p) => p !== permission),
                            ),
                          )
                        }
                      />
                      <span className="flex-1">
                        <span className="block font-medium">{t.users.permissionLabels[permission]}</span>
                        <span className="muted block text-xs">
                          {implied ? t.users.permissionImplied : t.users.permissionHints[permission]}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
          {tokensWillBeDeleted && <p className="text-sm text-warn">{t.users.tokensWillBeDeleted}</p>}
        </div>
      )}
    </fieldset>
  );
}

interface UserSheetProps {
  open: boolean;
  onClose: () => void;
  /** `null` = create a new user. */
  user: User | null;
  currentUserId: number;
}

export function UserSheet({ open, onClose, user, currentUserId }: UserSheetProps) {
  const t = useT();
  // Rebuilt on every opening, so that no old state is left over.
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
  const [pin, setPin] = useState(user ? '' : randomPin('user'));
  // A new account starts with a random PIN; as long as nobody typed over it, it follows the role's length.
  const [pinSuggested, setPinSuggested] = useState(!user);
  const [role, setRole] = useState<Role>(user?.role ?? 'user');
  const [active, setActive] = useState(user?.active ?? true);
  // A new account starts with the defaults; the admin may change them before saving.
  const [permissions, setPermissions] = useState<Permission[]>(user?.permissions ?? [...DEFAULT_PERMISSIONS]);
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

  /** The account is about to become an admin: that needs a new PIN. */
  const promoted = user !== null && user.role !== 'admin' && role === 'admin';
  /** Could create API tokens until now and will not after saving: the server deletes the tokens. */
  const hadTokens = user !== null && (user.role === 'admin' || user.permissions.includes('api_tokens'));
  const tokensWillBeDeleted = hadTokens && role !== 'admin' && !permissions.includes('api_tokens');
  const permissionsChanged =
    user !== null && role !== 'admin' && permissions.join(',') !== user.permissions.join(',');

  function changeRole(next: Role) {
    setRole(next);
    // An admin had no stored permissions: becoming a friend starts from the defaults, like a new account.
    if (user?.role === 'admin' && next === 'user' && permissions.length === 0) {
      setPermissions([...DEFAULT_PERMISSIONS]);
    }
    if (pinSuggested) setPin(randomPin(next));
    setErrors((e) => ({ ...e, pin: undefined }));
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
    const pinIssue = userPinIssue(pin, role, user?.role ?? null);
    if (pinIssue === 'required') next.pin = t.users.adminPinRequired;
    else if (pinIssue === 'length') next.pin = role === 'admin' ? t.users.adminPinLength : t.users.pinLength;
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    if (!user) {
      create.mutate(
        { name: trimmed, pin, role, permissions: role === 'admin' ? [] : permissions },
        { onSuccess: (created) => setCredentials({ name: created.name, pin, created: true }), onError },
      );
      return;
    }
    const patch = {
      ...(trimmed !== user.name ? { name: trimmed } : {}),
      ...(pin !== '' ? { pin } : {}),
      ...(role !== user.role ? { role } : {}),
      ...(active !== user.active ? { active } : {}),
      ...(permissionsChanged ? { permissions } : {}),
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
        label={!user ? t.users.pin : promoted ? t.users.newPinForAdmin : t.users.newPin}
        value={pin}
        onChange={(value) => {
          setPin(value);
          setPinSuggested(false);
        }}
        error={errors.pin}
        hint={
          role === 'admin'
            ? user && !promoted
              ? t.users.adminNewPinHint
              : t.users.adminPinHint
            : user
              ? t.users.newPinHint
              : t.users.pinHint
        }
        role={role}
      />
      <div>
        <p className="label">{t.users.role}</p>
        <RoleSwitch value={role} onChange={changeRole} disabled={isSelf} />
        <p className="muted mt-1 text-sm">
          {isSelf ? t.users.ownRole : role === 'admin' ? t.users.adminRoleHint : t.users.userRoleHint}
        </p>
      </div>
      <PermissionsField
        value={permissions}
        onChange={setPermissions}
        role={role}
        tokensWillBeDeleted={tokensWillBeDeleted}
      />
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
            <UserCheck className="size-5 text-ok" aria-hidden />
          ) : (
            <UserX className="size-5 text-bad" aria-hidden />
          )}
          <span className="flex-1">
            <span className="block font-medium">{active ? t.users.active : t.users.deactivated}</span>
            <span className="muted block text-xs">
              {active ? t.users.activeHint : t.users.deactivatedHint}
            </span>
          </span>
          <span className={cn('toggle', active && 'toggle-on')} aria-hidden>
            <span />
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
          className="btn btn-ghost w-full text-bad"
          onClick={() => setConfirmDelete(true)}
        >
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
