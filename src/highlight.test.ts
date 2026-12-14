import { highlightTree, tagHighlighter, tags } from "@lezer/highlight"
import { describe, it } from "vitest"
import { parser } from "./parser.ts"

// names every tag the highlighting uses, so a test can read it back
const HIGHLIGHTER = tagHighlighter([
	{ tag: tags.propertyName, class: "field" },
	{ tag: tags.string, class: "string" },
	{ tag: tags.special(tags.string), class: "pattern" },
	{ tag: tags.regexp, class: "regexp" },
	{ tag: tags.number, class: "number" },
	{ tag: tags.special(tags.variableName), class: "variable" },
	{ tag: tags.logicOperator, class: "logic" },
	{ tag: tags.compareOperator, class: "compare" },
	{ tag: tags.operatorKeyword, class: "operatorKeyword" },
	{ tag: tags.modifier, class: "modifier" },
	{ tag: tags.punctuation, class: "punctuation" },
	{ tag: tags.paren, class: "paren" },
	{ tag: tags.squareBracket, class: "bracket" },
	{ tag: tags.brace, class: "brace" },
])

describe("luceneHighlighting", () => {
	it.for([
		{
			name: "styles fields, phrases, operators and groups",
			input: 'level:error AND -(service:"web api" OR !host:db*)',
			expected: [
				"field:level",
				"punctuation::",
				"logic:AND",
				"logic:-",
				"paren:(",
				"field:service",
				"punctuation::",
				'string:"web api"',
				"logic:OR",
				"logic:!",
				"field:host",
				"punctuation::",
				"pattern:db*",
				"paren:)",
			],
		},
		{
			name: "styles ranges, comparisons and variables",
			input: "status:[400 TO 499} latency:>=$min +$env",
			expected: [
				"field:status",
				"punctuation::",
				"bracket:[",
				"operatorKeyword:TO",
				"brace:}",
				"field:latency",
				"punctuation::",
				"compare:>=",
				"variable:$min",
				"logic:+",
				"variable:$env",
			],
		},
		{
			name: "styles patterns, expressions and modifiers",
			input: "path:/api\\/v[12]/ te?t^2 erorr~1",
			expected: [
				"field:path",
				"punctuation::",
				"regexp:/api\\/v[12]/",
				"pattern:te?t",
				"modifier:^",
				"number:2",
				"modifier:~",
				"number:1",
			],
		},
	])("$name", ({ input, expected }, { expect }) => {
		const styled: string[] = []

		highlightTree(parser.parse(input), HIGHLIGHTER, (from, to, classes) => {
			styled.push(`${classes}:${input.slice(from, to)}`)
		})

		expect(styled).toEqual(expected)
	})
})
