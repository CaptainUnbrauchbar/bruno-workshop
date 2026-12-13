// API-Tokens für Skripte und KI-Agenten (Seite „Mehr“): anlegen, einmal anzeigen, widerrufen.

import { Bot, Check, Copy, KeyRound, LoaderCircle, Plus, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { TOKEN_NAME_MAX_LENGTH } from '../../shared/limits';
import type { ApiToken, ApiTokenCreated } from '../../shared/schemas';
import { errorMessage } from '../api/client';
import { useCreateToken, useDeleteToken, useTokens } from '../api/queries';
import { useT } from '../i18n';
import { formatRelative } from '../lib/format';
import { useOnline } from '../lib/online';
import { toast } from '../lib/toast';
import { BottomSheet } from './BottomSheet';
import { ConfirmDialog } from './ConfirmDialog';

function CreateTokenForm({ onCreated }: { onCreated: (token: ApiTokenCreated) => void }) {
  const t = useT();
  const create = useCreateToken();
  const online = useOnline();
  const [name, setName] = useState('');

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim()) return;
    create.mutate(name.trim(), { onSuccess: onCreated });
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div>
        <label htmlFor="token-name" className="label">
          {t.tokens.purpose}
        </label>
        <input
          id="token-name"
          className="input"
          maxLength={TOKEN_NAME_MAX_LENGTH}
          autoComplete="off"
          placeholder={t.tokens.namePlaceholder}
          value={name}
          onChange={(e) => setName(e.target.value)}
          data-autofocus
        />
        <p className="muted mt-1 text-xs">{t.tokens.nameHint}</p>
      </div>
      {create.isError && <p className="field-error">{errorMessage(create.error)}</p>}
      {!online && <p className="muted text-sm">{t.common.offlineHint}</p>}
      <button
        type="submit"
        className="btn btn-primary w-full"
        disabled={!name.trim() || create.isPending || !online}
      >
        {create.isPending && <LoaderCircle className="size-5 animate-spin" aria-hidden />}
        {t.tokens.create}
      </button>
    </form>
  );
}

function ShowToken({ token }: { token: ApiTokenCreated }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const example = `curl -H "Authorization: Bearer ${token.token}" "${window.location.origin}/api/items?q=m3"`;

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success(t.tokens.copied);
    } catch {
      toast.error(t.tokens.copyFailed);
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm">
        {t.tokens.showOnce[0]}
        <strong>{t.tokens.showOnce[1]}</strong>
        {t.tokens.showOnce[2]}
      </p>
      <div className="flex items-center gap-2 rounded-xl bg-stone-100 p-3 dark:bg-stone-800">
        <code className="min-w-0 flex-1 font-mono text-sm break-all select-all">{token.token}</code>
        <button
          type="button"
          className="btn btn-secondary btn-icon shrink-0"
          onClick={() => void copy(token.token)}
          aria-label={t.tokens.copy}
        >
          {copied ? <Check className="size-5" /> : <Copy className="size-5" />}
        </button>
      </div>
      <details className="text-sm">
        <summary className="muted cursor-pointer">{t.tokens.example}</summary>
        <pre className="mt-2 overflow-x-auto rounded-xl bg-stone-100 p-3 text-xs dark:bg-stone-800">
          {example}
        </pre>
        <p className="muted mt-2 text-xs">
          {t.tokens.docs[0]}
          <a href="/api/openapi.json" target="_blank" rel="noreferrer" className="underline">
            {t.tokens.docs[1]}
          </a>
          {t.tokens.docs[2]}
        </p>
      </details>
    </div>
  );
}

export function TokenSettings() {
  const t = useT();
  const { data: tokens, isPending, isError } = useTokens();
  const remove = useDeleteToken();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [created, setCreated] = useState<ApiTokenCreated | null>(null);
  const [revoke, setRevoke] = useState<ApiToken | null>(null);

  const close = () => {
    setOpen(false);
    setCreated(null);
  };

  return (
    <div className="card divide-y divide-stone-200 dark:divide-stone-800">
      <div className="flex min-h-16 items-center gap-3 px-4 py-3">
        <Bot className="size-5 shrink-0 text-accent-600 dark:text-accent-400" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{t.tokens.title}</span>
          <span className="muted block text-xs">{t.tokens.description}</span>
        </span>
        <button
          type="button"
          className="btn btn-secondary btn-sm shrink-0"
          onClick={() => setOpen(true)}
          disabled={!online}
        >
          <Plus className="size-4" aria-hidden />
          {t.tokens.new}
        </button>
      </div>
      {isPending && <p className="muted px-4 py-3 text-sm">{t.common.loading}</p>}
      {isError && <p className="muted px-4 py-3 text-sm">{t.tokens.loadFailed}</p>}
      {tokens?.map((token) => (
        <div key={token.id} className="flex min-h-14 items-center gap-3 px-4 py-2">
          <KeyRound className="muted size-5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{token.name}</span>
            <span className="muted block truncate text-xs">
              <code>{token.prefix}…</code> ·{' '}
              {token.last_used_at
                ? t.tokens.lastUsed(formatRelative(token.last_used_at))
                : t.tokens.neverUsed}
            </span>
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-sm"
            onClick={() => setRevoke(token)}
            disabled={!online}
            aria-label={t.tokens.revokeLabel(token.name)}
          >
            <Trash2 className="size-4" />
          </button>
        </div>
      ))}

      <BottomSheet open={open} onClose={close} title={created ? t.tokens.createdTitle : t.tokens.newTitle}>
        {open && (created ? <ShowToken token={created} /> : <CreateTokenForm onCreated={setCreated} />)}
      </BottomSheet>

      <ConfirmDialog
        open={revoke !== null}
        title={t.tokens.revokeTitle}
        message={t.tokens.revokeMessage(revoke?.name ?? '')}
        confirmLabel={t.tokens.revoke}
        pending={remove.isPending}
        onClose={() => setRevoke(null)}
        onConfirm={() => {
          if (revoke) remove.mutate(revoke.id, { onSuccess: () => setRevoke(null) });
        }}
      />
    </div>
  );
}
