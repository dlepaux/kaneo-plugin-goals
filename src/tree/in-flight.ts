// Which columns hold work in flight: started, not yet done.
//
// Kaneo has no notion of a work-in-progress column: a board names its own
// "doing", keeps Kaneo's default "in-progress", or adds a "review" step before
// done. A card in any of them is in progress, so the Now lanes, a goal's
// `active` flag, the Now filter and the activity feed all read this one list.
export const IN_FLIGHT_STATUSES: readonly string[] = ["doing", "in-progress", "review"];

const IN_FLIGHT = new Set(IN_FLIGHT_STATUSES);

export function isInFlight(status: string | null): boolean {
  return status !== null && IN_FLIGHT.has(status.trim().toLowerCase());
}

// A move into flight from outside it. A card going on from doing to review
// keeps the start it already had.
export function entersFlight(from: string | null, to: string | null): boolean {
  return isInFlight(to) && !isInFlight(from);
}
