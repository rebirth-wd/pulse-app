import { useAsync, useExtraClients } from "../../lib/api";
import { formatDuration } from "../../lib/format";

/** Today tile: how fast the business answers new enquiries, over the last 30 days. */
export function ResponseClockTile() {
  const { features } = useExtraClients();
  const clock = useAsync(() => features.responseClock(), []);
  const c = clock.data;
  return (
    <div className="ds-kpi" data-feature="instant-response" data-testid="response-clock">
      <span className="ds-kpi__value">{!c ? "–" : c.averageSeconds == null ? "No replies yet" : formatDuration(c.averageSeconds)}</span>
      <span className="ds-kpi__label">Average time to first reply ({c ? `${c.repliedCount} replied, last ${c.days} days` : "last 30 days"})</span>
    </div>
  );
}
