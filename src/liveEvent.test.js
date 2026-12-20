// The money cards are retired, and this file is their retirement pin.
//
// This file used to pin two things about the share kit's money cards: that
// edge-live-plan chose its event by ownership of the most recent settled
// day rather than by row count, and that the day-money card named its own
// basis (priced calls, stake included, net headline). Both cards were
// retired in Dec 2026 with the rest of the money collateral (the $10 test,
// day money, week money, the live plan, the parlay card, week best, and
// the settled weekly plan), per the collateral strategy: the kit states
// the record, never what a stake on it paid. The pins below replace the
// old ones so the generators cannot quietly come back.
//
// The plan settlement library itself (data-pipeline/lib/planSettle.js) is
// NOT retired: the digest builder still loads it. Only the share kit's
// money card generators were removed.
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

const src = fs.readFileSync(
  path.join(__dirname, '..', 'data-pipeline', 'buildShareAssets.js'),
  'utf8'
);

describe('the share kit carries no money collateral', () => {
  it('has none of the retired money card generators', () => {
    for (const name of [
      'parlayCard', 'dayMoneyCard', 'weekMoneyCard', 'weekBestCard',
      'livePlanCard', 'dollarTestCard', 'stakeRun',
    ]) {
      expect(src).not.toMatch(new RegExp(`function ${name}\\b`));
    }
  });

  it('emits none of the retired money card files', () => {
    for (const file of [
      'parlay.png', 'day-money.png', 'week-money.png', 'week-best.png',
      'weekly-plan.png', 'edge-dollar.png', 'edge-live-plan.png',
    ]) {
      expect(src).not.toContain(file);
    }
  });

  it('no longer loads the plan settlement library', () => {
    expect(src).not.toContain('planSettle');
  });
});
