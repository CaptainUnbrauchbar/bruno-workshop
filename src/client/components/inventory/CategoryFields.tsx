// Felder der Kategorie-Vorlage (z. B. Gewinde, Länge, Material bei Schrauben).

import type { CategoryTemplate, FieldDef } from '../../../shared/inventory/schemas';
import { useT } from '../../i18n';
import type { FormErrors } from '../../lib/inventory/itemForm';
import { ColorField } from './ColorField';
import { Combobox } from './Combobox';
import { FormField, SuggestionChips, UnitInput } from '../FormField';

interface CategoryFieldsProps {
  template: CategoryTemplate;
  values: Record<string, string>;
  errors: FormErrors;
  onChange: (key: string, value: string) => void;
  /** Felder, die das Formular selbst darstellt (z. B. Filament-Gewichte in eigenem Abschnitt). */
  exclude?: readonly string[];
  /** Auswahlliste je Key für Textfelder (z. B. Hersteller, bereits benutzte Werte). */
  suggestions?: Readonly<Record<string, readonly string[]>>;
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
            // Farbname nur vorbelegen, wenn noch keiner eingetragen ist.
            if (!(values[key] ?? '').trim()) onChange(key, value);
          }}
        />
      ))}
    </div>
  );
}
