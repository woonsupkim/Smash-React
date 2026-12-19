// data-pipeline/lib/igGuardrails.js
//
// The Instagram guardrails from the upgrade plan (section 3), enforced as
// code rather than as intentions. The account is a public model, not a
// tipster: no betting slips, no stake language, no "locks" language, no
// odds-promotion language, no money amounts. Every caption and every line
// of card copy the package generator emits passes through here, and a
// violation fails the build instead of reaching a post.
//
// One deliberate carve-out: "locked before play" is the brand's timestamp
// claim (the call was published before the match and cannot be edited),
// not a certainty claim. It is allowed. "Lock of the day" and "a lock"
// are certainty claims and are banned.
//
// Hashtag discipline lives here too: event and player names go in the
// caption text where Instagram search reads them; hashtag walls are
// banned (MAX_HASHTAGS, and the generator uses zero).

const BANNED = [
  { re: /lock of the day/i, label: 'locks language ("lock of the day")' },
  { re: /\ba lock\b/i, label: 'locks language ("a lock")' },
  { re: /🔒/, label: 'lock emoji' },
  { re: /\bguaranteed\b/i, label: 'guarantee language' },
  { re: /free money/i, label: 'free-money language' },
  { re: /sure thing/i, label: 'certainty language ("sure thing")' },
  { re: /can'?t lose/i, label: 'certainty language ("can\'t lose")' },
  { re: /betting slip/i, label: 'betting slip' },
  { re: /\bstak(e|es|ed|ing)\b/i, label: 'stake language' },
  { re: /\bparlay/i, label: 'parlay language' },
  { re: /\bwager/i, label: 'wager language' },
  { re: /betting advice/i, label: 'betting-advice framing' },
  { re: /\bbookmaker/i, label: 'bookmaker language' },
  { re: /\bbookies\b/i, label: 'bookmaker language' },
  { re: /(sign[- ]up|deposit|welcome) bonus/i, label: 'bonus promotion' },
  { re: /odds (boost|offer|promotion)/i, label: 'odds promotion' },
  { re: /\$\s?\d/, label: 'money amount' },
];

const MAX_HASHTAGS = 2;

/** Every guardrail violation in `text`, as human-readable labels. */
function findViolations(text) {
  const s = String(text ?? '');
  const out = [];
  for (const b of BANNED) if (b.re.test(s)) out.push(b.label);
  const tags = (s.match(/#/g) || []).length;
  if (tags > MAX_HASHTAGS) out.push(`hashtag wall (${tags} hashtags, max ${MAX_HASHTAGS})`);
  return out;
}

/** Throw if `text` breaks a guardrail. `where` names the artifact in the error. */
function assertClean(text, where = 'text') {
  const v = findViolations(text);
  if (v.length) throw new Error(`IG guardrail violation in ${where}: ${v.join('; ')}`);
  return text;
}

/**
 * Caption-level validation: guardrails plus the caption discipline from
 * the plan - the required strings (event names, the closer action line)
 * must be present. Returns a list of problems; empty means clean.
 */
function validateCaption(text, { mustInclude = [] } = {}) {
  const problems = findViolations(text);
  for (const s of mustInclude) {
    if (!String(text).includes(s)) problems.push(`caption is missing required text: "${s}"`);
  }
  return problems;
}

module.exports = { BANNED, MAX_HASHTAGS, findViolations, assertClean, validateCaption };
