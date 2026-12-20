// src/components/RecordStrip.js
//
// THE RECORD strip: the permanent proof line at the top of every main
// page (Concept B, Dec 2026). Running record, the market scoreboard line,
// and the freshness stamp, in the Broadcast identity (volt on dark).
//
// Every number is read from the pipeline's own published artifacts - the
// daily scorecard's season line (public/data/daily_scorecard.json, built
// by buildDailyScorecard from the graded ledger with the canonical
// no-call rule), the market scoreboard (buildMarketScoreboard), and the
// refresh stamp (refresh-meta.json). Nothing is typed in here: when the
// data moves, the strip moves. If any artifact fails to load the strip
// renders nothing rather than print a number it cannot stand behind.
import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import './RecordStrip.css';

const fmtDay = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).toUpperCase();
};

export default function RecordStrip() {
  const { pathname } = useLocation();
  const [data, setData] = useState(null);

  useEffect(() => {
    let live = true;
    Promise.all([
      fetch(process.env.PUBLIC_URL + '/data/daily_scorecard.json').then((r) => { if (!r.ok) throw new Error(); return r.json(); }),
      fetch(process.env.PUBLIC_URL + '/data/market_scoreboard.json').then((r) => { if (!r.ok) throw new Error(); return r.json(); }),
      fetch(process.env.PUBLIC_URL + '/data/refresh-meta.json').then((r) => { if (!r.ok) throw new Error(); return r.json(); }),
    ])
      .then(([scorecard, scoreboard, meta]) => {
        if (!live) return;
        if (!scorecard?.season?.n || !scoreboard?.overall) { setData(null); return; }
        setData({ season: scorecard.season, overall: scoreboard.overall, refreshedAt: meta?.refreshedAt });
      })
      .catch(() => { if (live) setData(null); });
    return () => { live = false; };
  }, []);

  // The operations console is not a reader surface; the strip stays off it.
  if (pathname.startsWith('/admin')) return null;
  if (!data) return null;

  const { season, overall, refreshedAt } = data;
  const record = `${season.correct.toLocaleString()} of ${season.n.toLocaleString()} calls`;
  const recordShort = `${season.correct.toLocaleString()} of ${season.n.toLocaleString()}`;
  const board = `SMASH ${overall.smashLogLoss.toFixed(3)} vs market ${overall.marketLogLoss.toFixed(3)} on log loss`;

  return (
    <section className="record-strip" aria-label="The record: every call graded in public">
      <div className="record-strip-inner">
        <span className="rs-label">The record</span>
        <span className="rs-item rs-record"><span className="rs-full">{record}</span><span className="rs-short">{recordShort}</span></span>
        <span className="rs-item rs-acc">{season.acc}%</span>
        <span className="rs-item rs-board">{board}</span>
        <span className="rs-item rs-note">Every call graded in public</span>
        {refreshedAt && <span className="rs-item rs-updated">Updated {fmtDay(refreshedAt)}</span>}
        <Link className="rs-go" to="/track-record">Full ledger <span aria-hidden="true">→</span></Link>
      </div>
    </section>
  );
}
