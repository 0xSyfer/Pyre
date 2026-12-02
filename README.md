# ▲ PYRE — burn the noise, feed the Phoenix

**Drop your X archive. A model trained on your own replies finds the ones dragging down your reach, then deletes them for you, automatically or one by one.**
Everything runs in the browser: the archive is read and analyzed locally, and nothing leaves your machine except the deletions, made on x.com from your own session.

## Get it

- **Chrome Web Store** (coming soon): a free plan, and [Pyre Pro](https://syfer.fun/pyre/#pricing) for no daily limits. More on [syfer.fun/pyre](https://syfer.fun/pyre/).
- **From this repository**: load the folder unpacked, as below. An unpacked build has every Pro feature: it's there for developers and for your own use.

## For everyone: the Chrome extension

1. Get `pyre-extension.zip` and unzip it.
2. Open `chrome://extensions`, turn on **Developer mode**, then click **Load unpacked** and pick the folder.
3. Click the 🔥 icon: the app opens. **Drop your archive** (the `.zip` as is, even 7 GB).
4. **Autopilot** burns what is certain. **Triage** has you settle the uncertain cases, and the model learns from every choice.

The extension contains the whole app, plus two modules:
- **Torch**: background deletion in an x.com tab. It respects X's rate limits and picks up where it left off.
- **Guard**: a live score shown in x.com's reply box, before you send.

## How it decides

| | |
|---|---|
| **Rules** | Reply type (GM/GN, small talk, hype…), reused template, burst, machine cadence, likes, target (mutual / out of network), farming, links. |
| **Pyre Brain** | Logistic regression on the words, phrases and behaviors in your archive. Replies that found their audience are value examples, templated zero-like noise is the noise examples. The model never sees likes: it predicts value instead of copying it. It trains in about 1 s and retrains live (about 100 ms) on your Triage choices. |
| **Score** | 40% rules + 60% model. If the model lacks signal, Pyre falls back to the rules. |
| **Autopilot** | Only burns when rules and model agree: score ≥ 70, rules ≥ 55 and model ≥ 60%. |
| **Protected** | Replies with 10+ likes, 2+ reposts, and your own threads are never burned automatically. |

On the reference archive (306,987 replies), the full analysis takes about 7 s. The model learned on its own that *goodnight, shalomaleykum, gmski, wesh, bongiorno…* signal noise.

## Torch safety

- **Simulation** and **test limit** (10 deletions) are one click away before the real burn.
- Torch refuses to run if the account logged in on x.com isn't the archive's account.
- If X rejects the session (HTTP 401), locks the account, or flags the requests as automated, Torch **pauses** and says why: the queue stays queued instead of being marked failed.
- After 12 failures in a row, Torch pauses too, so an unknown error can't fail the whole queue.
- **Deletion methods**: first X's web API (`DeleteTweet`, with the `queryId` read from X's bundle), then the REST endpoint, then clicks in the interface. The first deletions are cross-checked against X's public embed CDN.
- **Rate limits**: Torch reads the `x-rate-limit-*` headers, stays under 80% of the announced budget and waits for the reset. There's also a daily cap.

Deletions on X are **permanent**. X publishes no official quota for its website: start at the Balanced pace.

## Development

```bash
npm start          # the app locally at http://127.0.0.1:7973 (web mode: analysis + export)
npm run build      # dist/ = the extension (drop it on chrome://extensions) + release/pyre-extension.zip
npm run analyze -- ~/Desktop/twitter-….zip   # the diagnosis in the terminal
npm test           # Torch e2e against a fake x.com, a zipped archive analysis, the classifier
```

Zero dependencies. Native ES modules, Web Workers, IndexedDB, DecompressionStream.

```
web/                the app (also embedded in the extension)
  shared/           zip.js (ZIP64) · analyze.js · brain.js · lexicon.js · score.js · idb.js · syfer-pro.js (free plan and Pro)
  js/               app, data engine, views (diagnosis, explorer, triage, burn, coach), ⌘K palette
  js/workers/       import (archive → dataset) · brain (retraining)
extension/          MV3 manifest · sw.js (Torch) · scheduler.js · xclient.js · content.js · guard.js
bin/pyre.js         serve · build · analyze
test/               node --test
legacy/             v1 (Node server + Tampermonkey userscript)
```

## Free plan and Pro

The Chrome Web Store version of Pyre has a free plan with daily limits, and Pyre Pro without them ([pricing](https://syfer.fun/pyre/#pricing), or every Syfer app with the [Syfer Suite](https://syfer.fun/apps/#suite)).
A build loaded unpacked from this repository has everything, with no Pro screens.

This repository holds no key, password or secret. Pro keys are signed by Syfer Pay (Stripe checkout) and checked in the extension with a public key, so nothing private is needed to build or run it. `syfer-pro.js` is copied from `syfer-pay/client/` by `npm run configure`: change it there, not here.

Privacy: [syfer.fun/apps/privacy](https://syfer.fun/apps/privacy/#pyre). Not affiliated with X Corp.

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md): free for personal and other noncommercial use, including running it from this repository. Selling it, or using it in a commercial product or service, needs a separate license from Syfer.
