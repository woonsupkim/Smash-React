// src/pages/Home.js
//
// TODAY AT THE TOURNAMENT (Concept B, approved Dec 20, 2026). The front
// page is the day, not a pitch: the permanent record strip rides at the
// top of the site (components/RecordStrip), and this page leads with the
// most recent graded day's receipt - in the off-season the last graded
// day there is, dated honestly - beside today's calls or the countdown
// to the next event, and the title race.
//
// The staking headline and the Risk Lab framing that used to lead this
// page are retired (the page and its routes went with them; /risk and
// /parlay redirect to the Ledger). What the model is worth is answered
// by the record, not by a plan.
//
// Every number on the page is computed from the same published data the
// content machine reads: the receipt and the running record from
// track_record.json via utils/receipts (the site twin of
// data-pipeline/lib/igPackage), today's calls from predictions.json under
// the one call policy (utils/deployedPick.ledgerNoCall), the race from
// title_odds.json via utils/titleRace. Nothing is typed in.
import React, { useEffect, useMemo, useState } from 'react';
import { lastName } from '../utils/names';
import { Link } from 'react-router-dom';
import { playerPhoto } from '../utils/playerPhotos';
import { isToday, stillUpcoming } from '../utils/matchTime';
import { ledgerNoCall } from '../utils/deployedPick';
import { nextSlam } from '../utils/slamCalendar';
import {
  receiptsForDay, runningRecordThrough, gradedDays, dayEvents, fmtDayLong, venueDay,
} from '../utils/receipts';
import { oddsMovement, raceFavorite, fmtSnapshot } from '../utils/titleRace';
import './Home.css';

const SLAM_CITIES = {
  'Australian Open': 'Melbourne',
  'French Open': 'Paris',
  Wimbledon: 'London',
  'US Open': 'New York',
};

// The venue day before today, as a calendar step (never hour arithmetic).
function venueYesterday() {
  const [y, m, d] = venueDay(new Date().toISOString()).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) - 864e5).toISOString().slice(0, 10);
}

const pct1 = (p) => `${(Math.round(p * 1000) / 10).toFixed(1)}%`;

export default function Home() {
  // The last graded day's receipt + the running record through it.
  const [receipt, setReceipt] = useState({ state: 'loading' });
  useEffect(() => {
    fetch(process.env.PUBLIC_URL + '/data/track_record.json')
      .then((r) => { if (!r.ok) throw new Error('bad response'); return r.json(); })
      .then((d) => {
        const matches = d.matches || [];
        // The most recent venue day holding at least one graded CALL. A
        // day of passes only has no receipt to lead with.
        let view = null;
        for (const day of gradedDays(matches)) {
          const v = receiptsForDay(matches, day);
          if (v.n > 0) { view = v; break; }
        }
        if (!view) { setReceipt({ state: 'empty' }); return; }
        setReceipt({ state: 'ready', view, running: runningRecordThrough(matches, view.day) });
      })
      .catch(() => setReceipt({ state: 'error' }));
  }, []);

  // Today's locked calls (the forward card), under the one call policy:
  // the same population the Today page lists and the record counts.
  const [today, setToday] = useState({ card: [] });
  useEffect(() => {
    fetch(process.env.PUBLIC_URL + '/data/predictions.json')
      .then((r) => { if (!r.ok) throw new Error('bad response'); return r.json(); })
      .then((d) => {
        const all = d.predictions || [];
        const pending = all.filter((p) => p.status === 'pending' && !ledgerNoCall(p));
        const card = pending.filter((p) => isToday(p.date) && stillUpcoming(p.date));
        setToday({ card: card.sort((a, b) => new Date(a.date) - new Date(b.date)) });
      })
      .catch(() => setToday({ card: [] }));
  }, []);

  // The title race (both tours) and the engine guardrails.
  const [odds, setOdds] = useState(null);
  const [health, setHealth] = useState(null);
  useEffect(() => {
    fetch(process.env.PUBLIC_URL + '/data/title_odds.json')
      .then((r) => { if (!r.ok) throw new Error('bad response'); return r.json(); })
      .then((d) => setOdds(d.events || null))
      .catch(() => setOdds(null));
    fetch(process.env.PUBLIC_URL + '/data/guardrails.json')
      .then((r) => { if (!r.ok) throw new Error('bad response'); return r.json(); })
      .then(setHealth)
      .catch(() => setHealth(null));
  }, []);

  const race = useMemo(() => {
    if (!odds) return null;
    const atp = raceFavorite(odds.atp);
    const wta = raceFavorite(odds.wta);
    if (!atp && !wta) return null;
    const entry = odds.atp || odds.wta;
    const max = Math.max(atp?.prob || 0, wta?.prob || 0);
    const moves = ['atp', 'wta']
      .flatMap((t) => {
        const mv = odds[t] ? oddsMovement(odds[t]) : null;
        if (!mv) return [];
        return [
          ...mv.risers.map((m) => ({ ...m, tour: t, mv })),
          ...mv.fallers.map((m) => ({ ...m, tour: t, mv })),
        ];
      })
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
      .slice(0, 3);
    return { atp, wta, entry, max, moves };
  }, [odds]);

  // The next event: the one the title odds describe while they exist,
  // else the next slam on the calendar.
  const nextUp = useMemo(() => {
    const entry = odds?.atp || odds?.wta;
    if (entry?.startsAt) {
      return { name: entry.event, start: new Date(entry.startsAt), status: entry.status };
    }
    const slam = nextSlam();
    return slam ? { name: slam.name, start: slam.start, status: null } : null;
  }, [odds]);

  const view = receipt.state === 'ready' ? receipt.view : null;
  const isYesterday = view && view.day === venueYesterday();
  const events = view ? dayEvents(view.allRows) : [];
  const eventLabel = events.map((e) => e.split(',')[0]).join(' · ');
  const misses = view ? view.n - view.correct : 0;
  const dayNote = !view ? '' : view.n === 1
    ? (view.correct === 1
      ? 'One call, locked before play, and it held.'
      : 'One call, locked before play, and it missed. It stays on the front page. That is the deal.')
    : misses === 0
      ? `Every call held, all ${view.n} locked before play.`
      : view.correct === 0
        ? `No call held. All ${view.n} were locked before play, and all of them stay on the front page. That is the deal.`
        : `${view.correct} hits, ${misses} ${misses === 1 ? 'miss' : 'misses'}, all locked before play. The misses stay on the front page. That is the deal.`;
  const topPass = view?.passes?.[0];
  const daysToFirst = nextUp ? Math.max(0, Math.ceil((nextUp.start.getTime() - Date.now()) / 864e5)) : null;

  return (
    <div className="hb">
      <div className="hb-grid">
        {/* ── The receipt: the last graded day, misses included ─────── */}
        <section className="hb-receipt" aria-label="The last graded day">
          {receipt.state === 'loading' && <div className="hb-skel" aria-hidden="true" />}
          {receipt.state === 'error' && (
            <p className="hb-quiet">The ledger would not load. The full record is on <Link to="/track-record">the Ledger</Link>.</p>
          )}
          {receipt.state === 'empty' && (
            <p className="hb-quiet">No graded day yet. The first receipts land here the moment play does.</p>
          )}
          {view && (
            <>
              <div className="hb-eyebrow">
                {isYesterday ? 'Yesterday, graded' : 'The last graded day'}
                {' · '}{fmtDayLong(view.day)}
                {eventLabel ? ` · ${eventLabel}` : ''}
              </div>
              <div className="hb-dayhead">
                <div className="hb-daybig">
                  {view.correct} of {view.n} <small>calls held</small>
                </div>
                <p className="hb-daynote">{dayNote}</p>
              </div>
              <div className="hb-rows">
                {view.rows.map((r) => (
                  <div className="hb-row" key={r.id}>
                    <span className="hb-face">
                      {playerPhoto(r.tour, r.winnerId) && (
                        <img src={playerPhoto(r.tour, r.winnerId)} alt="" loading="lazy" />
                      )}
                    </span>
                    <div className="hb-row-main">
                      <div className="hb-who">
                        {lastName(r.winnerName)} <span>def.</span> {lastName(r.loserName)}
                      </div>
                      <div className="hb-sc">
                        {r.score} · {String(r.tour).toUpperCase()} · {String(r.surface).toUpperCase()}
                      </div>
                    </div>
                    <div className="hb-mdl">
                      <div className="hb-mp">{lastName(r.pickName)} {Math.round(r.pickProb * 100)}%</div>
                      <div className="hb-ml">The call</div>
                    </div>
                    <div className={`hb-stamp${r.correct ? '' : ' miss'}`}>{r.correct ? 'Called it' : 'Missed'}</div>
                  </div>
                ))}
              </div>
              {view.overflow > 0 && (
                <p className="hb-dayfoot">
                  Plus {view.overflow} more graded {view.overflow === 1 ? 'call' : 'calls'} that day.
                </p>
              )}
              <p className="hb-dayfoot">
                {view.passes.length > 0 && topPass && (
                  <>
                    The model also <strong>passed on {view.passes.length} {view.passes.length === 1 ? 'match' : 'matches'}</strong> that
                    day: the strongest lean was {lastName(topPass.pickName)} at {Math.round(topPass.pickProb * 100)}%, under the
                    call bar. Passes are graded in the ledger too.{' '}
                  </>
                )}
                Running record after {fmtDayLong(view.day, { month: 'short', day: 'numeric' })}:{' '}
                <strong>{receipt.running.correct.toLocaleString()} of {receipt.running.n.toLocaleString()} ({receipt.running.acc}%)</strong>.{' '}
                <Link className="hb-daylink" to={`/track-record/day/${view.day}`}>The full day →</Link>
              </p>
            </>
          )}
        </section>

        {/* ── The side column: today or next up, the race, the movers ── */}
        <div className="hb-side">
          {today.card.length > 0 ? (
            <section className="hb-block" aria-label="Today's calls">
              <h3>Today · {today.card.length} {today.card.length === 1 ? 'call' : 'calls'} locked</h3>
              {today.card.slice(0, 5).map((p) => (
                <div className="hb-call" key={p.id}>
                  <span className="hb-call-name">{lastName(p.favName)} {Math.round(p.favProb * 100)}%</span>
                  <span className="hb-call-vs">vs {lastName(p.favName === p.name1 ? p.name2 : p.name1)}</span>
                </div>
              ))}
              <p className="hb-snote">
                Locked before play and graded tonight. <Link to="/today">All of today&apos;s calls →</Link>
              </p>
            </section>
          ) : nextUp && (
            <section className="hb-block" aria-label="Next event">
              <h3>Next up</h3>
              <div className="hb-nextname">{nextUp.name}</div>
              <div className="hb-days">
                {daysToFirst} <small>{daysToFirst === 1 ? 'day' : 'days'} to first ball</small>
              </div>
              <p className="hb-snote">
                First ball {fmtDayLong(nextUp.start.toISOString().slice(0, 10), { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                {SLAM_CITIES[nextUp.name] ? `, ${SLAM_CITIES[nextUp.name]}` : ''}.
                {nextUp.status === 'projection'
                  ? ' Qualifying and the draw land the week before, and the calls start with them.'
                  : ' The calls start with the draw.'}
              </p>
            </section>
          )}

          {race && (
            <section className="hb-block" aria-label="The title race">
              <h3>The race · Simulated title odds</h3>
              {[['atp', race.atp], ['wta', race.wta]].filter(([, f]) => f).map(([tour, f]) => (
                <div className="hb-racebar" key={tour}>
                  <div className="hb-rb-top">
                    <span className="hb-rb-n">{lastName(f.name)} <span>{tour.toUpperCase()} favorite</span></span>
                    <span className="hb-rb-v">{pct1(f.prob)}</span>
                  </div>
                  <div className="hb-track"><div className="hb-fill" style={{ width: `${Math.round((f.prob / race.max) * 100)}%` }} /></div>
                </div>
              ))}
              <p className="hb-snote">
                {race.entry.status === 'projection'
                  ? `Projection from the ${fmtSnapshot(race.entry.updatedAt)} snapshot. The field is not final, and the page says so until the draw is set.`
                  : `Simulated on the set draw, from the ${fmtSnapshot(race.entry.updatedAt)} snapshot.`}
                {' '}<Link to="/title-odds">The full race →</Link>
              </p>
            </section>
          )}

          {race && race.moves.length > 0 && (
            <section className="hb-block" aria-label="Title odds movers">
              <h3>Moved this week · Title odds</h3>
              {race.moves.map((m) => (
                <div className="hb-mover" key={`${m.tour}-${m.name}`}>
                  <span className="hb-mn">{lastName(m.name)} <span className="hb-mtour">{m.tour.toUpperCase()}</span></span>
                  <span className={`hb-mv ${m.delta > 0 ? 'up' : 'dn'}`}>
                    {Math.round(m.from * 100)}% → {Math.round(m.to * 100)}%
                  </span>
                </div>
              ))}
              <p className="hb-snote">
                Movement between the {fmtSnapshot(race.moves[0].mv.fromDate)} and {fmtSnapshot(race.moves[0].mv.toDate)} snapshots,
                shown only where the printed number actually moved.
              </p>
            </section>
          )}
        </div>
      </div>

      {/* ── One call to action, per the mockup's second screen ─────── */}
      <Link className="hb-cta" to="/h2h">
        <span>
          <span className="hb-cta-title">Run any matchup · H2H Studio</span>
          <span className="hb-cta-sub">The tools live one screen down: the simulator, your bracket, every player file.</span>
        </span>
        <span className="hb-cta-arr" aria-hidden="true">→</span>
      </Link>

      {/* ── The tools ──────────────────────────────────────────────── */}
      <section className="hb-tools" aria-label="Tools and pages">
        {[
          ['H2H Studio', 'Run any matchup, on any surface.', '/h2h'],
          ['The Ledger', 'Every call, graded. No deletions.', '/track-record'],
          ['Title Odds', 'The race, snapshot by snapshot.', '/title-odds'],
          ['The Draw', 'The bracket, simulated to the title.', '/draw'],
          ['Dream Brackets', 'Fantasy draws from any era of the game.', '/dream-brackets'],
          ['Bracket Challenge', 'Your slam bracket against the model.', '/challenge'],
          ['The Form Chart', 'Elo form, and who is actually moving.', '/form'],
          ['The Model Card', 'The engines, their health, the bake-off.', '/model'],
        ].map(([title, sub, to]) => (
          <Link className="hb-tool" to={to} key={to}>
            <span className="hb-tool-title">{title}</span>
            <span className="hb-tool-sub">{sub}</span>
          </Link>
        ))}
      </section>

      {/* ── Engine health: the guardrails, in one line each ────────── */}
      {health && Array.isArray(health.cells) && health.cells.length > 0 && (
        <section className="hb-health" aria-label="Engine health">
          <div className="hb-health-head">
            <h3>Engine health · Guardrails</h3>
            <Link to="/model">The model card →</Link>
          </div>
          <div className="hb-cells">
            {health.cells.map((c) => (
              <span className={`hb-cell ${c.status}`} key={`${c.tour}-${c.surface}`}>
                {c.label} · {c.status === 'insufficient' ? 'warming up' : c.status}
                {c.recentAcc != null && c.status !== 'insufficient' ? ` · ${c.recentAcc}% recent` : ''}
              </span>
            ))}
          </div>
          <p className="hb-snote">
            {health.alerts?.length
              ? `${health.alerts.length} open ${health.alerts.length === 1 ? 'alert' : 'alerts'}: a cell running cold gets flagged in public, not quietly retuned.`
              : 'No open alerts. A cell that runs cold gets flagged here, in public, not quietly retuned.'}
          </p>
        </section>
      )}
    </div>
  );
}
