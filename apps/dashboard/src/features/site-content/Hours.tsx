import { HOURS_DAYS, HOURS_DAY_NAMES, HOURS_MAX_EXCEPTIONS, type HoursDay, type HoursException, type HoursSpan, type HoursValue } from "@rebirth-wd/shared";
import "./hours.css";

const USUAL: HoursSpan = { open: "09:00", close: "17:00" };

/** An hours field with nothing set: closed every day, no special dates. */
export const emptyHours = (): HoursValue => ({ week: Object.fromEntries(HOURS_DAYS.map((d) => [d, null])) as Record<HoursDay, HoursSpan | null>, exceptions: [] });

function Times({ id, what, span, onChange }: { id: string; what: string; span: HoursSpan; onChange(span: HoursSpan): void }) {
  return (
    <span className="pulse-hours__times">
      <label className="ds-visually-hidden" htmlFor={`${id}-open`}>
        {what} opens
      </label>
      <input className="ds-input" id={`${id}-open`} type="time" value={span.open} onChange={(e) => onChange({ ...span, open: e.target.value })} />
      <span aria-hidden="true">to</span>
      <label className="ds-visually-hidden" htmlFor={`${id}-close`}>
        {what} closes
      </label>
      <input className="ds-input" id={`${id}-close`} type="time" value={span.close} onChange={(e) => onChange({ ...span, close: e.target.value })} />
    </span>
  );
}

/**
 * The editor for an `hours` field (D73): a week of opening times, and dated exceptions such as a public holiday.
 * It keeps the value in the shape the API stores; the API checks it.
 */
export function Hours({ id, value, onChange }: { id: string; value: HoursValue; onChange(value: HoursValue): void }) {
  const setDay = (day: HoursDay, span: HoursSpan | null) => onChange({ ...value, week: { ...value.week, [day]: span } });
  const setException = (i: number, next: HoursException) => onChange({ ...value, exceptions: value.exceptions.map((e, j) => (j === i ? next : e)) });
  return (
    <div className="pulse-hours">
      <ul className="pulse-hours__week">
        {HOURS_DAYS.map((day) => {
          const span = value.week[day];
          const name = HOURS_DAY_NAMES[day];
          return (
            <li key={day} className="pulse-hours__row">
              <span className="ds-check pulse-hours__day">
                <input type="checkbox" id={`${id}-${day}`} checked={!!span} onChange={(e) => setDay(day, e.target.checked ? USUAL : null)} />
                <label htmlFor={`${id}-${day}`}>{name}</label>
              </span>
              {span ? <Times id={`${id}-${day}`} what={name} span={span} onChange={(s) => setDay(day, s)} /> : <span className="pulse-hours__closed">Closed</span>}
            </li>
          );
        })}
      </ul>
      <fieldset className="ds-fieldset pulse-stack">
        <legend className="ds-label">Public holidays and special dates</legend>
        <span className="ds-hint">A date when the hours above don't apply, like Christmas Day or a short day before a long weekend.</span>
        {value.exceptions.length ? (
          <ul className="pulse-hours__dates">
            {value.exceptions.map((e, i) => {
              const n = i + 1;
              const closed = e.open === undefined && e.close === undefined;
              return (
                <li key={i} className="pulse-hours__date">
                  <div className="ds-field">
                    <label className="ds-label" htmlFor={`${id}-x${i}-date`}>
                      Date {n}
                    </label>
                    <input className="ds-input" id={`${id}-x${i}-date`} type="date" value={e.date} onChange={(ev) => setException(i, { ...e, date: ev.target.value })} />
                  </div>
                  <div className="ds-field">
                    <label className="ds-label" htmlFor={`${id}-x${i}-label`}>
                      What it is (optional)
                    </label>
                    <input className="ds-input" id={`${id}-x${i}-label`} maxLength={60} value={e.label ?? ""} onChange={(ev) => setException(i, { ...e, label: ev.target.value })} />
                  </div>
                  <div className="pulse-hours__row">
                    <span className="ds-check">
                      <input
                        type="checkbox"
                        id={`${id}-x${i}-closed`}
                        checked={closed}
                        onChange={(ev) => setException(i, ev.target.checked ? { date: e.date, ...(e.label ? { label: e.label } : {}) } : { ...e, ...USUAL })}
                      />
                      <label htmlFor={`${id}-x${i}-closed`}>Closed all day</label>
                    </span>
                    {closed ? null : <Times id={`${id}-x${i}`} what={`Date ${n}`} span={{ open: e.open ?? "", close: e.close ?? "" }} onChange={(s) => setException(i, { ...e, ...s })} />}
                  </div>
                  <button type="button" className="ds-button ds-button--ghost" onClick={() => onChange({ ...value, exceptions: value.exceptions.filter((_, j) => j !== i) })}>
                    Remove<span className="ds-visually-hidden"> date {n}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
        {value.exceptions.length < HOURS_MAX_EXCEPTIONS ? (
          <div>
            <button type="button" className="ds-button" onClick={() => onChange({ ...value, exceptions: [...value.exceptions, { date: "" }] })}>
              Add a date
            </button>
          </div>
        ) : null}
      </fieldset>
    </div>
  );
}
