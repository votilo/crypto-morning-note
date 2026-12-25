# Crypto morning note

A live one-page morning note on BTC and ETH, laid out the way an OTC sales desk briefs institutional clients:

- Spot, 24h change and range (OKX)
- Key levels: yesterday, 7-day and 30-day highs and lows from UTC daily candles
- Perpetual funding on OKX and Deribit, annualized, with each perp's premium to index
- Quarterly futures basis, annualized, set against the Fed funds range
- Contracts expiring in the next 24 hours, with open interest
- The week's US macro events in Hong Kong time
- A desk-view summary written from the numbers, and a **Copy for Telegram** button for a plain-text version

Everything is read in the browser from the public OKX and Deribit market APIs (no keys) and refreshes every 60 seconds. If a venue can't be reached its sections say so; if none can, the page falls back to `snapshot.json`, a saved read from 25 Dec 2026, and labels it.

The macro calendar and Fed funds range live at the top of `note.js` and need a manual update as events pass.

Indicative levels for discussion only. Not investment advice.

Files: `index.html` (layout), `note.js` (data, maths, markup), `snapshot.json` (fallback data), `test.js` (run `node test.js`).
