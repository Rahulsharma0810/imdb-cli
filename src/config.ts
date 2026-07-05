import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { Cookie, parseCookieFile } from "./cookies.js";

/**
 * Resolve the cookie file path from (in priority order):
 *   1. explicit --cookies flag
 *   2. IMDB_COOKIES environment variable
 *   3. ~/.config/imdb-cli/cookies.txt
 *   4. ./www.imdb.com_cookies.txt in the current directory
 */
export function resolveCookiePath(explicit?: string): string {
  const candidates = [
    explicit,
    process.env.IMDB_COOKIES,
    join(homedir(), ".config", "imdb-cli", "cookies.txt"),
    resolve(process.cwd(), "www.imdb.com_cookies.txt"),
  ].filter((p): p is string => typeof p === "string" && p.length > 0);

  for (const c of candidates) {
    if (existsSync(c)) return c;
  }

  throw new Error(
    "No cookie file found. Provide one with --cookies <path>, set IMDB_COOKIES, " +
      "or place it at ~/.config/imdb-cli/cookies.txt.\n" +
      "Export cookies for imdb.com from a logged-in browser in Netscape format.",
  );
}

export function loadCookies(explicit?: string): Cookie[] {
  const path = resolveCookiePath(explicit);
  const cookies = parseCookieFile(path);
  if (cookies.length === 0) {
    throw new Error(`Cookie file at ${path} contained no valid cookies.`);
  }
  return cookies;
}
