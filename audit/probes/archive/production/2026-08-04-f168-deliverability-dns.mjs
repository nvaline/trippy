// F-168 evidence — production email deliverability DNS posture for itrippy.net.
//
// One-shot archive probe (production lane, round 13). Read-only: DNS queries
// only — no Supabase project is touched and no mail is sent. Run from anywhere:
//
//   node audit/probes/archive/production/2026-08-04-f168-deliverability-dns.mjs
//
// What it measures, and what it cannot: this settles whether the DNS half of a
// deliverability fix exists (DKIM, SPF, DMARC). Whether a given mailbox
// provider actually files the mail as spam needs a real send to a real inbox,
// which this repo's rules forbid against production — that half is owner-run.
//
// Measured 2026-08-04:
//   resend._domainkey.itrippy.net TXT  -> present (DKIM public key)
//   send.itrippy.net              TXT  -> "v=spf1 include:amazonses.com ~all"
//   send.itrippy.net              MX   -> feedback-smtp.us-east-1.amazonses.com
//   _dmarc.itrippy.net            TXT  -> NXDOMAIN  <-- the finding
//   itrippy.net                   TXT  -> none (no apex SPF; fine, From-domain
//                                         alignment rides DKIM d=itrippy.net)
//
// So SPF and DKIM both pass and align; what is missing is any DMARC record.
// Gmail/Yahoo's 2024+ sender requirements expect DMARC on the From domain, and
// its absence on a freshly registered domain (the zone's SOA serial is 1) is
// the measurable cause consistent with confirmation mail landing in spam.

import { resolveTxt, resolveMx } from 'node:dns/promises';

const checks = [
  ['DKIM', 'TXT', 'resend._domainkey.itrippy.net'],
  ['SPF (Resend return-path)', 'TXT', 'send.itrippy.net'],
  ['Return-path MX', 'MX', 'send.itrippy.net'],
  ['DMARC', 'TXT', '_dmarc.itrippy.net'],
  ['Apex TXT', 'TXT', 'itrippy.net'],
];

let dmarcPresent = false;

for (const [label, type, name] of checks) {
  try {
    const records =
      type === 'MX'
        ? (await resolveMx(name)).map((r) => `${r.priority} ${r.exchange}`)
        : (await resolveTxt(name)).map((chunks) => chunks.join(''));
    if (label === 'DMARC' && records.some((r) => r.toUpperCase().includes('V=DMARC1'))) {
      dmarcPresent = true;
    }
    console.log(`${label.padEnd(28)} ${name.padEnd(35)} -> ${records.join(' | ') || '(empty)'}`);
  } catch (err) {
    console.log(`${label.padEnd(28)} ${name.padEnd(35)} -> ${err.code ?? err.message}`);
  }
}

console.log(
  dmarcPresent
    ? '\nDMARC present — the DNS half of F-168 is done; re-test placement with a real send.'
    : '\nNo DMARC record — the DNS half of F-168 is still missing (expected while F-168 is open).',
);
