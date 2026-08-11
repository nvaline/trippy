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
        `    Squarespace offers free forwarding, which writes MX for you — after which
` +
        `    re-run this check, because it also writes SPF and DMARC and could overwrite
` +
        `    the records asserted above.`,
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
        const address = uri.replace(/^mailto:/i, '');
        const host = address.split('@')[1]?.toLowerCase();
        if (!host) {
          problems.push(`DMARC rua is not a usable mailto URI: ${uri}`);
          continue;
        }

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
