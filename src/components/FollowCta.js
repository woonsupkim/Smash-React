// src/components/FollowCta.js
//
// The social follow, in one place.
//
// The handles live here and nowhere else - they appear in the site footer, on
// Today's Calls and beside the digest signup, and a handle copy-pasted into
// three files is three things to miss when it changes. It changed in Dec 2026:
// the account was renamed to @smashcalls, and this file was the only place in
// src still carrying the retired handle.
//
// Two networks, one component: Instagram is the visual home and Threads the
// text home, and the pair render together everywhere this renders, so no
// surface can offer one and forget the other.
//
// Deliberately NOT on every page as a banner. The footer carries it site-wide
// for anyone who goes looking; the other two placements are the moments where
// someone has just been given something worth coming back for. An app that
// asks for a follow between a reader and the thing they came to read is an app
// people stop reading.
import React from 'react';
import './FollowCta.css';

export const INSTAGRAM_HANDLE = 'smashcalls';
export const INSTAGRAM_URL = 'https://www.instagram.com/smashcalls';
export const THREADS_HANDLE = 'smashcalls';
export const THREADS_URL = 'https://www.threads.com/@smashcalls';

// The glyphs, drawn rather than fetched: an <img> would be one more request
// and one more thing to 404, and a font icon would drag in a whole icon set
// for two marks.
export function InstagramGlyph({ size = 16 }) {
  return (
    <svg className="follow-glyph" width={size} height={size} viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="1.9"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="2.5" y="2.5" width="19" height="19" rx="5.5" />
      <circle cx="12" cy="12" r="4.2" />
      <circle cx="17.6" cy="6.4" r="1.15" fill="currentColor" stroke="none" />
    </svg>
  );
}

// Threads' mark is a stylised @: the outer ring, the inner ring, and the
// stem that drops out of the inner ring and hooks under it.
export function ThreadsGlyph({ size = 16 }) {
  return (
    <svg className="follow-glyph" width={size} height={size} viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="1.9"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="8.7" />
      <circle cx="11" cy="12" r="3.5" />
      <path d="M14.5 8.8v6.3a2.4 2.4 0 1 0 2.4 2.4" />
    </svg>
  );
}

/**
 * variant:
 *   'inline' - quiet text links, for footers and link rows
 *   'band'   - a real call to action, for the places that have just delivered
 *              something (the digest band, the end of today's card)
 *
 * Both networks render in both variants, Instagram first: it is the account
 * the cards are made for, and Threads is the same calls in text beside it.
 */
export default function FollowCta({ variant = 'inline', label = null, sub = null }) {
  const band = variant === 'band';
  return (
    <span className={`follow-cta-group${band ? ' band' : ''}`}>
      <a
        className={`follow-cta ig${band ? ' band' : ''}`}
        href={INSTAGRAM_URL}
        target="_blank"
        // noopener is the security half (the opened tab cannot touch
        // window.opener); noreferrer stops the referrer header going out.
        rel="noopener noreferrer"
      >
        <InstagramGlyph size={band ? 20 : 15} />
        <span className="follow-cta-text">
          <span className="follow-cta-main">{label || (band ? 'Follow the calls on Instagram' : 'Instagram')}</span>
          {band && (
            <span className="follow-cta-sub">
              {sub || `Every day's card and how it landed, @${INSTAGRAM_HANDLE}`}
            </span>
          )}
        </span>
        {band && <span className="follow-cta-go" aria-hidden="true">&rarr;</span>}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
      <a
        className={`follow-cta th${band ? ' band' : ''}`}
        href={THREADS_URL}
        target="_blank"
        rel="noopener noreferrer"
      >
        <ThreadsGlyph size={band ? 20 : 15} />
        <span className="follow-cta-text">
          <span className="follow-cta-main">{band ? 'Follow the calls on Threads' : 'Threads'}</span>
          {band && (
            <span className="follow-cta-sub">
              {`The same calls in text, @${THREADS_HANDLE}`}
            </span>
          )}
        </span>
        {band && <span className="follow-cta-go" aria-hidden="true">&rarr;</span>}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    </span>
  );
}
