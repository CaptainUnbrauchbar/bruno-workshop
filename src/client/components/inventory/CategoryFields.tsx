// Fields of the category template (for screws, for example: thread, length, material).

import { joinRangeInput, RANGE_SEPARATOR, splitRangeInput } from '../../../shared/inventory/range';
import type { CategoryTemplate, FieldDef } from '../../../shared/inventory/schemas';
import { useT } from '../../i18n';
import type { FormErrors } from '../../lib/inventory/itemForm';
import { ColorField } from './ColorField';
import { Combobox } from './Combobox';
import { FormField, SuggestionChips, UnitInput } from '../FormField';
import { cn } from '../../lib/cn';

interface CategoryFieldsProps {
  template: CategoryTemplate;
  values: Record<string, string>;
  errors: FormErrors;
  onChange: (key: string, value: string) => void;
  /** Fields the form shows itself (for example the filament weights in a section of their own). */
  exclude?: readonly string[];
  /** List of choices per key for text fields (for example manufacturers, values used already). */
  suggestions?: Readonly<Record<string, readonly string[]>>;
}

/** Range: two compact number inputs, “from” and “to” (optional), the unit after them. */
function RangeInput({
  field,
  value,
  id,
  invalid,
  describedBy,
  onChange,
}: {
  field: FieldDef;
  value: string;
  id: string;
  invalid: boolean;
  describedBy?: string;
  onChange: (value: string) => void;
}) {
  const t = useT();
  const [from, to] = splitRangeInput(value);
  return (
    <div className="flex items-center gap-2">
      <input
        id={id}
        className={cn('input tabular-nums min-w-0 flex-1', invalid && 'input-invalid')}
        inputMode="decimal"
        autoComplete="off"
        placeholder={t.itemForm.rangeFrom}
        aria-label={t.itemForm.rangeFromLabel(field.label)}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        value={from}
        onChange={(e) => onChange(joinRangeInput(e.target.value, to))}
      />
      <span className="muted" aria-hidden="true">
        {RANGE_SEPARATOR}
      </span>
      <input
        className={cn('input tabular-nums min-w-0 flex-1', invalid && 'input-invalid')}
        inputMode="decimal"
        autoComplete="off"
        placeholder={t.itemForm.rangeTo}
        aria-label={t.itemForm.rangeToLabel(field.label)}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        value={to}
        onChange={(e) => onChange(joinRangeInput(from, e.target.value))}
      />
      {field.unit && <span className="muted shrink-0 text-sm">{field.unit}</span>}
    </div>
  );
}

function FieldInput({
  field,
  value,
  error,
  suggestions,
  onChange,
  onChangeOther,
}: {
  field: FieldDef;
  value: string;
  error?: string;
  suggestions?: readonly string[];
  onChange: (value: string) => void;
  onChangeOther: (key: string, value: string) => void;
}) {
  const t = useT();
  return (
    <FormField label={field.label} error={error}>
      {(props) =>
        field.kind === 'text' && suggestions && suggestions.length > 0 ? (
          <Combobox
            id={props.id}
            describedBy={props['aria-describedby']}
            label={field.label}
            options={suggestions}
            invalid={Boolean(error)}
            value={value}
            onChange={onChange}
          />
        ) : field.kind === 'range' ? (
          <RangeInput
            field={field}
            value={value}
            id={props.id}
            invalid={Boolean(error)}
            describedBy={props['aria-describedby']}
            onChange={onChange}
          />
        ) : field.kind === 'color' ? (
          <ColorField
            id={props.id}
            value={value}
            invalid={Boolean(error)}
            describedBy={props['aria-describedby']}
            onChange={onChange}
            onPickNamed={(name) => onChangeOther('farbe_name', name)}
          />
        ) : (
          <>
            <UnitInput
              {...props}
              unit={field.unit}
              invalid={Boolean(error)}
              value={value}
              inputMode={field.kind === 'number' ? 'decimal' : undefined}
              autoComplete="off"
              onChange={(e) => onChange(e.target.value)}
            />
            {field.kind === 'select' && field.options && (
              <SuggestionChips
                label={t.combobox.suggestions(field.label)}
                options={field.options}
                value={value}
                onPick={onChange}
              />
            )}
          </>
        )
      }
    </FormField>
  );
}

export function CategoryFields({
  template,
  values,
  errors,
  onChange,
  exclude = [],
  suggestions = {},
}: CategoryFieldsProps) {
  const fields = template.fields.filter((f) => !exclude.includes(f.key));
  if (fields.length === 0) return null;
  return (
    <div className="grid gap-4 *:min-w-0 sm:grid-cols-2">
      {fields.map((field) => (
        <FieldInput
          key={field.key}
          field={field}
          value={values[field.key] ?? ''}
          error={errors[`fields.${field.key}`]}
          suggestions={suggestions[field.key]}
          onChange={(value) => onChange(field.key, value)}
          onChangeOther={(key, value) => {
            // Pre-fill the colour name only if none has been entered yet.
            if (!(values[key] ?? '').trim()) onChange(key, value);
          }}
        />
      ))}
    </div>
  );
}
