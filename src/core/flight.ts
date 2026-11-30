// Compatibility entry point for the Flight API.
export {
  exportFlight,
  flightShowFromBundle,
  generateFlightKey,
  loadFlightBundle,
  signFlightBundle,
  verifyFlightBundle,
} from "./flight/bundles.js";
export type { FlightBundleSignature, FlightBundleVerifyResult, FlightExportResult } from "./flight/bundles.js";
export { renderFlightBundleVerify, renderFlightExport, renderFlightHtml } from "./flight/bundle-report.js";
export { appendFlightEvent, flightEventHash, readFlightEvents, verifyFlightEvents } from "./flight/events.js";
export { renderFlightStatsHtml } from "./flight/html-reports.js";
export { renderFlightCompare, renderFlightCompareHtml } from "./flight/compare-reports.js";
export { compareFlights, compareFlightShows } from "./flight/comparison.js";
export type { FlightCompareResult, FlightCompareSide } from "./flight/comparison.js";
export { diffFlight, diffFlightBundle, renderFlightBundleDiff, renderFlightDiff } from "./flight/diffs.js";
export type { FlightBundleDiffResult, FlightDiffResult } from "./flight/diffs.js";
export { bisectFlight, proveClaim } from "./flight/proof.js";
export type { FlightBisectResult, FlightBisectStep, FlightProofResult, FlightProofStep } from "./flight/proof.js";
export { renderFlightGrep, renderFlightStats } from "./flight/query-reports.js";
export {
  auditFlights,
  filterFlightEvents,
  FLIGHT_EVENT_KINDS,
  flightStats,
  flightStatus,
  grepFlightBundle,
  grepFlights,
} from "./flight/queries.js";
export { createCheckpoint, execInFlight } from "./flight/runner.js";
export {
  renderFlightAudit,
  renderFlightCheckpoint,
  renderFlightDelete,
  renderFlightEnd,
  renderFlightExec,
  renderFlightList,
  renderFlightPrune,
  renderFlightShow,
  renderFlightStart,
  renderFlightStatus,
  renderFlightSummary,
  renderFlightVerify,
} from "./flight/session-reports.js";
export {
  activeFlight,
  addFlightNote,
  deleteFlight,
  endFlight,
  flightsRoot,
  listFlights,
  newFlightId,
  pruneFlights,
  requireActiveFlight,
  showFlight,
  startFlight,
} from "./flight/sessions.js";
export type { FlightNoteResult } from "./flight/sessions.js";
export type * from "./flight/types.js";
export { renderFlightBisect, renderFlightProof, renderFlightReplay, renderFlightRestore } from "./flight/worktree-reports.js";
export { replayFlight, restoreFlight } from "./flight/worktrees.js";
