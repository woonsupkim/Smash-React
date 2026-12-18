import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import './MarketScoreboard.css';

// SMASH vs the market, from /data/market_scoreboard.json
// (data-pipeline/buildMarketScoreboard.js). One data file feeds this
// strip, the Track Record panel, and the Share Kit scoreboard card, so
// the three surfaces can never quote different numbers.
//
// Verdicts carry a ±0.002 dead-even band: a smaller gap on ~1,200
// matches is inside the noise, in either direction.
export function verdictOf(row) {
  if (!row) return null;
  const d = row.marketLogLoss - row.smashLogLoss;
  if (d > 0.002) return { text: 'SMASH AHEAD', cls: 'msb-ahead' };
  if (d < -0.002) return { text: 'MARKET AHEAD', cls: 'msb-behind' };
  return { text: 'DEAD EVEN', cls: 'msb-even' };
}

const fmt = (x) => (x == null ? '' : x.toFixed(4));

export default function MarketScoreboard({ variant = 'panel' }) {
  const [sb, setSb] = useState(null);
  useEffect(() => {
    let live = true;
    fetch(process.env.PUBLIC_URL + '/data/market_scoreboard.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (live) setSb(j); })
      .catch(() => {});
    return () => { live = false; };
  }, []);
  if (!sb || !sb.overall) return null;

  if (variant === 'strip') {
    return (
      <Link to="/track-record" className="msb-strip">
        <span className="msb-strip-title">SMASH <span className="msb-vs">vs</span> MARKET</span>
        <span className="msb-strip-sub">Log loss · {sb.season} · {sb.overall.n.toLocaleString()} priced matches</span>
        <span className="msb-strip-cells">
          <span>ATP <b>{fmt(sb.atp?.smashLogLoss)}</b> / {fmt(sb.atp?.marketLogLoss)}</span>
          <span>WTA <b>{fmt(sb.wta?.smashLogLoss)}</b> / {fmt(sb.wta?.marketLogLoss)}</span>
        </span>
      </Link>
    );
  }

  const Row = ({ label, row }) => {
    const v = verdictOf(row);
    return (
      <div className="msb-row">
        <span className="msb-row-label">{label}</span>
        <span className="msb-row-smash">{fmt(row?.smashLogLoss)}</span>
        <span className="msb-row-vs">vs</span>
        <span className="msb-row-market">{fmt(row?.marketLogLoss)}</span>
        {v && <span className={`msb-chip ${v.cls}`}>{v.text}</span>}
      </div>
    );
  };

  return (
    <section className="msb-panel">
      <div className="msb-panel-head">
        <h2 className="msb-panel-title">Model vs Market</h2>
        <span className="msb-panel-sub">Locked pre-match probabilities · de-vigged market · lower is better</span>
      </div>
      <Row label="Overall" row={sb.overall} />
      <Row label="ATP" row={sb.atp} />
      <Row label="WTA" row={sb.wta} />
      {sb.disagreement15 && (
        <p className="msb-dis">
          When SMASH disagrees with the market by 15+ points, the gap widens:{' '}
          <b>{sb.disagreement15.smashLogLoss.toFixed(3)} vs {sb.disagreement15.marketLogLoss.toFixed(3)}</b>
          {' '}({sb.disagreement15.n} matches)
        </p>
      )}
      <p className="msb-method">{sb.method}</p>
    </section>
  );
}
