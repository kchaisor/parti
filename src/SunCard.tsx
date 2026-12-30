import { SUN_DAYS, clock, type SunDay } from './lib/sketch/sun';
import { duration } from './lib/sketch/shadedLots';
import type { SunView } from './useSun';

const FIRST_MIN = 7 * 60;
const LAST_MIN = 18 * 60;

const share = (part: number) => (part < 0.01 ? 'under 1%' : `up to ${Math.round(part * 100)}%`);

export function SunCard({ sun, shaped }: { sun: SunView; /** The ground has its real shape, and is not flat. */ shaped: boolean }) {
  if (!sun.open) {
    return (
      <div className="sun closed">
        <button type="button" data-testid="sun-open" aria-expanded={false} onClick={() => sun.setOpen(true)}>
          Sun and shadow
        </button>
      </div>
    );
  }
  return (
    <section className="sun" aria-label="Sun and shadow" data-testid="sun-card">
      <div className="sun-head">
        <h2>Sun and shadow</h2>
        <button type="button" data-testid="sun-close" aria-expanded={true} onClick={() => sun.setOpen(false)}>
          Hide
        </button>
      </div>
      <div className="days" role="radiogroup" aria-label="Day">
        {(Object.keys(SUN_DAYS) as SunDay[]).map((id) => (
          <button key={id} type="button" role="radio" data-testid={`sun-${id}`} aria-checked={sun.day === id} className={sun.day === id ? 'on' : ''} onClick={() => sun.setDay(id)}>
            {SUN_DAYS[id].label}
          </button>
        ))}
      </div>
      <label className="time">
        <strong data-testid="sun-time">{clock(sun.minutes)}</strong>
        <input
          type="range"
          aria-label="Time of day"
          aria-valuetext={clock(sun.minutes)}
          data-testid="sun-slider"
          min={FIRST_MIN}
          max={LAST_MIN}
          step={5}
          value={sun.minutes}
          onChange={(e) => sun.setMinutes(Number(e.target.value))}
        />
      </label>
      {!sun.sunUp && (
        <p role="status" data-testid="sun-low">
          The sun is down or too low to show a shadow.
        </p>
      )}
      <p className="muted">
        A guide, not a planning check. {shaped ? 'Shadows follow the slope of the ground, worked out from Vicmap contours, and the hills shade the ground too.' : 'The ground is taken as level.'} Only the buildings you have drawn cast a shadow, with no trees, fences or neighbouring buildings.
      </p>
      <h3>Lots in shadow, 9 am to 3 pm</h3>
      {shaped && <p className="muted">From your buildings only, not from the hills.</p>}
      {!sun.complete && (
        <p className="error" role="status" data-testid="sun-partial">
          Some lots the shadow reaches have not loaded, so this list may be short. Zoom out a little to load them.
        </p>
      )}
      {sun.lots.length === 0 && sun.complete && <p data-testid="sun-none">The shadow stays off the lots around this one.</p>}
      <ul data-testid="sun-lots">
        {sun.lots.map((lot) => (
          <li key={lot.pfi}>
            <button type="button" aria-pressed={sun.picked === lot.pfi} onClick={() => sun.pick(sun.picked === lot.pfi ? null : lot.pfi)}>
              <span>{lot.side}</span>
              <strong>{duration(lot.minutes)}</strong>
              <small>{share(lot.peakShare)} of the lot at once</small>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
