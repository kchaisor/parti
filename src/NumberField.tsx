import { useEffect, useState } from 'react';
import { parseNumber } from './lib/sketch/mass';

function formatField(value: number, decimals?: number): string {
  return decimals === undefined ? String(value) : value.toFixed(decimals);
}

export function NumberField({ label, testId, value, valid, step, hint, sourceHint, onValid, decimals }: {
  label: string;
  testId: string;
  value: number;
  valid: (n: number) => boolean;
  step: string;
  hint: string;
  sourceHint: string;
  onValid: (n: number) => void;
  decimals?: number;
}) {
  const [draft, setDraft] = useState(() => formatField(value, decimals));
  useEffect(() => {
    if (parseNumber(draft) !== value) setDraft(formatField(value, decimals));
  }, [value]);
  const n = parseNumber(draft);
  const ok = valid(n);
  return (
    <label className="field">
      <span>
        {label}
        <span className="hint" data-testid={`${testId}-label`}>
          {' '}
          · {sourceHint}
        </span>
      </span>
      <input
        type="number"
        inputMode="decimal"
        data-testid={testId}
        step={step}
        value={draft}
        aria-invalid={!ok}
        onChange={(e) => {
          setDraft(e.target.value);
          const next = parseNumber(e.target.value);
          if (valid(next)) onValid(next);
        }}
        onBlur={() => {
          if (valid(parseNumber(draft))) setDraft(formatField(value, decimals));
        }}
      />
      {!ok && <span className="error" role="alert">{hint} Using {value} until fixed.</span>}
    </label>
  );
}
