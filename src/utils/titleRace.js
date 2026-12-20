// src/utils/titleRace.js
//
// The title race, as both the home page and the Title Odds page show it:
// the current favorite per tour and the movement between snapshots.
//
// oddsMovement is the site-side twin of the content machine's copy in
// data-pipeline/lib/igPackage.js - same inputs (an event's history of
// {date, odds} snapshots), same rule: a move counts only when the PRINTED
// number moved. A rise from 15.2% to 15.4% prints "15% -> 15%" and is not
// a rise, whatever the unrounded delta says.

/**
 * Movement between the last two history snapshots of a title-odds event.
 * Null when the data cannot support it (fewer than two snapshots, or no
 * player priced in both).
 */
export function oddsMovement(eventObj) {
  const hist = eventObj?.history || [];
  if (hist.length < 2) return null;
  const prev = hist[hist.length - 2], last = hist[hist.length - 1];
  const names = Object.keys(last.odds || {}).filter((k) => prev.odds && prev.odds[k] != null);
  if (!names.length) return null;
  const moves = names.map((name) => ({ name, from: prev.odds[name], to: last.odds[name], delta: last.odds[name] - prev.odds[name] }));
  const risers = moves.filter((m) => Math.round(m.to * 100) > Math.round(m.from * 100)).sort((a, b) => b.delta - a.delta).slice(0, 3);
  const fallers = moves.filter((m) => Math.round(m.to * 100) < Math.round(m.from * 100)).sort((a, b) => a.delta - b.delta).slice(0, 3);
  if (!risers.length && !fallers.length) return null;
  return {
    event: eventObj.event, tour: eventObj.tour, status: eventObj.status,
    fromDate: prev.date, toDate: last.date, risers, fallers,
    top: (eventObj.odds || []).slice(0, 3).map((p) => ({ name: p.name, prob: p.prob })),
  };
}

/** The current favorite of a title-odds event, or null. */
export function raceFavorite(eventObj) {
  const top = (eventObj?.odds || [])[0];
  return top ? { id: top.id, name: top.name, prob: top.prob } : null;
}

/** "DEC 15" for a snapshot date or stamp. */
export function fmtSnapshot(day) {
  if (!day) return '';
  return new Date(`${String(day).slice(0, 10)}T12:00:00Z`)
    .toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
    .toUpperCase();
}
