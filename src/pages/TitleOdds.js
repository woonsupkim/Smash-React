// src/pages/TitleOdds.js
//
// THE RACE: the title odds get their own page and a stable URL
// (/title-odds), instead of living as a section inside the draw page.
// The current odds for both tours, the movement between the last two
// snapshots, and the FULL snapshot history - every reading the model
// has published for this event, so a move can be checked against the
// whole run and not just the endpoints someone chose to quote.
//
// These are the model's own Monte Carlo title probabilities, simulated
// from the draw and the ratings (the same simulation that prices the
// draw page). They are not betting odds: no bookmaker's price is an
// input to them, and the page says so. While the event is a projection
// (the field not final), the page says that too, at the top.
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { lastName } from '../utils/names';
import { oddsMovement, fmtSnapshot } from '../utils/titleRace';
import useDocMeta from '../utils/useDocMeta';
import './TitleOdds.css';

const pct1 = (p) => `${(Math.round(p * 1000) / 10).toFixed(1)}%`;
const pct0 = (p) => `${Math.round(p * 100)}%`;

export default function TitleOdds() {
  const [events, setEvents] = useState(null);
  const [failed, setFailed] = useState(false);
  const [tour, setTour] = useState('atp');

  useEffect(() => {
    fetch(process.env.PUBLIC_URL + '/data/title_odds.json')
      .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
      .then((d) => setEvents(d.events || null))
      .catch(() => setFailed(true));
  }, []);

  const entry = events?.[tour] || null;
  useDocMeta(
    entry ? `${entry.event} Title Odds: The Race | Smash` : 'Title Odds: The Race | Smash',
    'Simulated title odds for the next slam, with the full snapshot history: every reading the model has published, and the movement between them.'
  );

  const movement = useMemo(() => (entry ? oddsMovement(entry) : null), [entry]);

  // History table columns: the eight players with the highest PEAK odds
  // across the run - an eliminated favorite's collapse is part of the
  // story, so the columns are not just whoever leads today.
  const history = useMemo(() => {
    const hist = (entry?.history || []).filter((h) => h.odds && Object.keys(h.odds).length > 1);
    if (!hist.length) return null;
    const peak = new Map();
    for (const h of hist) {
      for (const [n, v] of Object.entries(h.odds)) peak.set(n, Math.max(peak.get(n) || 0, v));
    }
    const names = [...peak.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n]) => n);
    return { rows: [...hist].reverse(), names };
  }, [entry]);

  const top = (entry?.odds || []).slice(0, 20);
  const fieldRest = (entry?.odds || []).slice(20);
  const fieldRestProb = fieldRest.reduce((s, p) => s + (p.prob || 0), 0);
  const maxProb = top.length ? top[0].prob : 0;

  return (
    <div className="to">
      <header className="to-head">
        <div className="to-eyebrow">Title odds · The race</div>
        <h1 className="to-title">{entry ? entry.event : 'Title odds'}</h1>
        {entry && (
          <p className="to-status">
            {entry.status === 'projection'
              ? <>Projection · simulated from a projected field of {entry.fieldSize}. The field is not final until the draw is set, and these numbers will move when it is.</>
              : <>Live · simulated on the set draw of {entry.fieldSize}.</>}
            {' '}Snapshot {fmtSnapshot(entry.updatedAt)}.
          </p>
        )}
        <p className="to-method">
          The model&apos;s own Monte Carlo title probabilities, simulated from the draw and the
          ratings. Not betting odds: no bookmaker&apos;s price is an input. The same simulation
          prices <Link to="/draw">the draw, round by round</Link>.
        </p>
        <div className="to-toggle" role="group" aria-label="Tour">
          {[['atp', 'ATP'], ['wta', 'WTA']].map(([t, label]) => (
            <button
              key={t} type="button"
              className={`to-toggle-btn${tour === t ? ' active' : ''}`}
              onClick={() => setTour(t)}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      {failed && <p className="to-quiet">The title odds would not load. The race is also on <Link to="/draw">the draw page</Link>.</p>}
      {!entry && !failed && <div className="to-skel" aria-hidden="true" />}

      {entry && (
        <>
          <section className="to-panel" aria-label="Current title odds">
            <h2 className="to-panel-title">The race now · {tour.toUpperCase()}</h2>
            <div className="to-rows">
              {top.map((p, i) => (
                <div className="to-row" key={p.id}>
                  <span className="to-rank">{i + 1}</span>
                  <Link className="to-name" to={`/player/${tour}/${p.id}`}>{p.name}</Link>
                  <span className="to-bar"><span className="to-fill" style={{ width: `${Math.max(2, Math.round((p.prob / maxProb) * 100))}%` }} /></span>
                  <span className="to-prob">{pct1(p.prob)}</span>
                </div>
              ))}
              {fieldRest.length > 0 && (
                <div className="to-row rest">
                  <span className="to-rank">·</span>
                  <span className="to-name">The rest of the field ({fieldRest.length} players)</span>
                  <span className="to-bar"><span className="to-fill dim" style={{ width: `${Math.max(2, Math.round((fieldRestProb / maxProb) * 100))}%` }} /></span>
                  <span className="to-prob">{pct1(fieldRestProb)}</span>
                </div>
              )}
            </div>
          </section>

          {movement && (
            <section className="to-panel" aria-label="Movement since the last snapshot">
              <h2 className="to-panel-title">
                Moved · {fmtSnapshot(movement.fromDate)} → {fmtSnapshot(movement.toDate)}
              </h2>
              <div className="to-moves">
                {movement.risers.map((m) => (
                  <div className="to-move" key={`r-${m.name}`}>
                    <span className="to-move-name">{lastName(m.name)}</span>
                    <span className="to-move-val up">{pct0(m.from)} → {pct0(m.to)}</span>
                  </div>
                ))}
                {movement.fallers.map((m) => (
                  <div className="to-move" key={`f-${m.name}`}>
                    <span className="to-move-name">{lastName(m.name)}</span>
                    <span className="to-move-val dn">{pct0(m.from)} → {pct0(m.to)}</span>
                  </div>
                ))}
              </div>
              <p className="to-note">
                Shown only where the printed number actually moved. A rise that prints the
                same at both ends is not a rise, whatever the unrounded figure says.
              </p>
            </section>
          )}

          {history && (
            <section className="to-panel" aria-label="Snapshot history">
              <h2 className="to-panel-title">Every snapshot · {history.rows.length} readings</h2>
              <div className="to-table-wrap">
                <table className="to-table">
                  <thead>
                    <tr>
                      <th scope="col">Date</th>
                      {history.names.map((n) => <th scope="col" key={n}>{lastName(n)}</th>)}
                      <th scope="col">Field</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.rows.map((h, i) => (
                      <tr key={h.date} className={i === 0 ? 'latest' : undefined}>
                        <th scope="row">{fmtSnapshot(h.date)}{i === 0 ? ' · latest' : ''}</th>
                        {history.names.map((n) => (
                          <td key={n}>{h.odds[n] != null ? pct0(h.odds[n]) : '–'}</td>
                        ))}
                        <td>{h.fieldSize || '–'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="to-note">
                The eight columns are the highest peaks of the run, not just today&apos;s
                leaders: a favorite who collapsed is part of the race&apos;s story. Full
                fields for every snapshot are in the data file behind this page.
              </p>
            </section>
          )}

          <p className="to-foot">
            The other tour&apos;s race is one toggle away. Every call the model makes at
            this event grades on <Link to="/track-record">the Ledger</Link>.
          </p>
        </>
      )}
    </div>
  );
}
