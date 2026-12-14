// Asks a running OpenSearch or Elasticsearch whether it accepts a query
// as a query_string query. OpenSearch is the last word on what valid
// syntax is. Elasticsearch reads the same syntax and is checked beside
// it.

// how many queries are sent at a time
const CONCURRENCY = 8

// the index that scripts/start-servers.sh creates, and the text field it
// maps
const INDEX = "lezer-lucene"
const DEFAULT_FIELD = "message"

// the start of the error on a query that Lucene cannot parse, and where
// the message ends. The message repeats the query, which may hold any
// character, so the error is cut after it.
const PARSE_ERROR = /Cannot parse '([\s\S]*)': ([\s\S]*?)(?:\];|$)/
// the error of a query that parsed but could not be built. Its text
// starts with the index's random id, which this leaves out.
const QUERY_ERROR = /failed to create query: ([\s\S]*?)\]; nested:/

export interface Server {
	name: string
	// the variable that holds its address
	env: string
	url: string
}

export interface Verdict {
	valid: boolean
	// why the server refused the query
	reason?: string
}

interface ValidateResponse {
	valid?: boolean
	explanations?: { error?: string }[]
}

export const OPENSEARCH: Server = {
	name: "OpenSearch",
	env: "OPENSEARCH_URL",
	url: process.env.OPENSEARCH_URL ?? "http://127.0.0.1:9200",
}

export const ELASTICSEARCH: Server = {
	name: "Elasticsearch",
	env: "ELASTICSEARCH_URL",
	url: process.env.ELASTICSEARCH_URL ?? "http://127.0.0.1:9201",
}

export const SERVERS = [OPENSEARCH, ELASTICSEARCH]

// askServer asks the server to validate the query and gives its verdict.
// Any answer but a verdict throws, because then the verdict is unknown.
export async function askServer(url: string, query: string): Promise<Verdict> {
	const response = await fetch(`${url}/${INDEX}/_validate/query?explain=true`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			query: { query_string: { query: query, default_field: DEFAULT_FIELD } },
		}),
	})
	const body = await response.text()
	const answer = JSON.parse(body) as ValidateResponse

	if (!response.ok || answer.valid === undefined) {
		throw new Error(
			`unexpected answer ${String(response.status)} for ${JSON.stringify(query)}: ${body}`,
		)
	}

	if (answer.valid) {
		return { valid: true }
	}

	return { valid: false, reason: reasonOf(answer.explanations?.[0]?.error) }
}

// askAll asks the server about every query, a few at a time, and keeps
// their order
export async function askAll(
	url: string,
	queries: string[],
): Promise<Verdict[]> {
	const verdicts: Verdict[] = []
	let next = 0

	async function worker() {
		while (next < queries.length) {
			const index = next
			next++

			verdicts[index] = await askServer(url, queries[index] ?? "")
		}
	}

	await Promise.all(Array.from({ length: CONCURRENCY }, worker))

	return verdicts
}

export interface ServerInfo {
	// opensearch, or nothing for Elasticsearch
	distribution?: string
	version: string
	lucene: string
}

// serverInfo gives the release the server runs and the Lucene it holds
export async function serverInfo(url: string): Promise<ServerInfo> {
	const response = await fetch(url)
	const info = (await response.json()) as {
		version?: {
			distribution?: string
			number?: string
			lucene_version?: string
		}
	}

	if (!info.version?.number || !info.version.lucene_version) {
		throw new Error(`${url} did not report a version`)
	}

	return {
		distribution: info.version.distribution,
		version: info.version.number,
		lucene: info.version.lucene_version,
	}
}

// reasonOf cuts the error down to the first line of what Lucene said, or
// keeps that line of the whole error when Lucene said nothing. The lines
// after it list the tokens Lucene expected, which is long.
function reasonOf(error: string | undefined): string {
	const text = error?.trim() ?? "no reason given"
	const reason =
		PARSE_ERROR.exec(text)?.[2] ?? QUERY_ERROR.exec(text)?.[1] ?? text

	return (reason.split("\n")[0] ?? "").trim()
}
