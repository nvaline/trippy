# DNS, deliverability and inbound mail

The record table lives in `CLAUDE.md` ("DNS and deliverability") because it is the thing that drifts
and the thing `npm run check:dns` asserts daily. This file holds the reasoning behind the records,
and the two traps that got through a green check.

Records are at Squarespace; authoritative nameservers are `nsc1`/`nsc2.squarespacedns.com`.

## The receiving half is ImprovMX, and two decisions must not be undone

- **Add no SPF record for it.** SPF authorizes *sending*; forwarding here is receive-only, so the
  include buys nothing — and a domain may publish exactly **one** SPF record, so a second `v=spf1`
  TXT at the apex is a PermError that breaks SPF for everything, the Resend/SES path included. If an
  include were ever needed it goes *inside* the existing string, never beside it.
- **No wildcard alias.** Setup creates `*@itrippy.net`; it was removed in favour of named aliases
  (`privacy@`, `support@`, `legal@`, all to one inbox). The free tier forwards **500/day**, and a
  catch-all collects every scraped-address guess aimed at the domain — exhausting the quota stops
  forwarding, which breaks the legal contact address silently.

Squarespace's own forwarding was tried first and **never provisioned**: the rule wrote nothing into
the zone. Judge that class of failure on the **authoritative** nameservers — an authoritative zero
is a provisioning failure at the provider, not propagation lag, and waiting never fixes it.

## `p=none` is deliberate, not laziness

It changes no receiver's handling while aggregate reports accumulate. Tighten to `quarantine` only
on evidence that no legitimate sender is failing — tightening blind risks quarantining the
confirmation emails this whole exercise is about.

## Trap 1: a `rua=` address you do not control is refused

A compliant reporter will not send to an address at another domain unless *that* domain publishes
`itrippy.net._report._dmarc.<their-domain>`.

So `rua=mailto:you@gmail.com` looks correct, passes every syntax validator, and **receives nothing
forever** — verified: `itrippy.net._report._dmarc.gmail.com` is NXDOMAIN, while
`itrippy.net._report._dmarc.dmarc.postmarkapp.com` returns `v=DMARC1;`.

A reporting address that collects nothing is worse than none, because it reads as evidence of a
healthy domain. `check:dns` resolves that authorization record rather than trusting the address, and
both directions were tested against real domains (netlify.com's dmarcian `rua` is authorized; the
same domain pointed at gmail.com is not).

## Trap 2: the one that got through trap 1 (F-278, 2026-08-12)

The published record read `rua=mailto:rua=mailto:re+…@dmarc.postmarkapp.com` — the scheme
duplicated — so reporters addressed a mailbox literally named `rua=mailto:re+…`, and **zero reports
were collected for a day while the daily check printed `✓ … is authorized` and exited 0**.

The old parse stripped the *first* `mailto:` and took the field after the *first* `@`, which
recovers the real, genuinely-authorizing host out of a broken address — so the authorization lookup
passed on its merits, and the placeholder guard passed too. Both watch the host; the defect was
entirely in front of the `@`.

Two things follow, both now asserted by `scripts/check-dns.test.mjs`:

- **Validate the shape before trusting the host** — one scheme, one `@`, non-empty local part,
  dotted host, while still accepting RFC 7489 §6.2 size limits (`!10m`) so the guard cannot cry wolf
  on a conforming record.
- **A record at the wrong NAME is invisible to a check that queries the right one.** The correct
  DMARC value was simultaneously live at `_dmarc.itrippy.net.itrippy.net`, because Squarespace's
  Name field is relative to the zone and a fully-qualified entry doubles the suffix. The config was
  split in two, each half broken in the way the other would have fixed, with everything green.
  `check:dns` now asserts nothing is stranded at a double-suffixed twin of any host it expects.

## Deliverability closed in two halves, by different evidence

The **measurable** half — SPF, DKIM and DMARC present, aligned, and the `rua` destination actually
authorized — is what `check:dns` asserts.

The **outcome** half is inbox placement, which no check here can ever observe. F-168 closed
2026-08-11 only when the owner sent real mail and saw it land at both Gmail and Outlook; the first
data point (2026-08-04, one Gmail inbox) was explicitly recorded as "encouraging, not closing", and
Outlook is the provider that usually decides these things. **No amount of green DNS would have told
you.**

And it came back (2026-08-27): Yahoo and Hotmail filing the confirmation mail as spam with
`check:dns` at 7/7 — F-168 `regressed`. The outcome half now has one lever this repo controls:
**the link domain**. The mail is From `itrippy.net`; its only link pointed at `supabase.co`, whose
reputation is shared with every project hosted there, and which Yahoo and Microsoft score. Since
2026-08-27 the Confirm-signup template links to `/auth/confirm` on our own origin with a
`{{ .TokenHash }}` (`docs/areas/auth-boundary.md` has the contract and the rollout order). What the
lever cannot move is domain reputation — a domain registered this month, tiny volume, Resend's
shared SES pool — and the proof is still a real send to a real Yahoo and a real Hotmail inbox.
If it still lands in junk, the raw headers are the evidence: `X-Forefront-Antispam-Report`'s
`SCL:`/`SFV:` values separate a content verdict from a sender-reputation one. Owner-side and in no
file here: Resend click/open tracking must stay **off** for `itrippy.net` (a tracking rewrite is a
second link-domain mismatch — it is off by default, and a received mail's link pointing straight at
its destination is the proof); the sender display name, which is **Supabase's** `smtp_sender_name`
(Authentication → Emails → SMTP Settings), not a Resend setting; and Yahoo's Sender Hub feedback
loop.

Same shape for inbound: F-270 stayed open for a day after MX resolved, and closed only on a real
message seen to arrive. An SMTP `RCPT TO` probe cannot substitute from here — outbound port 25 has
no TCP handshake on this machine (Gmail's MX included), a local block.
