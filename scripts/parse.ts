// Prints the syntax tree of each query given as an argument:
//
//   pnpm parse 'status:>=500 AND NOT path:/health/'
//
// With OPENSEARCH_URL or ELASTICSEARCH_URL set, it also asks that server
// whether it accepts the query, so the answers can be compared.

import { parser } from "../src/index.ts"
import { accepts } from "../src/test-helpers.ts"
import { askServer, SERVERS } from "./servers.ts"

for (const query of process.argv.slice(2)) {
	const lines: string[] = []
	let depth = 0

	parser.parse(query).iterate({
		enter(node) {
			const text = node.node.firstChild
				? ""
				: ` ${JSON.stringify(query.slice(node.from, node.to))}`

			lines.push(`${"  ".repeat(depth)}${node.name}${text}`)
			depth++
		},
		leave() {
			depth--
		},
	})

	console.log(query)
	console.log(lines.join("\n"))
	console.log(`grammar: ${accepts(query) ? "valid" : "invalid"}`)

	for (const server of SERVERS) {
		if (process.env[server.env]) {
			const verdict = await askServer(server.url, query)

			console.log(
				`${server.name}: ${verdict.valid ? "valid" : `invalid, ${verdict.reason ?? ""}`}`,
			)
		}
	}

	console.log()
}
