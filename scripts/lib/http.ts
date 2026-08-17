// Polite HTTP client: timeout, capped exponential backoff on 429/5xx, honors
// Retry-After, jittered, sets a descriptive User-Agent. Keeps request volume
// low and well-behaved against every source.

export function sleep(ms: number): Promise<void> {
	const { promise, resolve } = Promise.withResolvers<void>();
	setTimeout(resolve, ms);
	return promise;
}

const DEFAULT_UA =
	"golf-jp-skill/0.1 (personal tee-time price research; low-volume, non-commercial)";

export interface FetchOptions {
	timeoutMs?: number;
	/** Number of RETRIES after the first attempt (total attempts = retries+1). */
	retries?: number;
	headers?: Record<string, string>;
	/** Cap for exponential backoff, ms. */
	maxBackoffMs?: number;
	/** HTTP method, default GET. */
	method?: string;
	/** Request body, only meaningful with a non-GET method. */
	body?: string;
}

export interface FetchResult {
	status: number;
	ok: boolean;
	body: string;
	headers: Headers;
}

export interface FetchBytesResult {
	status: number;
	ok: boolean;
	bytes: Uint8Array;
	/** Charset parsed from the Content-Type header, lowercased, if present. */
	charset?: string;
	headers: Headers;
}

/** Like politeFetch but returns raw bytes plus the header charset, for pages
 * that are not UTF-8. Response.text() always decodes as UTF-8, so byte-level
 * decoding is required for those. */
export async function politeFetchBytes(url: string, opts: FetchOptions = {}): Promise<FetchBytesResult> {
	const { timeoutMs = 15_000, retries = 3, headers = {}, maxBackoffMs = 8_000, method = "GET", body } = opts;
	let lastErr: unknown;
	for (let attempt = 0; attempt <= retries; attempt++) {
		const ctl = new AbortController();
		const timer = setTimeout(() => ctl.abort(), timeoutMs);
		try {
			const res = await fetch(url, {
				method,
				body,
				headers: { "User-Agent": DEFAULT_UA, "Accept-Language": "ja,en;q=0.8", ...headers },
				signal: ctl.signal,
				redirect: "follow",
			});
			clearTimeout(timer);
			if ((res.status === 429 || res.status >= 500) && attempt < retries) {
				await sleep(backoffMs(res, attempt, maxBackoffMs));
				continue;
			}
			const ct = res.headers.get("content-type") ?? "";
			const charset = ct.match(/charset=([a-z0-9_-]+)/i)?.[1]?.toLowerCase();
			return {
				status: res.status,
				ok: res.ok,
				bytes: new Uint8Array(await res.arrayBuffer()),
				charset,
				headers: res.headers,
			};
		} catch (err) {
			clearTimeout(timer);
			lastErr = err;
			if (attempt < retries) {
				await sleep(Math.min(1000 * 2 ** attempt, maxBackoffMs) + Math.random() * 250);
				continue;
			}
		}
	}
	throw new Error(`fetch failed for ${url}: ${lastErr instanceof Error ? lastErr.message : lastErr}`);
}

/** Fetch text with retry/backoff. Never throws on HTTP status; throws only on
 * network/timeout after exhausting retries. */
export async function politeFetch(url: string, opts: FetchOptions = {}): Promise<FetchResult> {
	const { timeoutMs = 15_000, retries = 3, headers = {}, maxBackoffMs = 8_000, method = "GET", body } = opts;
	let lastErr: unknown;

	for (let attempt = 0; attempt <= retries; attempt++) {
		const ctl = new AbortController();
		const timer = setTimeout(() => ctl.abort(), timeoutMs);
		try {
			const res = await fetch(url, {
				method,
				body,
				headers: { "User-Agent": DEFAULT_UA, "Accept-Language": "ja,en;q=0.8", ...headers },
				signal: ctl.signal,
				redirect: "follow",
			});
			clearTimeout(timer);

			if ((res.status === 429 || res.status >= 500) && attempt < retries) {
				await sleep(backoffMs(res, attempt, maxBackoffMs));
				continue;
			}
			return { status: res.status, ok: res.ok, body: await res.text(), headers: res.headers };
		} catch (err) {
			clearTimeout(timer);
			lastErr = err;
			if (attempt < retries) {
				await sleep(Math.min(1000 * 2 ** attempt, maxBackoffMs) + Math.random() * 250);
				continue;
			}
		}
	}
	throw new Error(`fetch failed for ${url}: ${lastErr instanceof Error ? lastErr.message : lastErr}`);
}

function backoffMs(res: FetchResult | Response, attempt: number, cap: number): number {
	const ra = Number(res.headers.get("retry-after"));
	if (Number.isFinite(ra) && ra > 0) return ra * 1000 + Math.random() * 250;
	return Math.min(1000 * 2 ** attempt, cap) + Math.random() * 250;
}
