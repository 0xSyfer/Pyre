# Pyre: Chrome Web Store listing

Paste each field into the [Developer Dashboard](https://chrome.google.com/webstore/devconsole). The images are in this
folder (`npm run store` in syfer-pay renders them again; `npm run listings` rewrites this file).

## Package
- Upload: `syfer-pay/release/pyre-2.2.0.zip` (`npm run pack` in syfer-pay)

## Store listing
- **Name** (from the manifest): Pyre: burn the replies killing your reach
- **Summary** (from the manifest, read-only in the dashboard): Drop your X archive: a model finds the replies dragging down your reach and deletes them for you. Runs in your browser.
- **Category**: Lifestyle › Social Networking
- **Language**: English
- **Icon**: icon-128.png
- **Screenshots** (1280×800): screenshot-1.png, screenshot-2.png, screenshot-3.png
- **Small promo tile** (440×280): promo-small.png
- **Marquee promo tile** (1400×560): promo-marquee.png
- **Homepage URL**: https://syfer.fun/pyre/
- **Official URL**: syfer.fun, once the site is verified in Google Search Console (optional: leave it empty until then)
- **Mature content**: No
- **Support URL**: https://github.com/0xSyfer/Pyre/issues

### Description
```
Drop your X archive. A model trained on your own replies finds the noise dragging your account down, then Torch deletes it for you, automatically or one by one.

★ Drop the archive: Even a 7 GB zip: read and analyzed locally in seconds, then a full diagnosis of your replies.
★ Pyre Brain: A model trained on your own replies: those that found an audience against templated, zero-like noise.
★ Triage: Settle the uncertain cases yourself. The model learns from every choice in about 100 ms.
★ Torch autopilot: Deletes in the background from your own X tab, stays under X’s rate limits and picks up where it left off.
★ Protected by default: Replies with 10+ likes or 2+ reposts, and your own threads, are never burned automatically.
★ Guard: A live score in X’s reply box, so the next throwaway reply never gets posted.

FREE: Drop your X archive, get the full diagnosis · Pyre Brain learns your noise · Triage and explorer · 150 deletions a day.
PRO ($9/month or $49 once): Unlimited deletions with Torch autopilot · Guard: a live score in X's reply box · Fast pace, up to 30,000 a day.
Want every Syfer app? Fusion unlocks Pro in Aurora, Flock and Snip, plus Sniff and Pyre as they arrive: $24/month or $199 once.

PRIVATE BY DESIGN
• Your archive never leaves your browser
• Simulation and a test of 10 first
• Pauses by itself when X objects
• No account, no analytics, no ads, no trackers.

More: https://syfer.fun/pyre/
Privacy: https://syfer.fun/apps/privacy/#pyre

Not affiliated with X Corp.
```

## Privacy (the dashboard's Privacy tab, in its order)

**Single purpose description**
```
Pyre analyzes the user’s own X archive and deletes the replies they choose to remove from their X account.
```

**storage justification**
```
Saves the settings, lists and results on the user’s computer, and the Pro license key if they buy one.
```

**unlimitedStorage justification**
```
Large accounts produce large local lists and histories; they stay on the user’s computer instead of being trimmed.
```

**alarms justification**
```
Wakes the extension on a schedule to continue the user’s work in the background (checks and paced actions).
```

**scripting justification**
```
Re-attaches the extension’s own script to the user’s X tab after it reloads, so the work in progress continues.
```

**tabs justification**
```
Finds the user’s open X tab (or opens one) to run the deletions there, and focuses the Pyre tab when the icon is clicked.
```

**Host permission justification**
```
x.com: The extension works on X: it reads the pages the user opens and acts in their own logged-in X tab. twitter.com: Same as x.com, for users still on the twitter.com address. abs.twimg.com: Reads X’s own public web scripts as text, to talk to X the way its website does. They are never run. cdn.syndication.twimg.com: Checks through X’s public embed service that a deleted reply is really gone.
```

**Data usage**: tick these boxes, and only these:
- **Personally identifiable information**: only the email the user types to restore a lost Pro key, sent once to Syfer Pay to find the purchase at Stripe, never stored.
- **Financial and payment information**: only the Stripe receipt number typed with that email, for the same lookup. Payment itself happens on Stripe’s page, never in the extension.
- **Website content**: the extension reads the X pages the user opens, and keeps the results on the user’s computer.

Leave the others empty: health, personal communications, location, web history, user activity.

**Certifications**: tick all three (not sold or transferred to third parties · not used for anything unrelated to the single purpose · not used for creditworthiness or lending).

**Privacy policy URL**
```
https://syfer.fun/apps/privacy/#pyre
```

If the dashboard asks about remote code: No, the extension runs only the code in its package.
