/**
 * Fetches birthday (-> age) for each roster player, for the H2H hero
 * ("World No. X, Age Y, ITA"). Country is already cached in match records
 * (countryAcr) so it doesn't need its own fetch - this is just the one
 * field (age) that genuinely needs a fresh API call.
 *
 * Weekly gate: birthdays never change and ages move once a year, so a
 * full pass is worth doing at most once a week per tour. The last
 * completed run's timestamp lives in the raw cache (profiles-last-run.json,
 * one file per tour because RAW_DIR is per tour); a run that finds its
 * tour's stamp under 7 days old logs the skip and exits 0 without any API
 * calls, leaving player-profiles.json exactly as it was for the compute
 * steps. The stamp is written only when a run walks the whole missing
 * list without the spend guard or the failure abort cutting it short, so
 * a throttled run retries on the next refresh instead of locking itself
 * out for a week. FORCE_PROFILES=1 or a --force argument bypasses the
 * gate (a forced run still stamps on success). One accepted cost: the
 * zero-cost age recompute at the bottom also waits for the next real run,
 * so a stored age can sit one birthday stale for a few days.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');

const TOUR = process.argv[2] || 'atp';
const RAW_DIR = path.join(__dirname, 'raw', TOUR === 'wta' ? 'women' : '');
const ID_MAP_PATH = path.join(RAW_DIR, 'player-id-map.json');
const OUT_PATH = path.join(RAW_DIR, 'player-profiles.json');
const HOST = 'tennis-api-atp-wta-itf.p.rapidapi.com';
const API_KEY = process.env.RAPIDAPI_KEY;

if (!API_KEY) {
  console.error('Missing RAPIDAPI_KEY - set it in .env (see .env.example).');
  process.exit(1);
}

const budget = require('./lib/apiBudget');

const GATE_PATH = path.join(RAW_DIR, 'profiles-last-run.json');
const GATE_MS = 7 * 24 * 60 * 60 * 1000;
const FORCE = process.env.FORCE_PROFILES === '1' || process.argv.includes('--force');

function lastRunAt() {
  try {
    const t = Date.parse(JSON.parse(fs.readFileSync(GATE_PATH, 'utf8')).lastRunAt);
    return Number.isFinite(t) ? t : null;
  } catch { return null; } // no stamp yet, or an unreadable one: run for real
}

// Retries transient statuses (rate limit, 5xx) with a growing pause before
// giving up - keep in step with the same helper in fetch.js. Every attempt
// passes the spend guardrail (lib/apiBudget) and reports back to it.
async function apiGet(urlPath, tries = 3) {
  for (let attempt = 1; ; attempt++) {
    budget.guard();
    const res = await fetch(`https://${HOST}${urlPath}`, {
      headers: { 'x-rapidapi-host': HOST, 'x-rapidapi-key': API_KEY },
    });
    budget.note(res);
    if (res.ok) return res.json();
    const transient = [429, 500, 502, 503].includes(res.status);
    if (!transient || attempt >= tries) throw new Error(`HTTP ${res.status}`);
    await new Promise((r) => setTimeout(r, 4000 * attempt));
  }
}

function ageFromBirthday(birthday) {
  if (!birthday) return null;
  const dob = new Date(birthday);
  const now = new Date();
  let age = now.getFullYear() - dob.getFullYear();
  const hasNotHadBirthdayYet = now.getMonth() < dob.getMonth() ||
    (now.getMonth() === dob.getMonth() && now.getDate() < dob.getDate());
  if (hasNotHadBirthdayYet) age--;
  return age;
}

async function main() {
  const last = lastRunAt();
  if (!FORCE && last != null && Date.now() - last < GATE_MS) {
    console.log(`Profiles for ${TOUR.toUpperCase()} last completed ${new Date(last).toISOString()} (under 7 days ago) - skipping, cached profiles stand. Set FORCE_PROFILES=1 or pass --force to run anyway.`);
    return;
  }
  if (!fs.existsSync(ID_MAP_PATH)) {
    console.error('Missing data-pipeline/raw/player-id-map.json - run fetch.js first.');
    process.exit(1);
  }
  const idMap = JSON.parse(fs.readFileSync(ID_MAP_PATH, 'utf8')); // ourId -> apiId
  const cache = fs.existsSync(OUT_PATH) ? JSON.parse(fs.readFileSync(OUT_PATH, 'utf8')) : {};

  const ids = Object.keys(idMap);
  const missing = ids.filter((id) => !cache[id]);
  console.log(`${ids.length} roster players, ${missing.length} need a profile lookup.`);

  let consecFails = 0;
  let aborted = false;
  for (const ourId of missing) {
    if (budget.stopped()) {
      console.warn('Aborting profile lookups: API spend guardrail tripped. Resuming next run.');
      aborted = true;
      break;
    }
    if (consecFails >= 8) {
      console.warn('Aborting profile lookups: 8 consecutive failures (API down or quota-blocked). Resuming next run.');
      aborted = true;
      break;
    }
    const apiId = idMap[ourId];
    try {
      const { data } = await apiGet(`/tennis/v2/${TOUR}/player/profile/${apiId}`);
      const age = ageFromBirthday(data?.birthday);
      cache[ourId] = { age, birthday: data?.birthday || null };
      consecFails = 0;
      console.log(`  ${ourId}: age ${age}`);
    } catch (err) {
      consecFails++;
      console.warn(`  ${ourId}: failed (${err.message})`);
    }
    await new Promise((r) => setTimeout(r, 300)); // be polite to the API
  }

  // Ages drift: a cached age computed at fetch time never has a birthday
  // again. Recompute every stored age from the (immutable) birthday on
  // every run - zero API cost, always current.
  for (const entry of Object.values(cache)) {
    if (entry?.birthday) entry.age = ageFromBirthday(entry.birthday);
  }

  fs.writeFileSync(OUT_PATH, JSON.stringify(cache, null, 2));
  console.log(`Saved profiles for ${Object.keys(cache).length} players to ${OUT_PATH}`);

  // Stamp the weekly gate only on a run that finished the whole missing
  // list; an aborted run leaves the old stamp (or none) so the next
  // refresh picks up where this one stopped.
  if (!aborted) {
    fs.writeFileSync(GATE_PATH, JSON.stringify({ tour: TOUR, lastRunAt: new Date().toISOString() }, null, 2));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
