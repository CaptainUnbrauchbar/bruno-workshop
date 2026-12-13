// API-Tokens für Skripte und KI-Agenten (Seite „Mehr“): anlegen, einmal anzeigen, widerrufen.

import { Bot, Check, Copy, KeyRound, LoaderCircle, Plus, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { formatRelative } from '../../shared/format';
import type { ApiToken, ApiTokenCreated } from '../../shared/schemas';
import { errorMessage } from '../api/client';
import { useCreateToken, useDeleteToken, useTokens } from '../api/queries';
import { OFFLINE_HINT, useOnline } from '../lib/online';
import { toast } from '../lib/toast';
import { BottomSheet } from './BottomSheet';
import { ConfirmDialog } from './ConfirmDialog';

function CreateTokenForm({ onCreated }: { onCreated: (token: ApiTokenCreated) => void }) {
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
          Wofür?
        </label>
        <input
          id="token-name"
          className="input"
          maxLength={60}
          autoComplete="off"
          placeholder="z. B. Claude, Druckwarteschlange"
          value={name}
          onChange={(e) => setName(e.target.value)}
          data-autofocus
        />
        <p className="muted mt-1 text-xs">
          Nur zum Wiedererkennen. Das Token darf alles außer Tokens verwalten und das Passwort ändern.
        </p>
      </div>
      {create.isError && <p className="field-error">{errorMessage(create.error)}</p>}
      {!online && <p className="muted text-sm">{OFFLINE_HINT}</p>}
      <button
        type="submit"
        className="btn btn-primary w-full"
        disabled={!name.trim() || create.isPending || !online}
      >
        {create.isPending && <LoaderCircle className="size-5 animate-spin" aria-hidden />}
        Token anlegen
      </button>
    </form>
  );
}

function ShowToken({ token }: { token: ApiTokenCreated }) {
  const [copied, setCopied] = useState(false);
  const example = `curl -H "Authorization: Bearer ${token.token}" "${window.location.origin}/api/items?q=m3"`;

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success('Kopiert.');
    } catch {
      toast.error('Kopieren ging nicht, bitte von Hand markieren.');
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm">
        Kopier das Token jetzt. Es wird <strong>nur dieses eine Mal</strong> angezeigt.
      </p>
      <div className="flex items-center gap-2 rounded-xl bg-stone-100 p-3 dark:bg-stone-800">
        <code className="min-w-0 flex-1 font-mono text-sm break-all select-all">{token.token}</code>
        <button
          type="button"
          className="btn btn-secondary btn-icon shrink-0"
          onClick={() => void copy(token.token)}
          aria-label="Token kopieren"
        >
          {copied ? <Check className="size-5" /> : <Copy className="size-5" />}
        </button>
      </div>
      <details className="text-sm">
        <summary className="muted cursor-pointer">Beispiel und API-Beschreibung</summary>
        <pre className="mt-2 overflow-x-auto rounded-xl bg-stone-100 p-3 text-xs dark:bg-stone-800">
          {example}
        </pre>
        <p className="muted mt-2 text-xs">
          Alle Endpunkte stehen in der{' '}
          <a href="/api/openapi.json" target="_blank" rel="noreferrer" className="underline">
            OpenAPI-Beschreibung
          </a>
          , KI-Agenten können sie direkt lesen. Eine Anleitung für Agenten liegt im Projekt unter
          docs/AGENT.md.
        </p>
      </details>
    </div>
  );
}

export function TokenSettings() {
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
          <span className="block font-medium">API-Tokens</span>
          <span className="muted block text-xs">
            Für Skripte und KI-Agenten: Teile suchen, Bestand ändern und Spulen wiegen ohne Passwort.
          </span>
        </span>
        <button
          type="button"
          className="btn btn-secondary btn-sm shrink-0"
          onClick={() => setOpen(true)}
          disabled={!online}
        >
          <Plus className="size-4" aria-hidden />
          Neu
        </button>
      </div>
      {isPending && <p className="muted px-4 py-3 text-sm">Lade …</p>}
      {isError && <p className="muted px-4 py-3 text-sm">Tokens konnten nicht geladen werden.</p>}
      {tokens?.map((token) => (
        <div key={token.id} className="flex min-h-14 items-center gap-3 px-4 py-2">
          <KeyRound className="muted size-5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{token.name}</span>
            <span className="muted block truncate text-xs">
              <code>{token.prefix}…</code> ·{' '}
              {token.last_used_at ? `zuletzt ${formatRelative(token.last_used_at)}` : 'noch nie benutzt'}
            </span>
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-sm"
            onClick={() => setRevoke(token)}
            disabled={!online}
            aria-label={`Token ${token.name} widerrufen`}
          >
            <Trash2 className="size-4" />
          </button>
        </div>
      ))}

      <BottomSheet open={open} onClose={close} title={created ? 'Token angelegt' : 'Neues API-Token'}>
        {open && (created ? <ShowToken token={created} /> : <CreateTokenForm onCreated={setCreated} />)}
      </BottomSheet>

      <ConfirmDialog
        open={revoke !== null}
        title="Token widerrufen?"
        message={<>Skripte, die „{revoke?.name}“ nutzen, haben danach keinen Zugriff mehr.</>}
        confirmLabel="Widerrufen"
        pending={remove.isPending}
        onClose={() => setRevoke(null)}
        onConfirm={() => {
          if (revoke) remove.mutate(revoke.id, { onSuccess: () => setRevoke(null) });
        }}
      />
    </div>
  );
}
