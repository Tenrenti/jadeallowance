# My Wallet — Jade's Expenses

An installable phone app (PWA) for Jade Valerie's daily allowance and expenses.

- **Page** → hosted here on GitHub Pages
- **Data** → still in the Google Sheet, through the Apps Script `/exec` link (`API_URL` in `index.html`)

## Install on a phone
- **Android (Chrome):** open the site → tap **Install** on the card (or menu ⋮ → *Install app*)
- **iPhone (Safari):** open the site → **Share** ⬆︎ → **Add to Home Screen**

## Files
| File | What it does |
|---|---|
| `index.html` | The app |
| `manifest.webmanifest` | App name, colours, icons (makes it installable) |
| `sw.js` | Lets the app open without signal |
| `pdf-lib.min.js` | PDF maker used by the **BILLING** button (pdf-lib 1.17.1, MIT licence) |
| `logo-pagibig.png`, `logo-landbank.png` | Agency logos shown in the transaction list (from the Agency Logos folder) |
| `icon-*.png`, `apple-touch-icon.png`, `favicon.png` | App icons |

## After editing `index.html`
Change `mywallet-v1` in `sw.js` to `mywallet-v2` (and so on) so installed phones pick up the update.

## Monthly billing (BILLING button)
Pick a month and tap **Share**: the phone builds the PDF itself (summary, breakdown by purpose,
inflow by source, every transaction oldest first) and opens the share sheet — AirDrop, Messages,
Mail, Save to Files. Nothing is emailed by Google, so no Apps Script change is needed.
(The old `Billing.gs` file and the `sendMonthlyBilling` line in Code.gs are no longer used.)

## Icons in the transaction list
- **Pag-IBIG logo**: any entry with pag-ibig / pagibig / pag ibig / PAG-IBIG / HDMF in its name.
- **Land Bank logo**: Pension Account entries (also on the Income picker).
- **Custom icon**: when logging a custom expense, the small box left of the name takes one
  character or one emoji. It is saved in the sheet in front of the name, e.g. `🍔 Lunch`
  (a letter is saved circled, e.g. `Ⓙ Jollibee`, so it isn't mistaken for a word).

## Delete passcode: auto-confirm
Swipe left on a row, then type the passcode. The first successful delete on a phone teaches it the
code (only a SHA-256 fingerprint is kept on that phone). After that, the row deletes as soon as the
right code is typed, like a Windows PIN. If the code is changed in Code.gs, the phone forgets the old
one after one refused try; the next manual delete teaches it the new one.
