# Christmas Card Addresses

A shared Christmas card address book for two people, as a static site on GitHub Pages.

- **Envelope list** with search, filters, tags and sorting by name or place
- **Yearly checklist**: tap *Sent* and *Got theirs* on each address; the header tracks the season's progress, and past seasons stay viewable
- **Needs a check** flags for addresses to confirm, plus an archive for people you stop sending to
- **Address history**: changing an address keeps the old one
- **Mailing labels** as a PDF (Avery 5160 / 8160, 30 per sheet, can start part-way into a used sheet) and a sheet of return-address labels
- **Spreadsheet (CSV)** download and import, for card sites like Minted or Shutterfly
- **Backup and restore** of everything, including card history
- **Photo scanning** (optional): pick photos of envelopes or cards and Claude reads the addresses, then you approve each one. Needs your own Claude API key.
- Changes show up live for both people, and the list keeps working offline.

## Privacy: what is and isn't in this repo

This repo is public and holds **code only**. The addresses live in a Firestore database in your own Firebase project. Only the Google accounts you list in its security rules can read or change them; everyone else who opens the page sees a sign-in card and nothing more.

- `config.js` holds the Firebase web settings. These are **not secrets**: every Firebase web app ships them in its page. The rules decide access.
- Never commit address data. `.gitignore` already blocks backup files, CSVs and PDFs.
- Signing out clears the addresses cached on that device.
- A Claude API key, if you add one, is saved only in that browser.

## Setup (about 10 minutes, once)

1. **Create a Firebase project.** At [console.firebase.google.com](https://console.firebase.google.com), choose *Create a project* (any name, such as `christmas-cards`). Google Analytics isn't needed. The free Spark plan is plenty.
2. **Add a web app.** On the project page, click the web icon (`</>`), give it a nickname and register it. Copy the `firebaseConfig` object it shows into `config.js`, replacing `null`, and commit that change.
3. **Turn on Google sign-in.** Go to *Build -> Authentication -> Get started -> Sign-in method -> Google*, enable it and save. Then open *Settings -> Authorized domains* and add `rmcodesstuff.github.io`.
4. **Create the database.** Go to *Build -> Firestore Database -> Create database*, pick a US location and start in **production mode**. On the *Rules* tab, paste the contents of `firestore.rules`, replace the two example emails with your real Google addresses (lowercase), and click *Publish*. You only need to change the emails in the console, not in this repo.
5. **Turn on GitHub Pages.** In this repo, go to *Settings -> Pages -> Build and deployment -> Source* and choose **GitHub Actions**. Every push to `main` deploys the site to `https://rmcodesstuff.github.io/Christmas-Card-Addresses/`.
6. **Load your addresses.** Open the site, sign in, tap **Restore from a backup file** and pick your backup `.json` file. The restore only adds addresses that aren't already on the list, so running it twice is harmless.

To add a person later, add their email to the rules in the Firebase console and publish.

## Using it

- **On a phone:** in Safari, tap Share -> *Add to Home Screen*; on Android Chrome, use the menu -> *Install app*.
- **Photo scanning:** go to *More -> Settings*, paste a Claude API key (from [console.anthropic.com](https://console.anthropic.com)), then *+ Add -> Scan envelopes or cards*. The photos go straight from your browser to Claude, and you approve each address before it's saved. The model is set in `config.js`.
- **Backups:** *More -> Download a backup* saves everything to a `.json` file. Keep it somewhere private, not in this repo.

## Files

| File | What it is |
| --- | --- |
| `index.html` | Page layout and styles |
| `app.js` | The app: sign-in, live list, editing, labels, import/export, scanning |
| `config.js` | Firebase web settings and the Claude model for scanning |
| `firestore.rules` | Security rules template (paste into the Firebase console) |
| `manifest.webmanifest`, `icons/` | Home-screen install |
| `.github/workflows/pages.yml` | Deploys to GitHub Pages on every push to `main` |

There's no build step and no server; the Firebase and PDF libraries load from their CDNs.
