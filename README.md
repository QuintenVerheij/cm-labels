# cm-labels

Browser extension that turns Cardmarket sales into shipping labels and a PostNL cart: stamp codes, tracked labels and address labels. It never pays.

Works in Chromium browsers (Chrome, Brave, Edge; Chrome 121 or later) and Firefox 140 or later on the desktop. Firefox for Android is not supported.

The button appears on any Orders page of Cardmarket. On other pages the panel shows a message that it works only on the English Magic pages (`https://www.cardmarket.com/en/Magic/...`). Other languages and other games are not read.

May at some point support other postal services.

## Install

Load `extension/` unpacked (Chromium: `chrome://extensions`, Developer mode; Firefox: `about:debugging`, Load Temporary Add-on), or install a packed build from `dist/` (see Build).

Firefox lets the user switch off the host permissions for Cardmarket and PostNL. When Cardmarket's is missing, the extension page shows a banner with a button that asks for it again, together with the shop of the seller's own carrier. The Deutsche Post shop is an optional permission in both browsers. A carrier's shop is asked for when you click the cart button, and only the shops of the carriers in that cart are asked for. The panel in the Cardmarket page cannot ask for a permission: when a shop is missing there, add to the cart once from the full page.

## Layout

- `extension/` - the extension itself.
- `tools/` - build and test scripts: `build-data.mjs`, `icons.mjs`, `pack.mjs`, `sign.mjs`, `ext-test.mjs`, `pnl-live.mjs`.
- `methods.psd1`, `countries.psd1`, `shipping-costs.csv` - data sources for `extension/data/*.json`.
- `shipping-costs/` - one text file per country with Cardmarket's shipping table. Reference copies only: no tool reads them. `shipping-costs.csv` is the only rate input of the data build; edit it directly.
- `cdp/config.mjs` - loads the two `.psd1` files for `build-data.mjs`.
- `test/` - the unit tests.
- `extension/vendor/bwip-js/` - vendored barcode library; `SOURCE.txt` records its version and checksums.

## Scripts

Node 22 or later.

```
npm test        # run the unit tests (node --test test/**/*.test.mjs)
npm run build   # node tools/build-data.mjs: regenerate extension/data/*.json
npm run pack    # node tools/pack.mjs: write dist/cm-labels-<version>.zip and .xpi
```

`node tools/build-data.mjs --check` writes nothing and exits 1 when `extension/data` differs from the sources or the CSV has a duplicated rate row.

### What each tool needs

The tools run on Windows and macOS.

- `build-data.mjs` needs PowerShell: `cdp/config.mjs` runs `powershell.exe` on Windows and `pwsh` elsewhere to read the `.psd1` files. On macOS: `brew install powershell`. The JSON keys are sorted, so every platform writes the same files. The data tests in `npm test` run it too.
- `pack.mjs` needs the system's own bsdtar: `tar.exe` from the Windows System32 folder (Windows 10 1803 or later) or `/usr/bin/tar` on macOS.
- `icons.mjs` needs Google Chrome in its default place: `%ProgramFiles%\Google\Chrome\Application` on Windows, `/Applications/Google Chrome.app` on macOS.
- `ext-test.mjs` is a manual driver, not part of `npm test`. It needs the same Chrome install, and Cardmarket and PostNL logged in in the profile `cm-labels/chrome-cdp` under `%LOCALAPPDATA%` (Windows) or `~/Library/Application Support` (macOS).
- `pnl-live.mjs` is a manual check of the PostNL cart flow on the real site, not part of `npm test`. It needs the same Chrome install and no login. `node tools/pnl-live.mjs` puts one tracked label per EU country in a cart, in a browser profile of its own (`cm-labels/chrome-pnl-live`), and prints the form PostNL showed for each country and the price. It never pays. Run it when a label fails in a new way: exit code 1 means a label failed, and `CHANGED` means PostNL moved a country to its other address form.
- `sign.mjs` runs on any platform with Node and npm; it fetches `web-ext` through `npx`.

The `.xpi` from `pack.mjs` is unsigned and is the same archive as the `.zip`. Release Firefox refuses an unsigned add-on except as a temporary add-on. To get a signed `.xpi`, set `WEB_EXT_API_KEY` and `WEB_EXT_API_SECRET` (from the addons.mozilla.org API key page), then run `node tools/sign.mjs`. It signs as an unlisted add-on and writes the signed file to `dist/`; each upload needs a new `version` in `extension/manifest.json`.

## Settings

- **Label printer, die-cut or continuous roll.** On a continuous roll the label height is the cut length, and a feed adds blank space after each label so the cut does not touch the text. The cut itself is a setting of the printer driver: choose the roll and the cut after each label there. To cut along the other side, turn the label with the rotation.
- **Recipient e-mail for PostNL.** A sale page that shows an e-mail address gives that one. Without one, PostNL gets `shipment-<sale number>@cardmarket.com`, which Cardmarket forwards to the buyer, so the buyer gets the track & trace mail and no country needs an address of yours. Switch this off in Settings to get the older rule: your fallback e-mail, and only where PostNL makes the field mandatory.
- **Images and fonts in the layout.** Upload an image (PNG, JPG, GIF, WebP, BMP or SVG) or a font (TTF, OTF, WOFF or WOFF2). An image is made black and white with one pixel for each printer dot, with a threshold and an optional dither. Use it as `<img src="asset:name">`. Use a font by its name in `font-family`. Together they may take 2 MB of the browser's storage.

## The Run tab

After a load, a table lists every order with its number, last name, country, quantity, article value and total. The Delete button takes an order out of the run, and the breakdown, the address labels and the cart choices follow at once. Loading the paid orders again replaces all of them.

## Shipping rules

- An untracked (stamp) sale with an article value of 25 or more is skipped and left for you to check. So is one whose value cannot be read from the page.
- Stamp codes come in two weights: up to 20 g and up to 50 g. A sale over 50 g, or without a weight, gets its label printed and its stamp left to buy by hand.
- Tracked sales are matched to a PostNL product and option through `methods.psd1`; the smallest PostNL weight band that holds the weight in the method name is chosen.

## Addresses outside NL

PostNL has two recipient forms outside NL, and the extension reads which one the page shows.

- **Lookup form** (Austria, Belgium, France, Germany and Spain in December 2026). The extension searches with the street and house number only, then with the street line as the buyer wrote it. It chooses a suggestion only when that suggestion is the address: the same street and number, and the postcode of the sale. Then it compares the address PostNL shows. Extra address text (apartment, floor, c/o) goes in after the choice. When PostNL finds nothing, or nothing clear, the address goes in the separate fields and the cart row says "manual address": PostNL did not check it.
- **Direct form** (the other EU countries). Street, house number, suffix, postcode and town go in their own fields. PostNL checks nothing there, so the cart row always says "manual address".

An item stops, and the others continue, when:

- the street, the house number, the suffix or the town is longer than 35 characters (PostNL's limit);
- the address has no house number and PostNL needs one for that country;
- PostNL shows another address after a suggestion than the one of the sale;
- PostNL does not show the products of the country within 15 seconds.

`node tools/pnl-live.mjs` checks all of this against the real PostNL site (see Scripts).

A phone number that PostNL rejects is left out, and the log says so.

## Licence

MIT. See `LICENSE`. The bundled `extension/vendor/bwip-js` keeps its own licence in `extension/vendor/bwip-js/LICENSE`.
