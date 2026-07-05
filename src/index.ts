#!/usr/bin/env node
import { Command } from "commander";
import { ImdbClient, ImdbError } from "./client.js";
import { loadCookies } from "./config.js";

const program = new Command();

program
  .name("imdb")
  .description(
    "Cookie-authenticated IMDb CLI: search titles and manage your watchlist, " +
      "watched status, and ratings from the terminal.",
  )
  .version("0.1.0")
  .option(
    "-c, --cookies <path>",
    "path to a Netscape-format cookie file for imdb.com",
  )
  .option("--json", "output raw JSON instead of formatted text", false);

/** Shared helper: build a client from resolved cookies. */
function makeClient(): ImdbClient {
  const opts = program.opts<{ cookies?: string }>();
  return new ImdbClient(loadCookies(opts.cookies));
}

/** Print either JSON or a formatted line depending on the global --json flag. */
function output(formatted: string, json: unknown): void {
  if (program.opts<{ json?: boolean }>().json) {
    console.log(JSON.stringify(json, null, 2));
  } else {
    console.log(formatted);
  }
}

function fail(err: unknown): never {
  const msg = err instanceof Error ? err.message : String(err);
  const code = err instanceof ImdbError ? err.code : undefined;
  console.error(`error: ${msg}`);
  process.exit(code === "FORBIDDEN" ? 2 : 1);
}

program
  .command("search")
  .description("search IMDb for titles/names (no login required)")
  .argument("<query...>", "search terms")
  .option("-n, --limit <n>", "max results to show", "10")
  .action(async (query: string[], cmdOpts: { limit: string }) => {
    try {
      // Search does not require cookies; construct a client with an empty jar.
      const client = new ImdbClient([]);
      const results = await client.search(query.join(" "));
      const limit = Number.parseInt(cmdOpts.limit, 10) || 10;
      const limited = results.slice(0, limit);
      output(
        limited
          .map((r) => {
            const yr = r.year ? ` (${r.year})` : "";
            const type = r.type ? ` [${r.type}]` : "";
            return `${r.id}  ${r.title}${yr}${type}`;
          })
          .join("\n") || "No results.",
        limited,
      );
    } catch (err) {
      fail(err);
    }
  });

program
  .command("watchlist")
  .description("add or remove a title from your watchlist")
  .argument("<action>", "add | remove")
  .argument("<titleId>", "IMDb title id, e.g. tt0211915")
  .action(async (action: string, titleId: string) => {
    try {
      const client = makeClient();
      if (action === "add") {
        const itemId = await client.addToWatchlist(titleId);
        output(`Added ${titleId} to watchlist (item ${itemId}).`, { itemId });
      } else if (action === "remove") {
        const itemId = await client.removeFromWatchlist(titleId);
        output(`Removed ${titleId} from watchlist.`, { itemId });
      } else {
        throw new ImdbError(`Unknown action '${action}'. Use add or remove.`);
      }
    } catch (err) {
      fail(err);
    }
  });

program
  .command("watched")
  .description("mark or unmark a title as watched")
  .argument("<action>", "add | remove")
  .argument("<titleId>", "IMDb title id, e.g. tt0211915")
  .action(async (action: string, titleId: string) => {
    try {
      const client = makeClient();
      if (action === "add") {
        const msg = await client.markWatched(titleId);
        output(`${titleId}: ${msg}`, { success: true, message: msg });
      } else if (action === "remove") {
        const msg = await client.unmarkWatched(titleId);
        output(`${titleId}: ${msg}`, { success: true, message: msg });
      } else {
        throw new ImdbError(`Unknown action '${action}'. Use add or remove.`);
      }
    } catch (err) {
      fail(err);
    }
  });

program
  .command("rate")
  .description("rate a title 1-10, or delete your rating")
  .argument("<titleId>", "IMDb title id, e.g. tt0211915")
  .argument("[rating]", "integer 1-10; omit with --delete to remove")
  .option("-d, --delete", "delete the existing rating", false)
  .action(async (titleId: string, rating: string | undefined, cmdOpts: { delete: boolean }) => {
    try {
      const client = makeClient();
      if (cmdOpts.delete) {
        await client.deleteRating(titleId);
        output(`Deleted rating for ${titleId}.`, { deleted: true });
        return;
      }
      if (rating === undefined) {
        throw new ImdbError("Provide a rating 1-10, or use --delete.");
      }
      const value = await client.rate(titleId, Number.parseInt(rating, 10));
      output(`Rated ${titleId}: ${value}/10 (also marks it watched).`, { rating: value });
    } catch (err) {
      fail(err);
    }
  });

program.parseAsync(process.argv).catch(fail);
