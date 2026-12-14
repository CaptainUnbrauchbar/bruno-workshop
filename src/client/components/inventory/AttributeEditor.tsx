// Freie Attribute als Name/Wert-Zeilen. Namen werden beim Speichern normalisiert („Länge (mm)“ → laenge_mm).

import { Plus, X } from 'lucide-react';
import { useT } from '../../i18n';
import { normalizeAttributeKey } from '../../lib/inventory/attributes';
import { cn } from '../../lib/cn';
import { newExtra, type ExtraAttribute, type FormErrors } from '../../lib/inventory/itemForm';

interface AttributeEditorProps {
  rows: ExtraAttribute[];
  errors: FormErrors;
  onChange: (rows: ExtraAttribute[]) => void;
}

export function AttributeEditor({ rows, errors, onChange }: AttributeEditorProps) {
  const t = useT();
  const update = (id: string, patch: Partial<ExtraAttribute>) =>
    onChange(rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));

  return (
    <div className="space-y-3">
      {rows.map((row) => {
        const error = errors[`extras.${row.id}`];
        const normalized = normalizeAttributeKey(row.key);
        return (
          <div key={row.id}>
            <div className="flex items-start gap-2">
              <input
                className={cn('input min-w-0 flex-1', error && 'input-invalid')}
                placeholder={t.attributes.namePlaceholder}
                aria-label={t.attributes.nameLabel}
                autoComplete="off"
                value={row.key}
                onChange={(e) => update(row.id, { key: e.target.value })}
              />
              <input
                className="input min-w-0 flex-1"
                placeholder={t.attributes.valuePlaceholder}
                aria-label={t.attributes.valueFor(row.key)}
                autoComplete="off"
                value={row.value}
                onChange={(e) => update(row.id, { value: e.target.value })}
              />
              <button
                type="button"
                className="btn btn-ghost btn-icon shrink-0"
                aria-label={t.attributes.remove(row.key)}
                onClick={() => onChange(rows.filter((r) => r.id !== row.id))}
              >
                <X className="size-5" />
              </button>
            </div>
            {error ? (
              <p className="field-error">{error}</p>
            ) : (
              normalized &&
              normalized !== row.key && (
                <p className="muted mt-1 text-xs">
                  {t.attributes.savedAs} <code className="font-mono">{normalized}</code>
                </p>
              )
            )}
          </div>
        );
      })}
      <button
        type="button"
        className="btn btn-secondary w-full"
        onClick={() => onChange([...rows, newExtra()])}
      >
        <Plus className="size-5" aria-hidden />
        {t.attributes.add}
      </button>
    </div>
  );
}
