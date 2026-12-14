import { describe, it } from "vitest"
import { leaves, recordedQueries, upstreamTokens } from "./test-helpers.ts"
import { NOT_TERM_START, OPERATORS, RANGE_TO, WHITESPACE } from "./tokens.ts"

describe("tokens", () => {
	it("reads the operator words and symbols of QueryParser.jj", ({ expect }) => {
		const { literals } = upstreamTokens()
		const upstream = [
			...(literals.AND ?? []),
			...(literals.OR ?? []),
			...(literals.NOT ?? []),
		]

		// a ! is read apart from the words, because white space after it
		// makes it a term
		expect([...Object.keys(OPERATORS), "!"].sort()).toEqual(upstream.sort())
	})

	it("separates the bounds of a range with the word of QueryParser.jj", ({
		expect,
	}) => {
		expect([RANGE_TO]).toEqual(upstreamTokens().literals.RANGE_TO)
	})

	it("skips the white space of QueryParser.jj", ({ expect }) => {
		expect(WHITESPACE).toEqual(upstreamTokens().whitespace)
	})

	it("keeps the characters out of the start of a term that QueryParser.jj keeps out", ({
		expect,
	}) => {
		expect([...NOT_TERM_START].sort()).toEqual(
			[...upstreamTokens().notTermStart].sort(),
		)
	})

	// every query here is also a case under test/, so the record holds the
	// verdict of OpenSearch on it
	it.for([
		{
			name: "reads an operator word only as a whole word",
			input: "a AND b OR c NOT d",
			expected: [
				"Term:a",
				"And:AND",
				"Term:b",
				"Or:OR",
				"Term:c",
				"Not:NOT",
				"Term:d",
			],
		},
		{
			name: "reads && and || as operators only apart from a term",
			input: "a&&b a||b a&b",
			expected: ["Term:a&&b", "Term:a||b", "Term:a&b"],
		},
		{
			name: "reads a sign with white space after it as a term",
			input: "a - b + c ! d",
			expected: [
				"Term:a",
				"Term:-",
				"Term:b",
				"Term:+",
				"Term:c",
				"Term:!",
				"Term:d",
			],
		},
		{
			name: "reads a sign touching its clause as an operator",
			input: "+a -b c",
			expected: ["+", "Term:a", "-", "Term:b", "Term:c"],
		},
		{
			name: "keeps a dash and a plus inside a term",
			input: "web-1+2",
			expected: ["Term:web-1+2"],
		},
		{
			name: "reads an escaped character as part of the term",
			input: "\\(1\\+1\\)\\:2",
			expected: ["Term:\\(1\\+1\\)\\:2"],
		},
		{
			name: "reads a star at the end as a prefix and anywhere else as a pattern",
			input: "te?t e*r*r *rror",
			expected: ["Wildcard:te?t", "Wildcard:e*r*r", "Wildcard:*rror"],
		},
		{
			name: "reads a star before a colon as every field",
			input: "*:*",
			expected: ["FieldName:*", ":", "Wildcard:*"],
		},
		{
			name: "reads a regular expression up to the last slash that can close it",
			input: "path:/api\\/v[12]/",
			expected: ["FieldName:path", ":", "Regexp:/api\\/v[12]/"],
		},
		{
			name: "splits a comparison sign off the start of a term",
			input: "status:>=500",
			expected: ["FieldName:status", ":", "CompareOperator:>=", "Term:500"],
		},
		{
			name: "takes the equals sign as the bound when nothing follows it",
			input: "x:>=",
			expected: ["FieldName:x", ":", "CompareOperator:>", "Term:="],
		},
		{
			name: "reads a comparison sign before a colon as part of a field name",
			input: ">a:b",
			expected: ["FieldName:>a", ":", "Term:b"],
		},
		{
			name: "reads a pattern that starts with a comparison sign as a pattern",
			input: "code:>5*",
			expected: ["FieldName:code", ":", "Prefix:>5*"],
		},
		{
			name: "reads a term after a tilde and a space",
			input: "a~ 2",
			expected: ["Term:a", "~", "Term:2"],
		},
		{
			name: "ends a boost number at a second dot",
			input: "a^1.",
			expected: ["Term:a", "^", "Number:1", "Term:."],
		},
		{
			name: "reads TO as a bound where a bound goes",
			input: "[TO TO TO]",
			expected: ["[", "Term:TO", "To:TO", "Term:TO", "]"],
		},
		{
			name: "reads anything but a space or a closing bracket into a bound",
			input: "time:[10:00 TO 12:00:[x]",
			expected: [
				"FieldName:time",
				":",
				"[",
				"Term:10:00",
				"To:TO",
				"Term:12:00:[x",
				"]",
			],
		},
		{
			name: "refuses a tab between range bounds",
			input: "[a\tTO\tb]",
			expected: ["[", "Term:a\tTO\tb", "⚠"],
		},
		{
			name: "refuses a space between a caret and its number",
			input: "a^ 2",
			expected: ["Term:a", "^", "⚠", "Term:2"],
		},
		{
			name: "refuses a slash inside a term",
			input: "a/b",
			expected: ["⚠", "Term:b"],
		},
	])("$name", ({ input, expected }, { expect }) => {
		const recorded = recordedQueries().find((r) => r.query === input)

		expect.soft(leaves(input)).toEqual(expected)
		expect.soft(recorded?.opensearch).toBe(!expected.includes("⚠"))
	})

	// a variable is filled in before the query runs, so these are not
	// checked against OpenSearch
	it.for([
		{
			name: "reads a word that is only a variable as one",
			input: "env:$env $field:error",
			expected: [
				"FieldName:env",
				":",
				"VariableReference:$env",
				"VariableReference:$field",
				":",
				"Term:error",
			],
		},
		{
			name: "reads a variable as a comparison bound and as a range bound",
			input: "status:>=$min [$from TO $to]",
			expected: [
				"FieldName:status",
				":",
				"CompareOperator:>=",
				"VariableReference:$min",
				"[",
				"VariableReference:$from",
				"To:TO",
				"VariableReference:$to",
				"]",
			],
		},
		{
			name: "reads a variable inside a longer word as part of the word",
			input: "web-$zone $Env $env*",
			expected: ["Term:web-$zone", "Term:$Env", "Prefix:$env*"],
		},
	])("$name", ({ input, expected }, { expect }) => {
		expect(leaves(input)).toEqual(expected)
	})
})
