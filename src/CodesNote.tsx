import { PLANNING_SCHEMES_URL } from './lib/planningLinks';

export function CodesNote() {
  return (
    <p className="muted" data-testid="codes-note">
      Codes only, from the point clicked. Schedule numbers are not shown; see the{' '}
      <a href={PLANNING_SCHEMES_URL} target="_blank" rel="noreferrer">
        planning scheme
      </a>
      .
    </p>
  );
}
