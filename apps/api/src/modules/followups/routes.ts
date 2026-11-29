import type { PulseModule } from "../../types";
import { flagOverdueLeads } from "./jobs";

export const followups: PulseModule = { name: "followups", jobs: [flagOverdueLeads] };
