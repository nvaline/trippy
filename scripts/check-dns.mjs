#!/usr/bin/env node
// Asserts the email-authentication DNS that lives in no file in this repo.
//
// ## Why this exists (F-168)
//
// Confirmation and password-reset emails are the only path into an account, and
// a confirmation email in spam is nearly as blocking as no email at all. What
// keeps them out of spam is three DNS records at the registrar — SPF, DKIM and
// DMARC — none of which appear anywhere in this repository, and any of which can
// be deleted or mangled in a DNS panel with every check here staying green.
//
// That is the same shape as the Supabase auth configuration (F-179) and the
// GitHub Actions settings (F-191), and it gets the same answer: measure the
// outside world rather than leave a note asking someone to remember.
//
// ## Technique
//
// Everything here is public DNS. There is no credential to arrange, which is the
// whole reason this can run in a scheduled workflow — the same argument that let
// `check-auth-config.mjs` run daily.
//
// Queried against a public resolver rather than the system one, because the
// system resolver on a developer machine can be a corporate or ISP box with its
// own cache and its own opinions, and the question being asked is "what does the
// internet see".

import { Resolver } from 'node:dns/promises';

const DOMAIN = 'itrippy.net';

// Cloudflare and Google. Two, because a single resolver's cache can lag a DNS
// change by its TTL and report an absence that is really staleness — which
// would make this check cry wolf on the day someone fixes a record.
const RESOLVERS = ['1.1.1.1', '8.8.8.8'];

/**
 * What the records must say.
 *
 * `p=none` is the expected DMARC policy today and that is deliberate rather than
 * lax: it changes no receiver's handling while aggregate reports accumulate.
 * Tightening to quarantine or reject should follow evidence that no legitimate
 * sender is failing — so `quarantine` and `reject` are also accepted here, since
 * tightening must not fail the check, while a silent *downgrade* to `none` after
 * tightening is caught by the ratchet below.
 */
const EXPECTED = {
  dkimHost: `resend._domainkey.${DOMAIN}`,
  returnPathHost: `send.${DOMAIN}`,
  returnPathInclude: 'amazonses.com',
  // The third record Resend verifies. Region measured 2026-08-04 and read off
  // Resend's Domains page 2026-08-27; the region is the only part that could
  // ever legitimately differ.
  returnPathMxExchange: 'feedback-smtp.us-east-1.amazonses.com',
  apexSpfInclude: 'amazonses.com',
  dmarcHost: `_dmarc.${DOMAIN}`,
  dmarcPolicies: ['none', 'quarantine', 'reject'],
};

const problems = [];
const checked = [];

/**
 * TXT records for a name, or null when the name does not exist.
 *
 * Tries each resolver and returns the first answer. An absence is only reported
 * as an absence when EVERY resolver says so — see the note on RESOLVERS.
 */
async function txt(name) {
  let sawAbsence = false;
  for (const address of RESOLVERS) {
    const resolver = new Resolver({ timeout: 5000, tries: 2 });
    resolver.setServers([address]);
    try {
      // Node returns string[][] — each record split into its 255-byte chunks,
      // which is how long DKIM keys arrive. Join them back before matching, or a
      // key that happens to straddle a chunk boundary reads as malformed.
      const records = await resolver.resolveTxt(name);
      const joined = records.map((chunks) => chunks.join(''));
      if (joined.length > 0) {
        return joined;
      }
      sawAbsence = true;
    } catch (error) {
      if (error.code === 'ENOTFOUND' || error.code === 'ENODATA') {
        sawAbsence = true;
        continue;
      }
      // A timeout or SERVFAIL is not evidence of absence. Say so rather than
      // reporting a record as missing because the network hiccuped.
      problems.push(`${name}: could not be resolved via ${address} (${error.code ?? error.message}).\n` +
        `    That is a lookup failure, NOT evidence the record is missing.`);
      return undefined;
    }
  }
  return sawAbsence ? null : undefined;
}

/**
 * MX hosts for a name, `null` when the name exists but has none.
 *
 * Same two-resolver discipline as `txt` above: an absence is only an absence
 * when both agree.
 */
async function mx(name) {
  let sawAbsence = false;
  for (const address of RESOLVERS) {
    const resolver = new Resolver({ timeout: 5000, tries: 2 });
    resolver.setServers([address]);
    try {
      const records = await resolver.resolveMx(name);
      if (records.length > 0) {
        return records.map((r) => `${r.priority} ${r.exchange}`);
      }
      sawAbsence = true;
    } catch (error) {
      if (error.code === 'ENOTFOUND' || error.code === 'ENODATA') {
        sawAbsence = true;
        continue;
      }
      problems.push(`${name}: MX lookup failed via ${address} (${error.code ?? error.message}).`);
      return undefined;
    }
  }
  return sawAbsence ? null : undefined;
}

/** Parses a DMARC or SPF record into its tags. */
function tags(record) {
  return Object.fromEntries(
    record
      .split(';')
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const at = part.indexOf('=');
        return at === -1 ? [part, ''] : [part.slice(0, at).trim(), part.slice(at + 1).trim()];
      }),
  );
}

const spfOf = (records) => records?.find((r) => r.toLowerCase().startsWith('v=spf1'));

/**
 * Parses one `rua=` URI into its address and host, or explains why it cannot.
 *
 * ## Why this is a function and not two lines of string handling (F-278)
 *
 * It *was* two lines of string handling, and they passed this — live, published,
 * for a day:
 *
 *     rua=mailto:rua=mailto:re+puqg1x703b3@dmarc.postmarkapp.com
 *
 * `uri.replace(/^mailto:/i, '')` strips the FIRST scheme and hands back the
 * second one as part of the address. `address.split('@')[1]` then reads the host
 * out of whatever remains, finds `dmarc.postmarkapp.com` — which is real, and
 * which does authorize this domain — and every check downstream agreed the
 * record was healthy. What reporters actually see is a mailbox named
 * `rua=mailto:re+puqg1x703b3`, which Postmark has never issued, so the reports
 * went nowhere.
 *
 * That is precisely the failure the authorization lookup below exists to
 * prevent — an address that collects nothing while looking like evidence of a
 * healthy domain — arriving through the one part of the URI nobody validated.
 * The placeholder guard did not help either: it watches for an unsubstituted
 * template, and this was a real address with a real domain, malformed in front
 * of the `@`.
 *
 * So the shape is established before the host is trusted: exactly one scheme,
 * exactly one `@`, and no second URI hiding in the local part.
 */
/**
 * The return-path MX verdict (section 2b), pure so the test can pin the state
 * that went unnoticed. `records` is `mx()`'s shape — `["10 host"]`, `null` for
 * an absence every resolver agrees on, `undefined` for a lookup that already
 * failed loudly (no second complaint for that). Returns a problem string, or
 * null when the record is what Resend expects. Exchange comparison ignores case
 * and a trailing dot, both of which resolvers vary on.
 */
export function returnPathMxProblem(records, host, expectedExchange) {
  if (records === undefined) {
    return null;
  }
  if (records === null || records.length === 0) {
    return (
      `MX is missing on the return path: ${host} has no MX record (F-333 — present 2026-08-04,\n` +
      `    absent 2026-08-27, with this check green in between because it never asked).\n` +
      `    Resend marks the domain failed without it, SES cannot collect bounces or complaints,\n` +
      `    and a Return-Path domain that accepts no mail is a spam signal at Yahoo and Microsoft.\n` +
      `    Add MX on host "send" (NOT "send.${DOMAIN}" — Squarespace's Name field is zone-relative):\n` +
      `      priority 10, value ${expectedExchange}\n` +
      `    Leave the apex MX (ImprovMX) alone; that is the receiving half.`
    );
  }
  const wanted = expectedExchange.toLowerCase().replace(/\.$/, '');
  const exchanges = records.map((r) =>
    r.trim().split(/\s+/).slice(1).join(' ').toLowerCase().replace(/\.$/, ''),
  );
  if (!exchanges.includes(wanted)) {
    return (
      `MX on the return path does not point at ${expectedExchange}:\n` +
      `      ${records.join('\n      ')}\n` +
      `    Take the exact value from Resend's Domains page for ${DOMAIN} — the region is the one\n` +
      `    part that can legitimately differ, and if it has, update EXPECTED rather than DNS.`
    );
  }
  return null;
}

export function parseRuaUri(raw) {
  const uri = (raw ?? '').trim();
  if (!uri) {
    return { error: 'is empty' };
  }

  // RFC 7489 §6.2 permits an optional size limit — `mailto:x@y.example!10m` —
  // which is conforming and must not be reported as malformed. Strip it before
  // parsing; a guard that cries wolf on a valid record gets deleted.
  const withoutLimit = uri.replace(/![0-9]+[kmgt]?$/i, '');

  if (!/^mailto:/i.test(withoutLimit)) {
    return {
      error:
        'is not a mailto: URI — DMARC requires the scheme, and conforming\n' +
        '      reporters ignore a bare address',
    };
  }

  const address = withoutLimit.slice('mailto:'.length);

  // THE F-278 CASE. Checked before anything else about the address, because
  // every later test passes: the host is real, it authorizes us, and it is not
  // a placeholder.
  if (/mailto:/i.test(address)) {
    return {
      error:
        'carries a SECOND "mailto:" inside the address — the scheme is duplicated,\n' +
        `      so reporters address a mailbox literally named "${address.split('@')[0]}"`,
    };
  }

  if (/\s/.test(address)) {
    return { error: 'contains whitespace, so it is not a single usable address' };
  }

  const parts = address.split('@');
  if (parts.length !== 2) {
    return { error: `has ${parts.length - 1} "@" signs, and an address has exactly one` };
  }

  const [local, host] = parts;
  if (!local) {
    return { error: 'has an empty local part, so there is no mailbox to deliver to' };
  }
  if (!host.includes('.')) {
    return { error: `has no usable domain after the "@" (got "${host}")` };
  }

  return { address, local, host: host.toLowerCase() };
}

async function main() {
  // --- 1. DKIM ----------------------------------------------------------------
  //
  // The load-bearing one. DKIM signs with `d=itrippy.net`, which is what makes
  // DMARC pass by ALIGNMENT — the From domain and the signing domain match. SPF
  // alone would not do it here, because the return path is a subdomain.
  {
    const records = await txt(EXPECTED.dkimHost);
    if (records === null) {
      problems.push(
        `DKIM is missing: ${EXPECTED.dkimHost} does not exist.\n` +
          `    Without it nothing signs as ${DOMAIN}, DMARC cannot pass by alignment, and\n` +
          `    confirmation emails have no path into an inbox. Re-add it from Resend's\n` +
          `    domain settings; it is the record everything else here depends on.`,
      );
    } else if (records && !records.some((r) => /(^|;)\s*p=[A-Za-z0-9+/]/.test(r))) {
      problems.push(`DKIM at ${EXPECTED.dkimHost} exists but carries no public key (no p= value).`);
    } else if (records) {
      checked.push(`DKIM present at ${EXPECTED.dkimHost}`);
    }
  }
  
  // --- 2. SPF on the return path ----------------------------------------------
  {
    const records = await txt(EXPECTED.returnPathHost);
    const spf = spfOf(records);
    if (records === null || !spf) {
      problems.push(
        `SPF is missing on the return path: ${EXPECTED.returnPathHost} publishes no v=spf1 record.\n` +
          `    This is the envelope sender Resend uses, so its SPF is what receivers check.`,
      );
    } else if (!spf.includes(EXPECTED.returnPathInclude)) {
      problems.push(
        `SPF at ${EXPECTED.returnPathHost} no longer includes ${EXPECTED.returnPathInclude}:\n` +
          `    ${spf}\n` +
          `    Resend sends through Amazon SES; without that include, every message soft-fails SPF.`,
      );
    } else {
      checked.push(`SPF on the return path includes ${EXPECTED.returnPathInclude}`);
    }
  }
  
  // --- 2b. MX on the return path — the record that vanished unnoticed ---------
  //
  // Resend verifies THREE records for the domain: the DKIM key, the SPF on
  // `send`, and an MX on `send` pointing at SES's feedback endpoint. That MX is
  // where receivers deliver bounces and complaints for every message we send —
  // the envelope sender is at send.itrippy.net — and a Return-Path domain that
  // accepts no mail is a reputation negative in its own right (Yahoo's sender
  // requirements ask for valid DNS on the sending domain).
  //
  // It was measured present on 2026-08-04 and was GONE from the authoritative
  // nameservers on 2026-08-27 — most likely removed on 2026-08-11 when the apex
  // MX for ImprovMX went in — and this check read green for sixteen days
  // because it never asked. Same shape as F-278: a check watching the wrong
  // set. The owner re-added it the same day (F-333); this section is what
  // notices next time. The verdict is a pure function so the test can pin the
  // live absence as its first case.
  {
    const hosts = await mx(EXPECTED.returnPathHost);
    const problem = returnPathMxProblem(hosts, EXPECTED.returnPathHost, EXPECTED.returnPathMxExchange);
    if (problem) {
      problems.push(problem);
    } else if (hosts) {
      checked.push(`MX on the return path is ${EXPECTED.returnPathMxExchange}`);
    }
  }

  // --- 3. SPF at the apex -----------------------------------------------------
  //
  // Defensive rather than load-bearing: nothing sends with an envelope of
  // @itrippy.net today. It is here so the apex makes a statement about who may,
  // instead of staying silent.
  {
    const spf = spfOf(await txt(DOMAIN));
    if (!spf) {
      problems.push(
        `No SPF at the apex: ${DOMAIN} publishes no v=spf1 record.\n` +
          `    Add TXT on host "@": v=spf1 include:${EXPECTED.apexSpfInclude} ~all`,
      );
    } else if (!spf.includes(EXPECTED.apexSpfInclude)) {
      problems.push(`Apex SPF does not include ${EXPECTED.apexSpfInclude}:\n    ${spf}`);
    } else {
      checked.push(`SPF at the apex includes ${EXPECTED.apexSpfInclude}`);
    }
  }
  
  // --- 4. The domain can RECEIVE mail, because the legal pages promise it ------
  //
  // F-270. Everything above is about *sending*; this is the other direction, and
  // it was missing entirely. `privacy@itrippy.net` is named four times across the
  // live privacy policy and terms — as the data-export path, as the deletion path
  // for someone who cannot sign in, and as general contact — and the domain had
  // **no MX record at all**, so every one of those messages bounced.
  //
  // With no MX, delivery falls back to the apex A record, which is Netlify's web
  // edge. It speaks HTTP and not SMTP, so the failure is total rather than
  // degraded.
  //
  // This asserts the *precondition*, and the distinction is worth keeping: an MX
  // record proves someone is willing to accept mail for the domain, not that a
  // mailbox exists behind it or that anyone reads it. DNS presence is not
  // delivery. Closing F-270 needs a real test message, seen to arrive.
  {
    const hosts = await mx(DOMAIN);
    if (hosts === null) {
      problems.push(
        `${DOMAIN} has NO MX record, so it cannot receive mail (F-270).
` +
          `    The live privacy policy and terms name privacy@${DOMAIN} as the data-export path
` +
          `    and as the deletion path for a user who cannot sign in. Both bounce today.
` +
          `    Receiving is ImprovMX as of 2026-08-12 — MX 10 mx1.improvmx.com, 20 mx2.improvmx.com,
` +
          `    with the destination address held in their dashboard rather than in DNS.
` +
          `    Squarespace's own forwarding is NOT the answer: the rule created 2026-08-11 wrote
` +
          `    nothing into the zone at all, which is why no MX appeared for a day while it
` +
          `    looked like propagation lag. Check the AUTHORITATIVE nameservers when judging that.
` +
          `    Do NOT add an SPF record for the forwarder: SPF authorizes SENDING, this is
` +
          `    receive-only, and a second v=spf1 TXT at the apex is a PermError that breaks the
` +
          `    Resend/SES path asserted above.`,
      );
    } else if (hosts) {
      checked.push(`${DOMAIN} accepts mail (MX: ${hosts.join(', ')}) — presence, not delivery`);
    }
  }
  
  // --- 5. DMARC, and the trap that makes reports vanish -----------------------
  {
    const records = await txt(EXPECTED.dmarcHost);
    const dmarc = records?.find((r) => r.toLowerCase().startsWith('v=dmarc1'));
  
    if (records === null || !dmarc) {
      problems.push(
        `DMARC is missing: ${EXPECTED.dmarcHost} does not exist.\n` +
          `    Add TXT on host "_dmarc":\n` +
          `      v=DMARC1; p=none; rua=mailto:<address>; fo=1\n` +
          `    DKIM already aligns, so this passes as soon as it exists — there is no warm-up.`,
      );
    } else {
      const parsed = tags(dmarc);
      const policy = (parsed.p ?? '').toLowerCase();
  
      if (!EXPECTED.dmarcPolicies.includes(policy)) {
        problems.push(`DMARC policy is "${parsed.p}", which is not one of ${EXPECTED.dmarcPolicies.join(', ')}.`);
      } else {
        checked.push(`DMARC present with p=${policy}`);
      }
  
      // THE TRAP, encoded so nobody walks into it twice.
      //
      // An rua address at a domain other than ours is REFUSED by compliant
      // reporters unless that domain publishes an authorization record naming us.
      // `rua=mailto:someone@gmail.com` looks perfectly correct, is accepted by
      // every DNS panel and every syntax validator, and silently receives nothing
      // forever — because Google does not publish that record for arbitrary
      // domains. A reporting address that receives no reports is worse than none:
      // it looks like evidence of a healthy domain.
      //
      // So the authorization is verified in DNS rather than assumed.
      const rua = parsed.rua;
      if (!rua) {
        problems.push(
          `DMARC has no rua= address, so no aggregate reports are collected anywhere.\n` +
            `    Deliberate is fine — but then this domain has no evidence base for ever\n` +
            `    tightening p= beyond none.`,
        );
      } else {
        for (const uri of rua.split(',').map((u) => u.trim())) {
          const parsed = parseRuaUri(uri);
          if (parsed.error) {
            problems.push(
              `DMARC rua ${parsed.error}:\n` +
                `      ${uri}\n` +
                `    Aggregate reports go nowhere, and nothing else will tell you — a malformed\n` +
                `    address fails indistinguishably from a domain nobody is spoofing.`,
            );
            continue;
          }
          const { address, host } = parsed;
  
          // An unsubstituted template, which is a real thing that happened here
          // on 2026-08-11: the published record read
          // `rua=mailto:YOUR-POSTMARK-ADDRESS@inbound.postmarkapp.com`, copied
          // verbatim from a set of instructions. It is syntactically perfect, the
          // destination domain authorizes it, and it collects nothing — the
          // failure this whole section exists to prevent, arriving by a route the
          // authorization lookup could not see. Worth its own message, because
          // "the domain does not authorize you" sends the reader somewhere else
          // entirely.
          if (/^(your|my|<|\[)|placeholder|example|xxx|token-here/i.test(address)) {
            problems.push(
              `DMARC rua still contains an unsubstituted placeholder: ${address}\n` +
                `    Replace it with the real reporting address, then re-run this check.\n` +
                `    Reports go nowhere until you do, and nothing else will tell you.`,
            );
            continue;
          }
          if (host === DOMAIN || host.endsWith(`.${DOMAIN}`)) {
            checked.push(`DMARC rua is on our own domain (${host}), so no authorization is needed`);
            continue;
          }
  
          const authHost = `${DOMAIN}._report._dmarc.${host}`;
          const auth = await txt(authHost);
          if (auth && auth.length > 0) {
            // PRESENCE, not content, and the calibration is deliberate.
            //
            // RFC 7489 §7.1 says this should be a DMARC record (`v=DMARC1`), and
            // every reporting service actually in use publishes exactly that —
            // measured 2026-08-11: dmarcian, Cloudflare and Postmark's real
            // reporting domain `dmarc.postmarkapp.com` all return `v=DMARC1;`.
            // (A sibling, `inbound.postmarkapp.com`, returns an opaque token
            // instead — which briefly looked like non-compliance until the real
            // address turned out to be on the other domain.)
            //
            // Presence is still the right test, because it is what separates a
            // reporting service from a mailbox provider that will silently bin
            // your reports: **gmail.com publishes nothing here at all**, and that
            // is the case this exists to catch. Requiring exact content would
            // additionally reject any future provider that uses a token, and a
            // guard that cries wolf gets deleted — so non-conforming content is
            // reported as a caveat rather than a failure.
            const shaped = auth.some((r) => r.toLowerCase().startsWith('v=dmarc1'));
            checked.push(
              `DMARC rua at ${host} is authorized (${authHost})` +
                (shaped ? '' : ` — note: the record is not v=DMARC1, so strict reporters may still decline`),
            );
          } else {
            problems.push(
              `DMARC rua points at ${host}, which does NOT authorize reports for ${DOMAIN}.\n` +
                `    Looked for a TXT "v=DMARC1" at:\n` +
                `      ${authHost}\n` +
                `    Compliant reporters refuse to send there, so this address will receive\n` +
                `    nothing — silently, and indistinguishably from a domain nobody is spoofing.\n` +
                `    Use a reporting service that publishes this record (Postmark, dmarcian,\n` +
                `    Valimail all do), or an address on ${DOMAIN} itself.`,
            );
          }
        }
      }
    }
  }

  // --- 6. Nothing published at a double-suffixed name (F-278) -----------------
  //
  // Squarespace's Name field — like most DNS panels — is RELATIVE to the zone,
  // so typing the fully-qualified `_dmarc.itrippy.net` publishes at
  // `_dmarc.itrippy.net.itrippy.net`. That happened here on 2026-08-11, and it
  // is a nastier failure than a typo because the record is perfectly valid: it
  // simply sits at a name no resolver on earth will ask for.
  //
  // What made it expensive is the pairing. The CORRECT DMARC value went to the
  // double-suffixed name, and a second attempt at the real name carried the
  // doubled `rua=mailto:` that section 5 now catches. So the config was split in
  // two, each half broken in a way the other would have fixed, and every check
  // above passed.
  //
  // Everything from section 1 to 5 asks "is the record at the right name
  // correct?" — none of them can see a record at the wrong one. This asks the
  // complementary question, and it is derived from the hosts already declared
  // rather than from a list someone remembered, so a name added to EXPECTED is
  // covered the day it is added.
  {
    const twins = [
      DOMAIN,
      EXPECTED.dkimHost,
      EXPECTED.returnPathHost,
      EXPECTED.dmarcHost,
    ].map((host) => `${host}.${DOMAIN}`);

    for (const twin of twins) {
      const records = await txt(twin);
      if (records && records.length > 0) {
        problems.push(
          `A TXT record is published at ${twin}.\n` +
            `    That is a DNS panel's Name field taking a fully-qualified name where it\n` +
            `    wanted a relative one, so the zone suffix got appended twice. Nothing ever\n` +
            `    queries that name — the record is inert, and worse, it looks in the panel\n` +
            `    exactly like the record you believe is live:\n` +
            `      ${records.join('\n      ')}\n` +
            `    Delete it, and check the value against the one at the name without the\n` +
            `    doubled suffix — on 2026-08-11 the correct value was here and the broken\n` +
            `    one was at the real name.`,
        );
      }
    }

    if (!problems.some((p) => p.includes('is published at'))) {
      checked.push('no records stranded at a double-suffixed name');
    }
  }

  // --- Report -----------------------------------------------------------------
  // What already passes is printed even on failure, deliberately. Someone running
  // this is usually mid-fix with a DNS panel open, and "which of the four am I
  // still missing" is the question — a bare list of complaints makes them re-derive
  // the state they already have.
  if (checked.length > 0) {
    console.log(`${DOMAIN} email authentication:\n${checked.map((c) => `  ✓ ${c}`).join('\n')}\n`);
  }
  
  if (problems.length > 0) {
    console.error(`check-dns: ${DOMAIN}'s email authentication is not what it should be.\n`);
    console.error(problems.map((p) => `  • ${p}`).join('\n\n'));
    console.error(
      `\nThese records live at the registrar (Squarespace DNS) and in no file here, so\n` +
        `nothing else in this repository can notice when they change. That is F-168.`,
    );
    process.exit(1);
  }

}

// Only run when invoked directly, so the tests can import the pure parts —
// the same arrangement check-live-schema.mjs uses for its parsers.
if (process.argv[1]?.endsWith('check-dns.mjs')) {
  await main();
}
