import os from 'node:os';
import { LEGACY_SESSION_COOKIE_NAME, SESSION_COOKIE_NAME, type ScrubCounts } from '../types.js';

/** Optional context passed to scrubSensitiveText to redact known runtime values. */
export interface ScrubOptions {
  readonly extraSecrets?: readonly string[];
  readonly hostnames?: readonly string[];
  readonly usernames?: readonly string[];
}

/** Result of scrubbing a text block along with per-category redaction counts. */
export interface ScrubResult {
  readonly text: string;
  readonly counts: ScrubCounts;
}

const SKIP_IDENTIFIERS = new Set([
  'localhost',
  'linux',
  'darwin',
  'win32',
  'ubuntu',
  'arch',
  'fedora',
  'debian',
  'omarchy',
  'root',
  'node',
  'user',
  'app',
]);

const URL_CRED_RE =
  /\b(?:https?|wss?|ftp|postgres|postgresql|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|sqlite):\/\/[^\s:@/"']+:[^\s@/"']+@[^\s"']+/gi;
const WEBHOOK_URL_RE = /https?:\/\/[^\s/"']+\/[^\s"']*webhooks?\/[^\s"']+/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\b/g;
const AUTH_SCHEME_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi;
const HEADER_SECRET_RE =
  /(["']?)\b(Authorization|Cookie|Set-Cookie)\b\1\s*:\s*("[^"\r\n]*"|'[^'\r\n]*'|[^\r\n]+)/gi;
const SESSION_COOKIE_RE = new RegExp(
  `\\b(${escapeRegex(SESSION_COOKIE_NAME)}|${escapeRegex(LEGACY_SESSION_COOKIE_NAME)})=[A-Za-z0-9._~+/=%-]+`,
  'gi',
);
const LABELED_SECRET_RE =
  /(["']?)\b([A-Za-z0-9_-]*(?:secret|token|password|passwd|api[-_]?key|apikey|private[-_]?key|invite[-_]?token|bootstrap[-_]?token)[A-Za-z0-9_-]*)\b\1\s*([=:])\s*("[^"\r\n]*"|'[^'\r\n]*'|[^\s,;]+)/gi;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const HOME_LINUX_RE = /\/home\/[A-Za-z0-9._-]+/gi;
const HOME_MAC_RE = /\/Users\/[A-Za-z0-9._-]+/gi;
const HOME_WIN_RE = /C:\\Users\\[A-Za-z0-9._-]+/gi;
const MAC_ADDR_RE = /\b(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}\b/g;
const IPV4_RE = /\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b/g;
const IPV6_RE =
  /(?:^|[\s[(=,"'])((?:(?:[0-9A-Fa-f]{1,4}:){7}[0-9A-Fa-f]{1,4}|(?:[0-9A-Fa-f]{1,4}:){1,7}:|(?:[0-9A-Fa-f]{1,4}:){1,6}:[0-9A-Fa-f]{1,4}|(?:[0-9A-Fa-f]{1,4}:){1,5}(?::[0-9A-Fa-f]{1,4}){1,2}|(?:[0-9A-Fa-f]{1,4}:){1,4}(?::[0-9A-Fa-f]{1,4}){1,3}|(?:[0-9A-Fa-f]{1,4}:){1,3}(?::[0-9A-Fa-f]{1,4}){1,4}|(?:[0-9A-Fa-f]{1,4}:){1,2}(?::[0-9A-Fa-f]{1,4}){1,5}|[0-9A-Fa-f]{1,4}:(?::[0-9A-Fa-f]{1,4}){1,6}|:(?::[0-9A-Fa-f]{1,4}){1,7}|::)(?:%[0-9A-Za-z._-]+)?(?:\/\d{1,3})?)(?=$|[\s\]),;"'])/g;
const SERIAL_RE = /\b(serial(?:_number)?|machine[-_]?id|usb[-_]?serial|edid)\s*([=:])\s*([A-Za-z0-9._-]{6,})/gi;

interface CachedDefaultMatchers {
  readonly hostKeys: ReadonlySet<string>;
  readonly hostRegexes: readonly RegExp[];
  readonly userKeys: ReadonlySet<string>;
  readonly userRegexes: readonly RegExp[];
}

let cachedDefaultMatchers: CachedDefaultMatchers | null = null;

/**
 * Redacts secrets, credentials, emails, home paths, IPs, MACs, serials, and hostnames.
 * Returns both the scrubbed string and per-category redaction counts.
 */
export function scrubSensitiveTextWithCounts(
  input: string,
  options: ScrubOptions = {},
): ScrubResult {
  const counts: ScrubCounts = {
    secrets: 0,
    emails: 0,
    ips: 0,
    macs: 0,
    paths: 0,
    hostnames: 0,
    serials: 0,
  };

  if (input.length === 0) {
    return { text: input, counts };
  }

  let output = input;

  // 1. Explicit runtime secrets first (e.g. INVITE_BOOTSTRAP_TOKEN)
  if (options.extraSecrets) {
    for (const secret of options.extraSecrets) {
      if (secret.length < 4) continue;
      const re = new RegExp(escapeRegex(secret), 'gi');
      output = output.replace(re, () => {
        counts.secrets += 1;
        return '[REDACTED_SECRET]';
      });
    }
  }

  output = output.replace(URL_CRED_RE, () => {
    counts.secrets += 1;
    return '[REDACTED_URL]';
  });

  output = output.replace(WEBHOOK_URL_RE, () => {
    counts.secrets += 1;
    return '[REDACTED_WEBHOOK]';
  });

  output = output.replace(JWT_RE, () => {
    counts.secrets += 1;
    return '[REDACTED_JWT]';
  });

  output = output.replace(HEADER_SECRET_RE, (_m, quote: string, headerName: string) => {
    counts.secrets += 1;
    return `${quote}${headerName}${quote}: [REDACTED_SECRET]`;
  });

  output = output.replace(AUTH_SCHEME_RE, (_m, scheme: string) => {
    counts.secrets += 1;
    return `${scheme} [REDACTED_SECRET]`;
  });

  output = output.replace(SESSION_COOKIE_RE, (_m, cookieName: string) => {
    counts.secrets += 1;
    return `${cookieName}=[REDACTED_SECRET]`;
  });

  output = output.replace(
    LABELED_SECRET_RE,
    (_m, quote: string, key: string, sep: string) => {
      counts.secrets += 1;
      return `${quote}${key}${quote}${sep}[REDACTED_SECRET]`;
    },
  );

  output = output.replace(EMAIL_RE, () => {
    counts.emails += 1;
    return '[REDACTED_EMAIL]';
  });

  output = output.replace(HOME_LINUX_RE, () => {
    counts.paths += 1;
    return '/home/[REDACTED_USER]';
  });

  output = output.replace(HOME_MAC_RE, () => {
    counts.paths += 1;
    return '/Users/[REDACTED_USER]';
  });

  output = output.replace(HOME_WIN_RE, () => {
    counts.paths += 1;
    return 'C:\\Users\\[REDACTED_USER]';
  });

  output = output.replace(MAC_ADDR_RE, () => {
    counts.macs += 1;
    return '[REDACTED_MAC]';
  });

  output = output.replace(IPV4_RE, () => {
    counts.ips += 1;
    return '[REDACTED_IP]';
  });

  output = output.replace(IPV6_RE, (full, addr: string) => {
    counts.ips += 1;
    return full.replace(addr, '[REDACTED_IP]');
  });

  output = output.replace(SERIAL_RE, (_m, label: string, sep: string) => {
    counts.serials += 1;
    return `${label}${sep}[REDACTED_SERIAL]`;
  });

  const defaults = getCachedDefaultMatchers();
  for (const re of defaults.hostRegexes) {
    re.lastIndex = 0;
    output = output.replace(re, () => {
      counts.hostnames += 1;
      return '[REDACTED_HOST]';
    });
  }

  for (const host of filterIdentifiers(options.hostnames ?? [])) {
    if (defaults.hostKeys.has(host.toLowerCase())) continue;
    const re = new RegExp(`\\b${escapeRegex(host)}\\b`, 'gi');
    output = output.replace(re, () => {
      counts.hostnames += 1;
      return '[REDACTED_HOST]';
    });
  }

  for (const re of defaults.userRegexes) {
    re.lastIndex = 0;
    output = output.replace(re, () => {
      counts.paths += 1;
      return '[REDACTED_USER]';
    });
  }

  for (const user of filterIdentifiers(options.usernames ?? [])) {
    if (defaults.userKeys.has(user.toLowerCase())) continue;
    const re = new RegExp(`\\b${escapeRegex(user)}\\b`, 'gi');
    output = output.replace(re, () => {
      counts.paths += 1;
      return '[REDACTED_USER]';
    });
  }

  return { text: output, counts };
}

/** Convenience wrapper returning only the privacy-scrubbed text. */
export function scrubSensitiveText(
  input: string,
  options: ScrubOptions = {},
): string {
  return scrubSensitiveTextWithCounts(input, options).text;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getCachedDefaultMatchers(): CachedDefaultMatchers {
  if (cachedDefaultMatchers) {
    return cachedDefaultMatchers;
  }

  const rawHosts: string[] = [];
  const rawUsers: string[] = [];

  try {
    rawHosts.push(os.hostname());
  } catch {
    // Ignore OS lookup errors in restricted environments.
  }

  try {
    rawUsers.push(os.userInfo().username);
  } catch {
    // Ignore OS lookup errors in restricted environments.
  }

  const hosts = filterIdentifiers(rawHosts);
  const users = filterIdentifiers(rawUsers);

  cachedDefaultMatchers = {
    hostKeys: new Set(hosts.map((h) => h.toLowerCase())),
    hostRegexes: hosts.map((h) => new RegExp(`\\b${escapeRegex(h)}\\b`, 'gi')),
    userKeys: new Set(users.map((u) => u.toLowerCase())),
    userRegexes: users.map((u) => new RegExp(`\\b${escapeRegex(u)}\\b`, 'gi')),
  };
  return cachedDefaultMatchers;
}

function filterIdentifiers(values: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const raw of values) {
    const trimmed = raw.trim();
    if (trimmed.length >= 3 && !SKIP_IDENTIFIERS.has(trimmed.toLowerCase())) {
      unique.add(trimmed);
    }
  }
  return [...unique];
}
