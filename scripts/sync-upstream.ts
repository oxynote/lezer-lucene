// Rewrites upstream/ from an OpenSearch release, and checks it against an
// Elasticsearch release:
//
//   pnpm sync-upstream 3.10.1 9.6.0
//
// It reads the token rules from the query parser of the Lucene that the
// OpenSearch release holds. It takes queries from the tests and the docs
// of that parser, and from the query string tests and docs of OpenSearch.
// Every query is then sent to a running OpenSearch and a running
// Elasticsearch of the given releases, which say whether they accept it.
// The tests in this repository hold the grammar to that record.
//
// The queries of this repository's own tests are sent too. Their answers
// go to test/answers.json, so upstream/ holds only what comes from the
// upstream sources.

import { execFileSync } from "node:child_process"
import {
	existsSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { stringArguments } from "./java-source.ts"
import { askAll, ELASTICSEARCH, OPENSEARCH, serverInfo } from "./servers.ts"
import { caseFiles, caseQueries, invalidCases } from "../src/test-helpers.ts"

const LUCENE_REPOSITORY = "https://github.com/apache/lucene.git"
const OPENSEARCH_REPOSITORY =
	"https://github.com/opensearch-project/OpenSearch.git"
const DOCS_REPOSITORY =
	"https://github.com/opensearch-project/documentation-website.git"

const PARSER_DIR =
	"lucene/queryparser/src/java/org/apache/lucene/queryparser/classic"
const PARSER_FILE = `${PARSER_DIR}/QueryParser.jj`
const PARSER_DOCS_FILE = `${PARSER_DIR}/package-info.java`
const PARSER_TEST_DIRS = [
	"lucene/queryparser/src/test/org/apache/lucene/queryparser/classic",
	"lucene/queryparser/src/test/org/apache/lucene/queryparser/util",
]
const OPENSEARCH_TEST_FILES = [
	"server/src/test/java/org/opensearch/index/query/QueryStringQueryBuilderTests.java",
	"server/src/internalClusterTest/java/org/opensearch/search/query/QueryStringIT.java",
]
const DOCS_FILE = "_query-dsl/full-text/query-string.md"

const ROOT = join(import.meta.dirname, "..")
const UPSTREAM_DIR = join(ROOT, "upstream")
const SOURCES_FILE = join(UPSTREAM_DIR, "sources.json")

// a longer string in a test is data, not a query worth keeping
const MAX_QUERY_LENGTH = 2000

// the test helpers of Lucene's query parser that take query text
const PARSER_TEST_CALLS = [
	"assertQueryEquals",
	"assertQueryEqualsDOA",
	"assertWildcardQueryEquals",
	"assertStopQueryEquals",
	"assertParseException",
	"assertMatchNoDocsQuery",
	"assertEscapedQueryEquals",
	"getQuery",
	"parse",
]

// the calls of OpenSearch's tests that take query text
const OPENSEARCH_TEST_CALLS = ["queryStringQuery", "QueryStringQueryBuilder"]

const HTML_ENTITIES: Record<string, string | undefined> = {
	"&lt;": "<",
	"&gt;": ">",
	"&quot;": '"',
	"&amp;": "&",
}

interface Candidate {
	query: string
	source: string
}

// the releases and the docs commit the record was read from
interface Sources {
	opensearch: string
	lucene: string
	opensearchDocs: string
	elasticsearch: string
}

const [opensearchVersion, elasticsearchVersion] = process.argv.slice(2)
if (!opensearchVersion || !elasticsearchVersion) {
	throw new Error(
		"usage: pnpm sync-upstream <opensearch-version> <elasticsearch-version>, for example 3.10.1 9.6.0",
	)
}

const opensearch = await serverInfo(OPENSEARCH.url)
if (opensearch.distribution !== "opensearch") {
	throw new Error(`${OPENSEARCH.url} does not run OpenSearch`)
}

if (opensearch.version !== opensearchVersion) {
	throw new Error(
		`the OpenSearch at ${OPENSEARCH.env} runs ${opensearch.version}, not ${opensearchVersion}. Start that release first.`,
	)
}

const elasticsearch = await serverInfo(ELASTICSEARCH.url)
if (elasticsearch.distribution !== undefined) {
	throw new Error(`${ELASTICSEARCH.url} does not run Elasticsearch`)
}

if (elasticsearch.version !== elasticsearchVersion) {
	throw new Error(
		`the Elasticsearch at ${ELASTICSEARCH.env} runs ${elasticsearch.version}, not ${elasticsearchVersion}. Start that release first.`,
	)
}

const sources: Sources = {
	opensearch: opensearchVersion,
	lucene: opensearch.lucene,
	opensearchDocs: docsCommit(opensearchVersion),
	elasticsearch: elasticsearchVersion,
}
const checkouts = mkdtempSync(join(tmpdir(), "lezer-lucene-"))

try {
	const lucene = checkOut(
		checkouts,
		"lucene",
		LUCENE_REPOSITORY,
		`refs/tags/releases/lucene/${sources.lucene}`,
		[PARSER_DIR, ...PARSER_TEST_DIRS],
	)
	const server = checkOut(
		checkouts,
		"opensearch",
		OPENSEARCH_REPOSITORY,
		`refs/tags/${sources.opensearch}`,
		OPENSEARCH_TEST_FILES.map((file) => file.slice(0, file.lastIndexOf("/"))),
	)
	const docs = checkOut(
		checkouts,
		"docs",
		DOCS_REPOSITORY,
		sources.opensearchDocs,
		[DOCS_FILE.slice(0, DOCS_FILE.lastIndexOf("/"))],
	)

	// everything is read and asked before the first file is written. So a
	// sync that fails halfway leaves the old record whole, and never mixes
	// two releases.
	const tokens = collectTokens(readFileSync(join(lucene, PARSER_FILE), "utf8"))
	const upstream = await withAnswers(
		"upstream",
		collectQueries(lucene, server, docs),
	)
	const own = await withAnswers("own tests", collectOwnQueries())

	writeFileSync(SOURCES_FILE, json(sources))
	writeFileSync(join(UPSTREAM_DIR, "tokens.json"), json(tokens))
	writeFileSync(join(UPSTREAM_DIR, "queries.json"), upstream)
	writeFileSync(join(ROOT, "test", "answers.json"), own)
} finally {
	rmSync(checkouts, { recursive: true, force: true })
}

// docsCommit gives the commit of the docs to read. The docs of a release
// keep changing on its branch, so the commit read last is kept while the
// release stays the same. That way a sync of the recorded releases
// changes nothing.
function docsCommit(version: string): string {
	if (existsSync(SOURCES_FILE)) {
		const recorded = JSON.parse(readFileSync(SOURCES_FILE, "utf8")) as Sources
		if (recorded.opensearch === version) {
			return recorded.opensearchDocs
		}
	}

	const branch = version.split(".").slice(0, 2).join(".")
	const head = execFileSync(
		"git",
		["ls-remote", DOCS_REPOSITORY, `refs/heads/${branch}`],
		{ encoding: "utf8" },
	).split("\t")[0]

	if (!head) {
		throw new Error(`the OpenSearch docs have no branch ${branch}`)
	}

	return head
}

// checkOut fetches the directories of one commit of a repository into a
// new directory, and gives its path
function checkOut(
	parent: string,
	name: string,
	repository: string,
	ref: string,
	directories: string[],
): string {
	const dir = join(parent, name)
	const git = (...args: string[]) =>
		execFileSync("git", ["-C", dir, ...args], { stdio: "ignore" })

	execFileSync("git", ["init", "--quiet", dir])
	git("remote", "add", "origin", repository)
	git("sparse-checkout", "set", ...directories)
	git("fetch", "--quiet", "--depth", "1", "--filter=blob:none", "origin", ref)
	git("checkout", "--quiet", "FETCH_HEAD")

	return dir
}

// withAnswers asks both servers about each query and gives the file text
// that holds the queries with the answers
async function withAnswers(
	label: string,
	candidates: Candidate[],
): Promise<string> {
	const queries = candidates.map((c) => c.query)
	const opensearchAnswers = await askAll(OPENSEARCH.url, queries)
	const elasticsearchAnswers = await askAll(ELASTICSEARCH.url, queries)
	const lines = candidates.map((candidate, index) => {
		const answer = opensearchAnswers[index]

		return JSON.stringify({
			...candidate,
			opensearch: answer?.valid,
			reason: answer?.reason,
			elasticsearch: elasticsearchAnswers[index]?.valid,
		})
	})
	const valid = opensearchAnswers.filter((a) => a.valid).length
	const differing = opensearchAnswers.filter(
		(a, index) => a.valid !== elasticsearchAnswers[index]?.valid,
	).length

	console.log(
		`${label}: ${String(candidates.length)} queries, ${String(valid)} valid and ${String(candidates.length - valid)} invalid in OpenSearch, ${String(differing)} judged otherwise by Elasticsearch`,
	)

	// one query a line, so a change reads well in a diff
	return `[\n${lines.join(",\n")}\n]\n`
}

// collectTokens reads the token rules out of QueryParser.jj: the text of
// every token it spells out, the characters it skips, and the characters
// a term cannot start with
function collectTokens(grammar: string) {
	const literals: Record<string, string[]> = {}

	for (const match of grammar.matchAll(
		/<(\w+):\s*\(?((?:\s*"(?:[^"\\]|\\.)*"\s*\|?)+)\)?\s*>/g,
	)) {
		literals[match[1] ?? ""] = stringLiterals(match[2] ?? "")
	}

	const whitespace = /<#_WHITESPACE:([^>]*)>/.exec(grammar)
	const termStart =
		/<#_TERM_START_CHAR:\s*\(\s*~\[((?:\s*"(?:[^"\\]|\\.)*"\s*,?)+)\]/.exec(
			grammar,
		)

	if (!whitespace?.[1] || !termStart?.[1]) {
		throw new Error("cannot find _WHITESPACE or _TERM_START_CHAR")
	}

	return {
		literals: literals,
		whitespace: stringLiterals(whitespace[1]),
		notTermStart: stringLiterals(termStart[1]),
	}
}

// stringLiterals lists the values of the string literals in the text.
// QueryParser.jj writes only escapes that JSON reads the same way.
function stringLiterals(text: string): string[] {
	return [...text.matchAll(/"(?:[^"\\]|\\.)*"/g)].map(
		(match) => JSON.parse(match[0]) as string,
	)
}

// collectQueries lists every upstream query worth checking, each one once
function collectQueries(
	lucene: string,
	server: string,
	docs: string,
): Candidate[] {
	const { candidates, add } = candidateList()

	for (const dir of PARSER_TEST_DIRS) {
		const files = readdirSync(join(lucene, dir))
			.filter((file) => file.endsWith(".java"))
			.sort()

		for (const file of files) {
			const source = `${dir}/${file}`
			const text = readFileSync(join(lucene, source), "utf8")

			for (const call of stringArguments(text, PARSER_TEST_CALLS)) {
				for (const query of call) {
					add(query, source)
				}
			}
		}
	}

	const parserDocs = readFileSync(join(lucene, PARSER_DOCS_FILE), "utf8")

	for (const block of parserDocs.matchAll(/<pre class="code">(.*?)<\/pre>/g)) {
		add(decodeHTML(block[1] ?? ""), PARSER_DOCS_FILE)
	}

	for (const source of OPENSEARCH_TEST_FILES) {
		const text = readFileSync(join(server, source), "utf8")

		for (const call of stringArguments(text, OPENSEARCH_TEST_CALLS)) {
			for (const query of call) {
				add(query, source)
			}
		}
	}

	const page = readFileSync(join(docs, DOCS_FILE), "utf8")

	// the query of every example request
	for (const block of page.matchAll(/^```json\n([\s\S]*?)^```/gm)) {
		for (const query of (block[1] ?? "").matchAll(
			/"query"\s*:\s*("(?:[^"\\]|\\.)*")/g,
		)) {
			add(JSON.parse(query[1] ?? '""') as string, DOCS_FILE)
		}
	}

	for (const query of tableQueries(page)) {
		add(query, DOCS_FILE)
	}

	return [...candidates.values()]
}

// tableQueries lists the code in the last column of every table whose
// last column is headed Query string
function tableQueries(page: string): string[] {
	const queries: string[] = []
	let inQueryTable = false

	for (const line of page.split("\n")) {
		const last = line.includes("|")
			? line.slice(line.lastIndexOf("|") + 1)
			: null

		if (last === null) {
			inQueryTable = false
		} else if (last.trim() === "Query string") {
			inQueryTable = true
		} else if (inQueryTable) {
			queries.push(...[...last.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? ""))
		}
	}

	return queries
}

// collectOwnQueries lists the queries of this repository's tests, each
// one once
function collectOwnQueries(): Candidate[] {
	const { candidates, add } = candidateList()

	for (const file of caseFiles()) {
		for (const query of caseQueries(file.text)) {
			add(query, `test/cases/${file.name}`)
		}
	}

	for (const invalid of invalidCases()) {
		add(invalid.query, "test/invalid.txt")
	}

	return [...candidates.values()]
}

// candidateList gives an empty list of queries and a function that adds a
// query once, with the file it came from
function candidateList() {
	const candidates = new Map<string, Candidate>()
	const add = (query: string, source: string) => {
		if (query.length <= MAX_QUERY_LENGTH && !candidates.has(query)) {
			candidates.set(query, { query: query, source: source })
		}
	}

	return { candidates, add }
}

function decodeHTML(text: string): string {
	return text.replace(/&\w+;/g, (entity) => HTML_ENTITIES[entity] ?? entity)
}

function json(value: unknown): string {
	return `${JSON.stringify(value, null, "\t")}\n`
}
