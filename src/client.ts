import { Cookie, getCookieValue, toCookieHeader } from "./cookies.js";

const SEARCH_BASE = "https://v3.sg.media-imdb.com/suggestion/x";
const GRAPHQL_ENDPOINT = "https://api.graphql.imdb.com/";

/**
 * A single search suggestion result.
 */
export interface SearchResult {
  id: string;
  title: string;
  type?: string;
  year?: number;
  stars?: string;
  rank?: number;
}

/**
 * Raw shape of an entry in the suggestion API `.d[]` array.
 */
interface RawSuggestion {
  id: string;
  l: string;
  q?: string;
  qid?: string;
  y?: number;
  s?: string;
  rank?: number;
}

export class ImdbError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
    this.name = "ImdbError";
  }
}

/**
 * Client for IMDb's public search API and authenticated GraphQL API.
 *
 * Search requires no authentication. All mutations (watchlist, watched,
 * rating) are authenticated purely via the browser cookies supplied at
 * construction time — there is no Authorization header.
 */
export class ImdbClient {
  private readonly cookieHeader: string;
  private readonly sessionId: string | undefined;

  constructor(cookies: Cookie[]) {
    this.cookieHeader = toCookieHeader(cookies, "imdb.com");
    this.sessionId = getCookieValue(cookies, "session-id");
  }

  /**
   * Search titles/names via the public suggestion endpoint. No auth needed.
   */
  async search(query: string): Promise<SearchResult[]> {
    const url = `${SEARCH_BASE}/${encodeURIComponent(query)}.json?includeVideos=0`;
    const res = await fetch(url, {
      headers: { "User-Agent": "imdb-cli", accept: "application/json" },
    });
    if (!res.ok) {
      throw new ImdbError(`Search failed: HTTP ${res.status}`);
    }
    const body = (await res.json()) as { d?: RawSuggestion[] };
    return (body.d ?? []).map((r) => ({
      id: r.id,
      title: r.l,
      type: r.q,
      year: r.y,
      stars: r.s,
      rank: r.rank,
    }));
  }

  /**
   * Execute a GraphQL mutation against the authenticated IMDb API.
   */
  private async graphql<T>(
    operationName: string,
    query: string,
    variables: Record<string, unknown>,
  ): Promise<T> {
    if (!this.cookieHeader) {
      throw new ImdbError("No IMDb cookies supplied; cannot authenticate.");
    }

    const res = await fetch(GRAPHQL_ENDPOINT, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/graphql+json, application/json",
        origin: "https://www.imdb.com",
        referer: "https://www.imdb.com/",
        "x-imdb-client-name": "imdb-web-next-localized",
        ...(this.sessionId ? { "x-amzn-sessionid": this.sessionId } : {}),
        cookie: this.cookieHeader,
      },
      body: JSON.stringify({ operationName, query, variables }),
    });

    const json = (await res.json()) as {
      data?: T;
      errors?: Array<{ message: string; extensions?: { code?: string } }>;
    };

    if (json.errors && json.errors.length > 0) {
      const err = json.errors[0];
      const code = err.extensions?.code;
      if (code === "FORBIDDEN") {
        throw new ImdbError(
          "Authentication failed (FORBIDDEN). Your session-token cookie has likely " +
            "rotated/expired — re-export cookies from a logged-in browser.",
          code,
        );
      }
      throw new ImdbError(err.message, code);
    }

    if (!json.data) {
      throw new ImdbError("Empty response from IMDb GraphQL API.");
    }
    return json.data;
  }

  /** Add a title to the user's Watchlist. Returns the created list item id. */
  async addToWatchlist(titleId: string): Promise<string> {
    const data = await this.graphql<{
      addItemToPredefinedList: { modifiedItem: { itemId: string } };
    }>(
      "AddIdToWatchlist",
      "mutation AddIdToWatchlist($id: ID!) { addItemToPredefinedList(input: {classType: WATCH_LIST, item: {itemElementId: $id}}) { modifiedItem { itemId } } }",
      { id: titleId },
    );
    return data.addItemToPredefinedList.modifiedItem.itemId;
  }

  /** Remove a title from the user's Watchlist. */
  async removeFromWatchlist(titleId: string): Promise<string> {
    const data = await this.graphql<{
      removeElementFromPredefinedList: { modifiedItem: { itemId: string } };
    }>(
      "RemoveIdFromWatchlist",
      "mutation RemoveIdFromWatchlist($id: ID!) { removeElementFromPredefinedList(input: {classType: WATCH_LIST, itemElementId: $id}) { modifiedItem { itemId } } }",
      { id: titleId },
    );
    return data.removeElementFromPredefinedList.modifiedItem.itemId;
  }

  /** Rate a title 1-10. Note: rating a title also auto-marks it watched. */
  async rate(titleId: string, rating: number): Promise<number> {
    if (!Number.isInteger(rating) || rating < 1 || rating > 10) {
      throw new ImdbError("Rating must be an integer between 1 and 10.");
    }
    const data = await this.graphql<{ rateTitle: { rating: { value: number } } }>(
      "UpdateTitleRating",
      "mutation UpdateTitleRating($rating: Int!, $titleId: ID!) { rateTitle(input: {rating: $rating, titleId: $titleId}) { rating { value } } }",
      { rating, titleId },
    );
    return data.rateTitle.rating.value;
  }

  /** Delete the user's rating for a title. */
  async deleteRating(titleId: string): Promise<void> {
    await this.graphql(
      "DeleteTitleRating",
      "mutation DeleteTitleRating($titleId: ID!) { deleteTitleRating(input: {titleId: $titleId}) { date } }",
      { titleId },
    );
  }

  /** Mark a title as watched. */
  async markWatched(titleId: string): Promise<string> {
    const data = await this.graphql<{
      addWatchedTitle: { success: boolean; message?: { value: string } };
    }>(
      "AddWatchedTitle",
      "mutation AddWatchedTitle($titleId: ID!) { addWatchedTitle(titleId: $titleId) { success message { value } } }",
      { titleId },
    );
    if (!data.addWatchedTitle.success) {
      throw new ImdbError("IMDb reported failure marking title as watched.");
    }
    return data.addWatchedTitle.message?.value ?? "Marked as watched.";
  }

  /**
   * Remove watched status. Note: if a rating exists it re-derives watched
   * state, so call deleteRating first for a truly un-watched title.
   */
  async unmarkWatched(titleId: string): Promise<string> {
    const data = await this.graphql<{
      removeWatchedTitle: { success: boolean; message?: { value: string } };
    }>(
      "RemoveWatchedTitle",
      "mutation RemoveWatchedTitle($titleId: ID!) { removeWatchedTitle(titleId: $titleId) { success message { value } } }",
      { titleId },
    );
    return data.removeWatchedTitle.message?.value ?? "Removed watched status.";
  }
}
