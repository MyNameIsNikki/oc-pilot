import { flightShowFromBundle, loadFlightBundle, verifyFlightBundle } from "./bundles.js";
import { compareFlights, compareFlightShows } from "./comparison.js";
import { filterFlightEvents } from "./queries.js";
import { listFlights, showFlight } from "./sessions.js";
import type { FlightShow } from "./types.js";

export function inspectFlight(cwd: string, id?: string, bundlePath?: string) {
  return bundlePath ? flightShowFromBundle(loadFlightBundle(bundlePath)) : showFlight(cwd, id);
}

export function selectFlightEvents(show: FlightShow, kind?: string, last?: number) {
  const events = kind === undefined && last === undefined
    ? show.events
    : filterFlightEvents(show.events, kind, last);
  return { show: { ...show, events }, totalEvents: show.events.length };
}

export function listRecentFlights(cwd: string, limit?: number) {
  const flights = listFlights(cwd);
  return limit === undefined ? flights : flights.slice(0, limit);
}

export function compareFlightSources(cwd: string, first: string, second: string, bundles: boolean) {
  return bundles
    ? compareFlightShows(inspectFlight(cwd, undefined, first), inspectFlight(cwd, undefined, second))
    : compareFlights(cwd, first, second);
}

// Inspecting a bundle does not require verifying its optional signature.
export function isFlightBundleIntact(file: string): boolean {
  const check = verifyFlightBundle(file);
  return check.digestOk && check.chainOk;
}
