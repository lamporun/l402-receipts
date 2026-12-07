# l402-receipts

**Don't trust the meter, verify it.** Signed usage receipts for metered L402
APIs, such as AI inference paid per token over Lightning.

When an agent prepays a bundle of tokens, every request draws it down. With
l402-receipts the seller signs a receipt for every debit, and the buyer can
check all of it:

- **Every debit can be recomputed.** The receipt carries the usage the model
  reported (prompt, cached and completion tokens), the rates and the debit,
  and the buyer recomputes it exactly.
- **No receipt can disappear.** A bundle's receipts are a hash chain, and the
  balance of each one follows from the one before.
- **History can't be rewritten.** Once a day the seller commits to all of
  the day's receipts with one Merkle root, signed, published on Nostr and
  timestamped in Bitcoin with OpenTimestamps.
- **Receipts are private.** Only whoever holds a bundle's payment preimage
  can read its receipts. The public anchors show one count and one hash per day.

The format is specified in [SPEC.md](SPEC.md). [Lampo](https://lampo.run)
issues receipts for every bundle bought from 25 November 2026, and
[l402-bridge](https://github.com/lamporun/l402-bridge) checks the receipt of
every answer automatically.

## Verify your receipts

Use the credential you paid with, the `Authorization` value `L402 <macaroon>:<preimage>`:

```sh
npx github:lamporun/l402-receipts verify --seller https://lampo.run \
  --credential "L402 AgEEbHNhd...:9f86d081..." --nostr --bitcoin
```

Real output for a Lampo bundle bought on 25 November 2026, checked two days later:

```
https://lampo.run, issuer 30699c5071a8dc6b6e01e3b96d98ad8563b44b418aa85bf06dab3160baa31d50
6 receipts: 6 debits recomputed exactly, 0 settled at an estimate
usage 9,689 prompt (0 cached) + 392 completion tokens
bundle 2,509,410 tokens, debited 6,993, 2,502,417 left
4 of 6 receipts proven in a daily anchor, 1 anchor found on Nostr
anchor of 2026-11-25 timestamped in Bitcoin block 977,599
OK: every receipt checks out
```

The two receipts without a proof are from that day: they join the next anchor.

`--bitcoin` checks each anchor's OpenTimestamps proof against the block's
merkle root on mempool.space (once the timestamp is in a block, a few hours
after the day ends); `--nostr` checks that the anchor was posted on the
seller's relays. Any problem is printed as `PROBLEM: …` and the
command exits with status 1.
The credential can also come from `--credential-file` or `L402_CREDENTIAL`.

### Receipts without the bundle

Someone may hand you receipts without the credential: a service that splits one
bundle among its users, or a receipt kept as evidence. `check` verifies those:
the seller's signature, the debit recomputed from usage and rates, and the
inclusion proof against the day's anchor. It cannot tell whether other
receipts of the bundle are missing; only `verify`, with the credential, can.

```sh
curl -s https://lampo.run/try/receipts -H "Authorization: Bearer $TRIAL_KEY" > receipts.json
npx -y github:lamporun/l402-receipts check --seller https://lampo.run receipts.json
```

```
https://lampo.run, issuer 30699c5071a8dc6b6e01e3b96d98ad8563b44b418aa85bf06dab3160baa31d50
2 receipts signed by the issuer: 2 debits recomputed exactly, 0 settled at an estimate
0 of 2 proven in a daily anchor (2 without a proof yet: anchors are made after each UTC day)
OK: every receipt checks out
```

The input is a receipt, a list, or `{"receipts": [...], "proofs": {...}}` with
proofs keyed by receipt id or seq; `-` reads standard input.

As a library:

```js
import { verifyBundle, verifyReceipts, checkChain } from "l402-receipts";

const report = await verifyBundle({ seller: "https://lampo.run", credential, checkNostr: true });
if (!report.ok) console.log(report.problems);
```

## Issue receipts as a seller

l402-receipts reads a [Lightmeter](https://github.com/lightninglabs/lightmeter)
database. The meter has to record the usage behind every debit and the
payment behind every token: that is the optional `meterd.UsageLedger`
interface of Aperture's meter, implemented by Lightmeter's sqlite store.
The Aperture side is merged
([aperture#346](https://github.com/lightninglabs/aperture/pull/346)); the
Lightmeter side is in review
([lightmeter#9](https://github.com/lightninglabs/lightmeter/pull/9)). Until
it is merged, build Lightmeter from the `usage-ledger` branch of
[lamporun/lightmeter](https://github.com/lamporun/lightmeter/tree/usage-ledger),
which requires Aperture master.

Set `retentiondays: 0` in Lightmeter's config. Its default prunes usage rows
after 90 days, even for a bundle still in use, and receipts are rebuilt from
those rows: a pruned row would renumber the rest of the bundle's chain, and a
buyer's earlier receipts would no longer match. Lampo keeps every row; it is
also the accounting record.

```sh
# A dedicated key, readable only by the service user.
l402-receipts keygen --out /etc/l402-receipts/key

# The receipts service, behind your reverse proxy on the API's origin:
# /.well-known/l402-receipts.json, /receipts and /receipts/anchors/*.
l402-receipts serve --db /var/lib/lightmeter/lightmeter.db --key /etc/l402-receipts/key \
  --anchors /var/lib/l402-receipts/anchors --public-url https://example.com --since 2026-11-25 \
  --relay wss://relay.damus.io --relay wss://nos.lol

# Hourly: anchors each finished day, retries, and upgrades timestamps once
# they are in a Bitcoin block.
l402-receipts anchor --db /var/lib/lightmeter/lightmeter.db --key /etc/l402-receipts/key \
  --anchors /var/lib/l402-receipts/anchors --public-url https://example.com --since 2026-11-25 \
  --relay wss://relay.damus.io --relay wss://nos.lol
```

The service only reads the meter's database. Lampo runs it as its own user
with a systemd sandbox; the units are in
[lamporun/lampo](https://github.com/lamporun/lampo/tree/main/deploy/systemd).

## Post-quantum anchors

A seller can also sign each daily anchor with SLH-DSA-SHA2-128s (FIPS 205), a
hash-based signature, so the history of debits stays verifiable even after a
quantum computer could forge secp256k1 signatures. One signature a day covers
every receipt through its audit path. The post-quantum key is bound to the
issuer key by a document both keys sign, timestamped in Bitcoin and noted on
Nostr. See [SPEC.md, section 5](SPEC.md#5-post-quantum-anchor-signatures-optional).

```
l402-receipts keygen-pq --out pq.seed
l402-receipts anchor ... --pq-key pq.seed
```

`verify` and `check` report how many receipts sit in an anchor with a valid
post-quantum signature. This covers the record of debits, not payments: Lightning
invoices and channels still use secp256k1. The library used,
[@noble/post-quantum](https://github.com/paulmillr/noble-post-quantum) 0.7.1,
is self-audited by its author, not yet independently audited.

## What receipts do not prove

Receipts hold the seller to the arithmetic and the history of every debit.
They cannot prove that the upstream really counted the tokens it reported.
For open-weight models (Kimi, GLM, DeepSeek) you can spot-check the
completion tokens with the model's public tokenizer.

## License

MIT
