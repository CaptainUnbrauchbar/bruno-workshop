// Connection to the bridge (page “More”, admins only): address and the admin's bridge token, stored on this device
// only (lib/bridge.ts), a connection test and the status light. The token never goes to the server of the app.

import { Eye, EyeOff, LoaderCircle, Network, PlugZap, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { BridgeHealth } from '../../shared/bridge';
import { bridgeApi, bridgeStatus, describeBridgeError, type BridgeErrorText } from '../api/bridge';
import { useBridgeHealth, useBridgeSettings } from '../api/bridgeQueries';
import { useT } from '../i18n';
import {
  checkBridgeToken,
  parseBridgeUrl,
  type BridgeSettings as Settings,
  type BridgeTokenError,
  type BridgeUrlError,
} from '../lib/bridge';
import { cn } from '../lib/cn';
import { toast } from '../lib/toast';
import { BridgeStatusLight } from './BridgeStatusLight';
import { ConfirmDialog } from './ConfirmDialog';

type TestResult = { ok: true; health: BridgeHealth } | { ok: false; error: BridgeErrorText };

function useConnectionTest() {
  const t = useT();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);

  async function run(settings: Settings) {
    setPending(true);
    setResult(null);
    try {
      setResult({ ok: true, health: await bridgeApi.health(settings) });
    } catch (error) {
      setResult({ ok: false, error: describeBridgeError(error, t, window.location.origin) });
    } finally {
      setPending(false);
    }
  }

  return { pending, result, run, clear: () => setResult(null) };
}

function TestResultPanel({ result }: { result: TestResult }) {
  const t = useT();
  if (result.ok) {
    return (
      <div className="space-y-1 px-4 py-3" aria-live="polite">
        <BridgeStatusLight status="connected" />
        <p className="text-sm">{t.bridge.connected(result.health.version)}</p>
        {result.health.mock_hardware && <p className="muted text-xs">{t.bridge.mockHardware}</p>}
      </div>
    );
  }
  return (
    <div className="space-y-1 px-4 py-3" aria-live="polite">
      <p className="text-sm font-semibold text-bad">{result.error.title}</p>
      {result.error.hints.length > 0 && (
        <ul className="muted list-disc space-y-0.5 pl-5 text-sm">
          {result.error.hints.map((hint) => (
            <li key={hint} className="break-words">
              {hint}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function BridgeForm({
  initial,
  onSaved,
  onCancel,
}: {
  initial: Settings | null;
  onSaved: () => void;
  onCancel?: () => void;
}) {
  const t = useT();
  const { save } = useBridgeSettings();
  const test = useConnectionTest();
  const [url, setUrl] = useState(initial?.url ?? '');
  const [token, setToken] = useState(initial?.token ?? '');
  const [showToken, setShowToken] = useState(false);
  const [errors, setErrors] = useState<{ url?: BridgeUrlError; token?: BridgeTokenError }>({});

  function validate(): Settings | null {
    const parsedUrl = parseBridgeUrl(url, window.location.origin);
    const parsedToken = checkBridgeToken(token);
    setErrors({
      url: parsedUrl.ok ? undefined : parsedUrl.error,
      token: parsedToken.ok ? undefined : parsedToken.error,
    });
    if (!parsedUrl.ok || !parsedToken.ok) return null;
    return { url: parsedUrl.url, token: parsedToken.token };
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const settings = validate();
    if (!settings) return;
    if (!save(settings)) {
      toast.error(t.bridge.saveFailed);
      return;
    }
    toast.success(t.bridge.saved);
    onSaved();
  }

  function runTest() {
    const settings = validate();
    if (settings) void test.run(settings);
  }

  return (
    <form onSubmit={submit} noValidate className="divide-y divide-line">
      <div className="space-y-4 px-4 py-4">
        <div>
          <label htmlFor="bridge-url" className="label">
            {t.bridge.url}
          </label>
          <input
            id="bridge-url"
            className={cn('input font-mono text-sm', errors.url && 'input-invalid')}
            type="url"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder={t.bridge.urlPlaceholder}
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              test.clear();
            }}
            aria-invalid={errors.url ? true : undefined}
            aria-describedby="bridge-url-hint"
          />
          {errors.url ? (
            <p className="field-error" id="bridge-url-hint">
              {t.bridge.urlErrors[errors.url]}
            </p>
          ) : (
            <p className="muted mt-1 text-xs" id="bridge-url-hint">
              {t.bridge.urlHint}
            </p>
          )}
        </div>
        <div>
          <label htmlFor="bridge-token" className="label">
            {t.bridge.token}
          </label>
          <div className="flex gap-2">
            <input
              id="bridge-token"
              className={cn('input font-mono text-sm', errors.token && 'input-invalid')}
              type={showToken ? 'text' : 'password'}
              // Not a password of this site: keep password managers from offering to save it as the sign-in.
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              value={token}
              onChange={(e) => {
                setToken(e.target.value);
                test.clear();
              }}
              aria-invalid={errors.token ? true : undefined}
              aria-describedby="bridge-token-hint"
            />
            <button
              type="button"
              className="btn btn-secondary btn-icon shrink-0"
              onClick={() => setShowToken((v) => !v)}
              aria-label={showToken ? t.bridge.hideToken : t.bridge.showToken}
              aria-pressed={showToken}
            >
              {showToken ? <EyeOff className="size-5" aria-hidden /> : <Eye className="size-5" aria-hidden />}
            </button>
          </div>
          {errors.token ? (
            <p className="field-error" id="bridge-token-hint">
              {t.bridge.tokenErrors[errors.token]}
            </p>
          ) : (
            <p className="muted mt-1 text-xs" id="bridge-token-hint">
              {t.bridge.tokenHint}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="btn btn-ink btn-sm">
            {t.bridge.save}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={runTest}
            disabled={test.pending}
          >
            {test.pending ? (
              <LoaderCircle className="size-4 animate-spin" aria-hidden />
            ) : (
              <PlugZap className="size-4" aria-hidden />
            )}
            {test.pending ? t.bridge.testing : t.bridge.test}
          </button>
          {onCancel && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
              {t.common.cancel}
            </button>
          )}
        </div>
      </div>
      {test.result && <TestResultPanel result={test.result} />}
    </form>
  );
}

export function BridgeSettings() {
  const t = useT();
  const { settings, revision, remove } = useBridgeSettings();
  const health = useBridgeHealth(settings, revision);
  const status = bridgeStatus(settings !== null, health.data, health.error);
  const test = useConnectionTest();
  const [editing, setEditing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const showForm = editing || settings === null;

  return (
    <div id="bridge" className="card scroll-mt-24 divide-y divide-line">
      <div className="flex min-h-16 items-start gap-3 px-4 py-3">
        <Network className="mt-0.5 size-5 shrink-0 text-accent-ink" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <span className="font-medium">{t.bridge.title}</span>
            <BridgeStatusLight status={status} />
          </span>
          <span className="muted mt-0.5 block text-xs">{t.bridge.intro}</span>
        </span>
      </div>

      {showForm ? (
        <BridgeForm
          // A fresh form for every start of editing.
          key={editing ? 'edit' : 'new'}
          initial={settings}
          onSaved={() => {
            setEditing(false);
            test.clear();
          }}
          onCancel={settings ? () => setEditing(false) : undefined}
        />
      ) : (
        <>
          <dl className="space-y-2 px-4 py-3">
            <div>
              <dt className="lbl">{t.bridge.url}</dt>
              <dd className="figure text-sm break-all">{settings.url}</dd>
            </div>
            <div>
              <dt className="lbl">{t.bridge.token}</dt>
              <dd className="text-sm">
                <span className="figure" aria-hidden>
                  ••••••••
                </span>{' '}
                <span className="muted">{t.bridge.tokenStored}</span>
              </dd>
            </div>
          </dl>
          <div className="flex flex-wrap gap-2 px-4 py-3">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={test.pending}
              onClick={() => {
                void test.run(settings).then(() => health.refetch());
              }}
            >
              {test.pending ? (
                <LoaderCircle className="size-4 animate-spin" aria-hidden />
              ) : (
                <PlugZap className="size-4" aria-hidden />
              )}
              {test.pending ? t.bridge.testing : t.bridge.test}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                test.clear();
                setEditing(true);
              }}
            >
              {t.bridge.change}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm text-bad"
              onClick={() => setConfirmRemove(true)}
            >
              <Trash2 className="size-4" aria-hidden />
              {t.bridge.remove}
            </button>
          </div>
          {test.result && <TestResultPanel result={test.result} />}
        </>
      )}

      <ConfirmDialog
        open={confirmRemove}
        title={t.bridge.removeTitle}
        message={t.bridge.removeText}
        confirmLabel={t.bridge.remove}
        onClose={() => setConfirmRemove(false)}
        onConfirm={() => {
          remove();
          test.clear();
          setConfirmRemove(false);
          toast.success(t.bridge.removed);
        }}
      />
    </div>
  );
}
