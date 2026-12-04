# ADR-0081: Desktop update distribution beyond a handful of PCs

- Status: Proposed
- Date: 2026-12-04
- Modules: `scripts/desktop` (`update-feed.cjs`, `integrity-pack.cjs`, `signing.cjs`, `release.mjs`),
  `electron` (`updater.ts`, `update-verify.ts`), `.github/workflows/desktop-release.yml`
- Extends ADR-0034 (signing and publisher verification) and ADR-0032 (deployment topology); the
  licence check-in of ADR-0068 carries decision 5.

## 1. Context

An installed app polls one feed every four hours, offers what it finds, downloads the slim installer
differentially against its own blockmap, verifies the publisher subject, the sha512 from `latest.yml`
and that the installer's PE version is newer, then installs per user under `%LOCALAPPDATA%\Programs`
and reopens. No step needs administrator rights and no file is ever placed by hand. The feed today is
this repository's GitHub Releases; `update-feed.cjs` already resolves a `generic` provider from
`PM_UPDATE_URL` instead, for the beta.

Two things make the mechanism worth a decision now rather than at scale.

**A build can ship correctly and be unable to update itself.** 1.0.29 and 1.0.30 were released with a
feed baked in and no publisher subject, because signing was never switched on. `updater.ts` fails
closed on that combination and returns null, so those apps never poll. Every one of those PCs now
needs an installer run by hand; nothing published to the feed can reach them. Two independently
correct decisions — fail closed when the publisher cannot be verified, and allow an unsigned release
on purpose — combined into a state neither of them considered, and nothing checked the combination.

**Nothing reports what the fleet is running.** The fault was found by installing a packaged build and
watching it, not by any signal from the machines already on it. At the current size that is a phone
call. At a public beta it is a review.

The current size is a handful of client PCs. Most of what follows is not needed at that size, and
building it now would be waste. What this ADR fixes is the subset that is cheap today and expensive
or impossible to retrofit once a release is in many hands.

## 2. Decision

1. **A feed and a publisher subject travel together or the build fails.** `buildUpdateConfig` in
   `integrity-pack.cjs` is the only constructor of the baked update configuration, so the invariant is
   enforced where it cannot be bypassed: a feed with no subject throws at build time and names each way
   out. `PM_ALLOW_UNSIGNED_RELEASE` remains the deliberate unsigned path, and it bakes the
   configuration **off** rather than on and unusable — the app then logs "auto-update disabled" once
   instead of an error on every launch, and the manifest stops claiming an update path that does not
   exist. The variable is deleted in the same change that switches signing on (ADR-0034).

2. **The feed moves off GitHub Releases before the public beta.** `PM_UPDATE_URL` with the `generic`
   provider points every build at a public HTTPS folder on our own server. GitHub Releases stays for
   the named client builds until that server exists. Three reasons, none of which bite today: one
   origin with no throughput commitment; the unauthenticated request budget is per IP, so a site
   behind one NAT shares it across every PC; and pruning to ten releases silently costs the
   differential download for anyone further behind, who then pulls the whole installer.

3. **Staged rollout is a field, not a system.** `stagingPercentage` in `latest.yml` holds a release to
   a fraction of the fleet. It is switched on when the fleet passes roughly fifty PCs; below that a
   stage and the whole are the same set of people. Deciding it now matters because it must be written
   by whatever publishes the feed, which is decision 2.

4. **A bad release is withdrawn at the feed; it is never downgraded on the PC.** `update-verify.ts`
   refuses a target that is not newer, in two places — the version offered and the PE version of the
   downloaded installer — and that stays. An attacker who controls the feed must not be able to push a
   known-vulnerable old version back onto the fleet. Recall therefore means reverting `latest.yml` to
   the previous release, which stops every PC that has not yet taken the bad one. PCs already on it
   wait for the next release. This is the only recall there is; it is one documented command in
   `release.mjs`, not an improvisation during an incident.

5. **Every app reports the version it is running, in a request it already makes.** The licence
   check-in of ADR-0068 (`POST /v1/checkin`) carries the app version alongside the licence ID,
   machine hash and nonce it already sends. No new endpoint, no new identifier, no second
   channel: the machine ID is the one ADR-0068 already hashes. Without it a repeat of the 1.0.29 fault
   is invisible until someone is told.

6. **Not decided here.** A content delivery network with geography, a delta format finer than the
   blockmap, per-client release channels, and rollback by reinstalling an older version. Each is real
   work with no current demand; each is reachable from decisions 2 and 4 when there is.

## 3. Consequences

- The release path gains one way to fail at build time and loses one way to fail in the field. A build
  that would produce apps unable to update themselves cannot be produced.
- Decisions 2 to 5 are sequenced behind signing, which is the critical path: unsigned installs warn
  through SmartScreen and reach nobody at volume, so rollout and recall have nothing to govern until
  it lands.
- The machines on 1.0.29 and 1.0.30 are not recovered by any of this. They need an installer run by
  hand, once. These decisions prevent a repeat; they do not reach back.
- Staged rollout and withdrawal both need the feed writable independently of the release that produced
  it. On GitHub Releases that means editing a published asset, which is why decision 2 comes first.
- Release notes that say installed apps update themselves are false for anyone on 1.0.29 or 1.0.30 and
  need a caveat until those PCs are reinstalled.
- Decision 5 adds a version string to an existing request. It is covered by ADR-0068's statement of
  what the check-in sends, which is amended rather than extended.

## 4. Alternatives Rejected

- **Keep GitHub Releases as the public feed.** Free and already working, but it is a release store, not
  a distribution channel: no throughput commitment, no control of the request budget, and pruning for
  storage silently breaks differential downloads.
- **Allow a downgrade as the rollback.** The obvious recall, and the reason the two version checks
  exist. It would let anyone who can write the feed replace a fixed app with a vulnerable one.
- **Publish the full installer every time and drop the blockmap.** Simpler, and roughly a hundred times
  the bytes for a typical update.
- **A telemetry service of its own for decision 5.** A second endpoint, a second identifier and a
  second privacy statement, to carry one string the licence check-in already has room for.
- **Verify each release by hand on a packaged install.** It is what found this fault, and it does not
  scale past the person doing it; decision 1 turns the check it performed into a build-time assertion.
