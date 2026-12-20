// src/pages/TrackRecordDay.js
//
// ONE GRADED DAY, at a stable URL: /track-record/day/<YYYY-MM-DD>.
//
// The Receipts cards and posts print a day ("2 of 4 calls held") and
// need somewhere permanent to point at; this is that page. It renders
// exactly the day the cards describe - same selection as the content
// machine (utils/receipts, the site twin of igPackage's selectReceipts):
// the day's calls graded, its passes listed and graded as leans, and the
// running record through the end of the day. Venue days, like
// everything else on the record.
import React, { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { lastName } from '../utils/names';
import { playerPhoto } from '../utils/playerPhotos';
import { cleanEvents } from '../utils/eventName';
import {
  receiptsForDay, runningRecordThrough, gradedDays, dayEvents, fmtDayLong,
} from '../utils/receipts';
import useDocMeta from '../utils/useDocMeta';
import './TrackRecordDay.css';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export default function TrackRecordDay() {
  const { day = '' } = useParams();
  const valid = DAY_RE.test(day);
  const [matches, setMatches] = useState(null);

  useEffect(() => {
    fetch(process.env.PUBLIC_URL + '/data/track_record.json')
      .then((r) => r.json())
      .then((d) => setMatches(cleanEvents(d.matches || [])))
      .catch(() => setMatches([]));
  }, []);

  const model = useMemo(() => {
    if (!matches || !valid) return null;
    const view = receiptsForDay(matches, day);
    const days = gradedDays(matches);
    const idx = days.indexOf(day);
    return {
      view,
      running: runningRecordThrough(matches, day),
      hasRows: view.n > 0 || view.passes.length > 0,
      // gradedDays is newest first: the next entry is the older day.
      prevDay: idx >= 0 && idx < days.length - 1 ? days[idx + 1] : null,
      nextDay: idx > 0 ? days[idx - 1] : null,
    };
  }, [matches, day, valid]);

  const view = model?.view;
  useDocMeta(
    view && model.hasRows
      ? `${fmtDayLong(day, { month: 'long', day: 'numeric', year: 'numeric' })}: ${view.correct} of ${view.n} Calls Held | Smash`
      : 'One Graded Day | Smash',
    view && model.hasRows
      ? `Every graded call from ${fmtDayLong(day, { month: 'long', day: 'numeric', year: 'numeric' })}: ${view.correct} of ${view.n} held, the passes graded too, and the running record through that day.`
      : 'One day of the public ledger: every call graded, at a stable URL.'
  );

  const events = view ? dayEvents(view.allRows) : [];

  return (
    <div className="td">
      <header className="td-head">
        <div className="td-eyebrow">The Ledger · One day</div>
        <h1 className="td-title">{valid ? fmtDayLong(day) : 'That is not a day'}</h1>
        {view && model.hasRows && (
          <p className="td-sub">
            <strong>{view.correct} of {view.n} calls held</strong>
            {events.length ? ` · ${events.join(' · ')}` : ''}
            {' · '}running record after this day:{' '}
            {model.running.correct.toLocaleString()} of {model.running.n.toLocaleString()} ({model.running.acc}%).
          </p>
        )}
        <p className="td-nav">
          <Link to="/track-record">← The full Ledger</Link>
          {model?.prevDay && <Link to={`/track-record/day/${model.prevDay}`}>← {fmtDayLong(model.prevDay, { month: 'short', day: 'numeric' })}</Link>}
          {model?.nextDay && <Link to={`/track-record/day/${model.nextDay}`}>{fmtDayLong(model.nextDay, { month: 'short', day: 'numeric' })} →</Link>}
        </p>
      </header>

      {!matches && <div className="td-skel" aria-hidden="true" />}
      {matches && (!valid || !model.hasRows) && (
        <p className="td-quiet">
          No graded matches on that day. Play was elsewhere, or the tour was quiet;
          the full log is on <Link to="/track-record">the Ledger</Link>.
        </p>
      )}

      {view && model.hasRows && (
        <>
          <div className="td-rows">
            {view.allRows.map((r) => (
              <div className="td-row" key={r.id}>
                <span className="td-face">
                  {playerPhoto(r.tour, r.winnerId) && (
                    <img src={playerPhoto(r.tour, r.winnerId)} alt="" loading="lazy" />
                  )}
                </span>
                <div className="td-row-main">
                  <div className="td-who">
                    {lastName(r.winnerName)} <span>def.</span> {lastName(r.loserName)}
                  </div>
                  <div className="td-sc">
                    {r.score} · {String(r.tour).toUpperCase()} · {String(r.surface).toUpperCase()} · {r.event}
                  </div>
                </div>
                <div className="td-mdl">
                  <div className="td-mp">{lastName(r.pickName)} {Math.round(r.pickProb * 100)}%</div>
                  <div className="td-ml">The call</div>
                </div>
                <div className={`td-stamp${r.correct ? '' : ' miss'}`}>{r.correct ? 'Called it' : 'Missed'}</div>
              </div>
            ))}
          </div>

          {view.passes.length > 0 && (
            <section className="td-passes" aria-label="Matches passed on">
              <h2 className="td-passes-title">Passed on · {view.passes.length} {view.passes.length === 1 ? 'match' : 'matches'}</h2>
              <p className="td-passes-note">
                Leans under the call bar: recorded and graded, never claimed. They count
                neither for nor against the record above.
              </p>
              {view.passes.map((r) => (
                <div className="td-pass-row" key={r.id}>
                  <span className="td-pass-match">
                    {lastName(r.winnerName)} def. {lastName(r.loserName)} · {r.score}
                  </span>
                  <span className="td-pass-lean">
                    Leaned {lastName(r.pickName)} {Math.round(r.pickProb * 100)}% · {r.correct ? 'lean was right' : 'lean was wrong'}
                  </span>
                </div>
              ))}
            </section>
          )}

          <p className="td-foot">
            Graded from the same ledger the <Link to="/track-record">Track Record</Link> page
            totals. Calls are the deployed pick for each match&apos;s tour and surface;
            a match under its cell&apos;s call bar is a pass, shown above, not a claim.
          </p>
        </>
      )}
    </div>
  );
}
