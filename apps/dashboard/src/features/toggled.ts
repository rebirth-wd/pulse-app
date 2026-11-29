/**
 * Per-client features (Phase 1 prototype). Each is off for a business until the operator switches it on,
 * and when it is off none of this renders or fetches: the shell and the lead inbox only mount an entry whose
 * `feature` is in `me.features`. A feature is a folder under src/features/<name>/ plus its lines here.
 */
import type { DashboardEnquiryDetail, FeatureKey } from "@rebirth-wd/shared";
import type { ComponentType } from "react";
import { AttributionPanel } from "./attribution/AttributionPanel";
import { Sources } from "./attribution/Sources";
import { ReplyDraftPanel } from "./instant-response/ReplyDraft";
import { ResponseClockTile } from "./instant-response/ResponseClock";

/** Extra pages in the main nav. */
export const toggledPages: Array<{ feature: FeatureKey; path: string; label: string; component: ComponentType }> = [{ feature: "attribution", path: "/sources", label: "Sources", component: Sources }];

/** Extra sections in the lead drawer, in this order. */
export const leadPanels: Array<{ feature: FeatureKey; component: ComponentType<{ lead: DashboardEnquiryDetail; onChanged(): void }> }> = [
  { feature: "instant-response", component: ReplyDraftPanel },
  { feature: "attribution", component: AttributionPanel },
];

/** Extra tiles in the Today row above the leads. */
export const todayTiles: Array<{ feature: FeatureKey; component: ComponentType }> = [{ feature: "instant-response", component: ResponseClockTile }];

export const enabled = <T extends { feature: FeatureKey }>(list: T[], features: FeatureKey[] | undefined): T[] => list.filter((x) => features?.includes(x.feature));
