import { readFileSync } from "node:fs";

/**
 * A single parsed cookie from a Netscape-format cookie file.
 */
export interface Cookie {
  domain: string;
  includeSubdomains: boolean;
  path: string;
  secure: boolean;
  expires: number;
  name: string;
  value: string;
}

/**
 * Parse a Netscape HTTP Cookie File (the format exported by browser
 * extensions like "Get cookies.txt") into a list of cookies.
 *
 * The format is tab-separated with 7 fields per line:
 *   domain  includeSubdomains  path  secure  expires  name  value
 *
 * Lines beginning with `#` are comments and ignored, except the
 * `#HttpOnly_` prefix which some exporters use to mark HttpOnly cookies.
 */
export function parseCookieFile(filePath: string): Cookie[] {
  const raw = readFileSync(filePath, "utf8");
  return parseCookieText(raw);
}

export function parseCookieText(raw: string): Cookie[] {
  const cookies: Cookie[] = [];

  for (const line of raw.split(/\r?\n/)) {
    let trimmed = line.trim();
    if (trimmed === "") continue;

    // Preserve HttpOnly cookies (some tools prefix with #HttpOnly_)
    if (trimmed.startsWith("#HttpOnly_")) {
      trimmed = trimmed.slice("#HttpOnly_".length);
    } else if (trimmed.startsWith("#")) {
      continue; // ordinary comment
    }

    const fields = trimmed.split("\t");
    if (fields.length < 7) continue;

    cookies.push({
      domain: fields[0],
      includeSubdomains: fields[1].toUpperCase() === "TRUE",
      path: fields[2],
      secure: fields[3].toUpperCase() === "TRUE",
      expires: Number.parseInt(fields[4], 10) || 0,
      name: fields[5],
      value: fields[6],
    });
  }

  return cookies;
}

/**
 * Build an HTTP `Cookie` header value from parsed cookies, optionally
 * filtering to cookies whose domain matches the given host suffix.
 */
export function toCookieHeader(cookies: Cookie[], domainFilter?: string): string {
  const selected = domainFilter
    ? cookies.filter((c) => {
        const d = c.domain.startsWith(".") ? c.domain.slice(1) : c.domain;
        return domainFilter === d || domainFilter.endsWith("." + d);
      })
    : cookies;

  return selected.map((c) => `${c.name}=${c.value}`).join("; ");
}

/**
 * Extract a single cookie value by name (used to derive the
 * x-amzn-sessionid header from the session-id cookie).
 */
export function getCookieValue(cookies: Cookie[], name: string): string | undefined {
  return cookies.find((c) => c.name === name)?.value;
}
