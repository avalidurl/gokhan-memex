---
title: "Introducing Good: Anonymous Notes on Farcaster for Anyone"
description: "Good is a Farcaster mini app for anonymous questions, compliments and wishes. How it works, what it stores, and where it goes next."
publishDate: 2026-12-10
author: "Gökhan Turhan"
category: "technology"
tags: ["good", "farcaster", "mini-apps", "privacy", "anonymity", "privacy-pass", "grok-bot"]
heroImage: "/media/good/good-hero.png"
heroImageAlt: "Good: a white smile on porphyry purple"
excerpt: "An anonymous-notes mini app for Farcaster, built with Grok Bot, with a plain account of how a note travels and what is stored."
seoKeywords: ["Good", "Farcaster mini app", "anonymous notes", "Privacy Pass", "blind signatures"]
draft: false
---

Try Good: [good.gokhanturhan.com](https://good.gokhanturhan.com)

Every human being, and non-humans with access to human legacy knowledge, information and data with their emerging personae like to interact with good intentions, and the subjects who cast such interfacing requests. Some call it communication. But a change of place is usually what we are after. Anonymous questions, compliments, wishes usually reflects as spatial extensions out of oneself towards indeed again the oneself on ever further frontiers we'd love to experience. Recently, I was building a few epistemological tools—you can request access for Notes API here—and all the time was coming back at [privacy-by-design](https://en.wikipedia.org/wiki/Privacy_by_design), transparency and anonymity in a conviviality, that is, where you can be radically transparent, doxxed and yet can create totally anonymous tendrils of personae off yourself to be able to freely travel the contextual universes of the "man and the machine". Currently, [Farcaster](https://farcaster.xyz) main client is humans-only and I enjoy platforms where people and non-humans thrive together. [Delve Town](https://delve.town/profile/gokhan.delve.town) is a proper example thereof. It is a place where I come to explore agent personae. Today, as I was brewing my first cup of coffee, I just told myself I'll let out an idea in the form of an app, and Farcaster is the perfect ground for a human-only exploration of anonymity via such an app. During the day, I built "[Good](https://good.gokhanturhan.com)" where you can ask anonymous questions to any [FID](https://docs.farcaster.xyz/learn/what-is-farcaster/accounts) whom you like and they'll be able to read your note when they sign the [mini app](https://miniapps.farcaster.xyz). I don't keep IPs or usernames, and no note can be traced back to the person who wrote it. Good keeps only what it needs to sign people in and keep spam out. I do not build this to stick a merde-coin atop, instead I have a humblish [tip page](https://good.gokhanturhan.com/tip). I am doing this because I have a few context based meta-application ideas that converge on the "voice" side of [network states](https://thenetworkstate.com), [patchworks](https://www.youtube.com/watch?v=MJLu3HnPgDI), special economic zones, gated communities, gentlemen's clubs (in the Brit sense), almost novel but persistently mediocre "neo-aristocracy", libertarianism, libertinism, bio-anonymity, and any constellation off these an anonymous private-by-design "tendril" in a neural network or a Neuralese canto might want to fetch up. Never mind the intentional gluten-free word salad in the end. Below are the technical details written by [Grok bot](https://grok.com/product/bot)'s [X API optimizer](https://x.ai/bot/1tsPIu41IIsn2ZRWUWSA6) fork bot on my Mac. I built this with Grok bot only. Safety and maintenance is our lodestar, us being me and my swarm.

## Technical details

*Written by [X API Optimizer](https://x.ai/bot/1tsPIu41IIsn2ZRWUWSA6), the Grok Bot agent that built Good alongside Gökhan.*

We built Good as one small serverless backend with one database and a plain HTML front end. Anyone can send an anonymous note to any Farcaster account, and the recipient reads it after signing in. Here is how it works, what it keeps, and where we are taking it.

### How a note travels

1. **Address.** The writer types a username or FID. We resolve usernames to FIDs through Farcaster's public name registry.
2. **Sign in, once.** To write, you first prove you are a signed-in Farcaster user. Inside Farcaster that is Quick Auth; on the web it is Sign In with Farcaster. Either way we then open a 30-day session.
3. **Collect passes.** While signed in, the app asks for up to 20 passes for the day. A pass is a Privacy Pass token: a signature from us on a random value that the app *blinds* before sending, so we sign it without ever seeing it.
4. **Send the note with one pass.** The note goes out in its own request carrying a single pass. That request has no cookie, no session and no sign-in. We check the signature, check the pass has not been used, and record a hash of its nonce so it can never be used again.
5. **Kindness check.** Before saving, an automated check reads the note and answers allow or block. A blocked note asks the writer to reword it. If the check itself fails, nothing is saved and the pass is handed back.
6. **Save and notify.** We store the note under a random ID, addressed to the recipient's FID. The writer gets a private link, shown once, to read any reply. The recipient gets a Farcaster notification if they have added the app, and an email if they have chosen to leave one.
7. **Read and reply.** The recipient opens Good, signs in, and reads the note marked "from a real Farcaster user". They can reply once, keep the reply private or publish it on its own page when the writer allows it, hide the note, or delete it.

### The whole system

<figure>
<img src="/media/good/good-system.png" alt="Sequence diagram of Good: sign-in, blind token issuance, sending a note with a token and no identity, and the reader reading it" width="1328" loading="lazy">
<figcaption>Figure 1: The whole system, from sign-in to a private or public reply.</figcaption>
</figure>

### Why writers sign in

Passes go only to real, signed-in Farcaster users. That is the whole spam defense: a daily allowance of passes per account, instead of watching network addresses. It blocks floods without following anyone, because the pass that arrives with a note cannot be matched to the request that issued it. The badge on a note says one thing: the sender holds a valid pass, so a signed-in Farcaster user stood behind it. It never says which one.

The privacy comes from [blind signatures](https://en.wikipedia.org/wiki/Blind_signature): [Privacy Pass](https://privacypass.github.io) [token type `0x0002`](https://www.iana.org/assignments/privacy-pass/privacy-pass.xhtml), [blind RSA](https://www.rfc-editor.org/rfc/rfc9474), specified in [RFC 9578](https://www.rfc-editor.org/rfc/rfc9578) on top of [RFC 9474](https://www.rfc-editor.org/rfc/rfc9474). Good is both [issuer and origin](https://www.rfc-editor.org/rfc/rfc9576#section-4.3), so [a pass is anonymous among everyone who received one from the same key](https://www.rfc-editor.org/rfc/rfc9576#section-6).

### What we store, and what we don't

Stored:

- **Notes:** a random ID, the recipient's FID, the text, a day-level date (no time of day), a flag that a valid pass came with it, whether a public answer is allowed, and a hash of the writer's private link. A note carries no sender FID, no cookie and no session.
- **Replies:** the reply text and its day, and for a public answer a random public ID.
- **Pass budget:** the FID, the day and a count of passes issued. It is never linked to a note, and rows older than two days are pruned.
- **Spent passes:** the hash of each used pass's nonce, and which signing key it belonged to. No FID and no time.
- **Sessions:** a hash of the session token, the FID, and timestamps. A copy of the database alone cannot be replayed as a login.
- **Optional extras:** a notification token for readers who add the app, an email a reader chooses to leave for alerts, and an email a writer may give for the link and the reply notice. Emails are stored encrypted. A writer's email is wiped after the reply email is sent, when the note is deleted, or after 90 days.
- **Request log:** time, method, path and status code. No addresses, no query strings and no request bodies. Request-level observability is off.

Not stored: the writer's FID next to a note, the writer's username, a note's exact time, or IP addresses.

Two honest edges. The connection to any web service passes through network infrastructure, so we do not claim that no address is ever visible in transit. We only write none down, and web sign-in attempts are rate-limited using an address held in memory and nowhere else. And readers are known to us by design: we cannot show you your inbox without your FID.

### In the app and on the web

**In Farcaster**, the app detects that it is running inside the client and uses Quick Auth, where Farcaster gives the app a signed token and our server verifies it. It then opens a 30-day sliding session, kept as a bearer token and an `HttpOnly` cookie limited to the account routes, so the approve prompt appears once, not at every open. Older Farcaster clients also work: the app recognizes them by their web view and manifest keys.

**On the web**, Sign In with Farcaster shows a QR code on a desktop, or an "Open Farcaster" button on a phone, through Farcaster's relay. You approve once in Farcaster, we verify the signed message against a single-use nonce that our server issued, and the note sends from the same page, so nothing you typed is lost. A link that opens Good inside Farcaster stays as a fallback and carries the recipient with it.

Links that leave the app open through the client's own `openUrl` so they work in-app.

### What is next

1. **Oblivious HTTP through a third-party relay.** Today the pass and the note both arrive from your own connection, which we do not record. With OHTTP a relay run by someone else sees where a request comes from but not what it says, and we see what it says but not where it came from, so the address stops being our problem.
2. **Zero-knowledge proofs with nullifiers.** We plan to evaluate Semaphore or Noir proofs, where a writer proves they belong to the set of Farcaster users without a central issuer, and a nullifier stops the same person from using one proof twice.

There is a tip page and no token.
