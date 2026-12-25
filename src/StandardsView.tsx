import { useState } from 'react';
import { PLANNING_SCHEMES_URL } from './lib/planningLinks';
import type { FitPlan, FittedForm } from './lib/sketch/fitStandards';
import { standardsSummary, type CheckStatus, type StandardsResult } from './lib/sketch/standardChecks';

const STATUS_LABEL: Record<CheckStatus, string> = { meets: 'Meets', over: 'Misses', check: 'Check by hand' };

interface Props {
  result: StandardsResult;
  fit?: FitPlan | null;
  onFit?: (form: FittedForm) => void;
  initialOpen?: boolean;
}

export function StandardsView({ result, fit = null, onFit, initialOpen = false }: Props) {
  const [open, setOpen] = useState(initialOpen);
  const checks = result.state === 'no-zone' ? [] : result.checks;
  return (
    <div className="flag" data-testid="standards" data-misses={checks.some((c) => c.status === 'over')} data-open={open}>
      <div className="flag-head">
        <strong>Housing standards (guide only)</strong>
        <button type="button" className="link" data-testid="standards-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'less' : 'more'}
        </button>
      </div>
      {(!open || result.state !== 'checked') && <p data-testid="standards-summary">{standardsSummary(result)}</p>}
      {fit?.kind === 'fit' && (
        <div className="fit">
          <button type="button" data-testid="fit" onClick={() => onFit?.(fit.form)}>
            Fit to standard
          </button>
          <span data-testid="fit-summary">{fit.summary}</span>
        </div>
      )}
      {fit?.kind === 'cannot' && <p data-testid="fit-cannot">{fit.reason}</p>}
      {open && (
        <div data-testid="standards-detail">
          {result.state === 'checked' && <p>{result.code.name}</p>}
          <ul className="checks">
            {checks.map((c) => (
              <li key={c.id} data-check={c.id} data-status={c.status}>
                <span className="check-head">
                  <a href={c.sourceUrl} target="_blank" rel="noreferrer">
                    {c.label}
                  </a>
                  <strong>{STATUS_LABEL[c.status]}</strong>
                </span>
                {c.detail}
              </li>
            ))}
          </ul>
          <p className="muted">
            Statewide figures{result.state === 'checked' ? ` (${result.code.version})` : ''}. A council&apos;s zone schedule or an overlay can change them: check the{' '}
            <a href={PLANNING_SCHEMES_URL} target="_blank" rel="noreferrer">
              planning scheme
            </a>
            . Overshadowing and overlooking are not checked. Not survey-grade: Vicmap Property accuracy is about 0.1–25 m.
          </p>
        </div>
      )}
    </div>
  );
}
