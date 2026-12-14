// Helpers for the tests and for the scripts.

import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { parser } from "./parser.ts"

const ROOT = join(import.meta.dirname, "..")
const CASES_DIR = join(ROOT, "test", "cases")

// a query with the verdicts of OpenSearch and Elasticsearch on it
export interface RecordedQuery {
	query: string
	source: string
	opensearch: boolean
	// why OpenSearch refused the query
	reason?: string
	elasticsearch: boolean
}

// the token rules of QueryParser.jj that the tokenizer must follow
export interface UpstreamTokens {
	// the text of every token that QueryParser.jj spells out, by token name
	literals: Record<string, string[]>
	whitespace: string[]
	notTermStart: string[]
}

export interface CaseFile {
	name: string
	text: string
}

export interface InvalidCase {
	name: string
	query: string
}

// accepts tells whether the grammar reads the query without an error
export function accepts(query: string): boolean {
	let valid = true

	parser.parse(query).iterate({
		enter(node) {
			if (node.type.isError) {
				valid = false
			}

			return valid
		},
	})

	return valid
}

// leaves lists the tokens of a query in order. A token with a name
// shows as Name:text, and a punctuation mark as itself. A part the
// parser could not read shows as ⚠.
export function leaves(query: string): string[] {
	const found: string[] = []

	parser.parse(query).iterate({
		enter(node) {
			const text = query.slice(node.from, node.to)

			if (node.type.isError) {
				found.push("⚠")

				return false
			}

			if (!node.node.firstChild) {
				found.push(node.name === text ? text : `${node.name}:${text}`)
			}

			return true
		},
	})

	return found
}

// recordedQueries reads the queries of the upstream sources in
// upstream/queries.json and the queries of this repository's tests in
// test/answers.json. A query in both files is kept once.
export function recordedQueries(): RecordedQuery[] {
	const all = [
		...(readJSON("upstream/queries.json") as RecordedQuery[]),
		...(readJSON("test/answers.json") as RecordedQuery[]),
	]

	return [...new Map(all.map((r) => [r.query, r])).values()]
}

// upstreamTokens reads upstream/tokens.json
export function upstreamTokens(): UpstreamTokens {
	return readJSON("upstream/tokens.json") as UpstreamTokens
}

// caseFiles reads the files of parse cases in test/cases
export function caseFiles(): CaseFile[] {
	return readdirSync(CASES_DIR)
		.sort()
		.map((name) => ({
			name: name,
			text: readFileSync(join(CASES_DIR, name), "utf8"),
		}))
}

// caseQueries lists the queries of a file of parse cases. A case is a
// "# name" line, the query, a "==>" line and the expected tree.
export function caseQueries(text: string): string[] {
	return [...text.matchAll(/^#.*\n+([\s\S]*?)\n+==>/gm)].map(
		(match) => match[1] ?? "",
	)
}

// invalidCases reads test/invalid.txt, the queries that must not parse.
// A case is a "# name" line, a blank line and the query. The query runs
// to the next case, so it may span lines.
export function invalidCases(): InvalidCase[] {
	const text = readFileSync(join(ROOT, "test", "invalid.txt"), "utf8")

	return [
		...text.matchAll(/^# (.*)\n\n([\s\S]*?)\n*(?=\n# |(?![\s\S]))/gm),
	].map((match) => ({
		name: match[1] ?? "",
		query: match[2] ?? "",
	}))
}

function readJSON(path: string): unknown {
	return JSON.parse(readFileSync(join(ROOT, path), "utf8"))
}
