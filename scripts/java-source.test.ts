import { describe, it } from "vitest"
import { readJavaString, stringArguments } from "./java-source.ts"

const TEST_SOURCE = [
	"public void testFirst() throws Exception {",
	'\tassertQueryEquals("a AND b", null, "+a +b");',
	'\tassertQueryEquals(query, null, "a");',
	'\tassertParseException("a:" + "(b");',
	'\tassertQueryEquals(getQuery("x", a), ")", \'(\');',
	"\tassertQueryEquals(field, 5);",
	'\tassertQueryEquals("x:y", // a note',
	'\t\t"x:z", "b".trim());',
	"\tassertQueryEquals(\"a\\\"(\", '\\'');",
	"}",
	"",
].join("\n")

describe("readJavaString", () => {
	it.for([
		{
			name: "reads a plain string",
			input: '"a b" + x',
			expected: { value: "a b", end: 5 },
		},
		{
			name: "reads the one-character escapes",
			input: String.raw`"\b\t\n\f\r\s\"\'\\"`,
			expected: { value: "\b\t\n\f\r \"'\\", end: 20 },
		},
		{
			name: "reads unicode escapes, also with extra u's",
			input: ['"', "u00e9", 'uu0041"'].join("\\"),
			expected: { value: "éA", end: 15 },
		},
		{
			name: "reads octal escapes",
			input: String.raw`"\101\7"`,
			expected: { value: "A\x07", end: 8 },
		},
		{
			name: "reads characters outside ASCII",
			input: '"тест😀"',
			expected: { value: "тест😀", end: 8 },
		},
		{
			name: "gives null for an escape Java does not know",
			input: String.raw`"\q"`,
			expected: null,
		},
		{
			name: "gives null for a string that ends in a backslash",
			input: '"a\\',
			expected: null,
		},
		{
			name: "gives null for a string that is not closed",
			input: '"abc',
			expected: null,
		},
		{
			name: "gives null for a string that runs past the line",
			input: '"abc\n"',
			expected: null,
		},
		{
			name: "gives null for a text block",
			input: '"""\nabc"""',
			expected: null,
		},
		{
			name: "gives null where no string starts",
			input: "query",
			expected: null,
		},
	])("$name", ({ input, expected }, { expect }) => {
		expect(readJavaString(input, 0)).toEqual(expected)
	})
})

describe("stringArguments", () => {
	it("lists the string arguments of each call, and skips a call with none", ({
		expect,
	}) => {
		expect(stringArguments(TEST_SOURCE, ["assert\\w+"])).toEqual([
			["a AND b", "+a +b"],
			["a"],
			["a:(b"],
			[")"],
			["x:y", "x:z"],
			['a"('],
		])
	})

	it("reads a call nested in an argument", ({ expect }) => {
		expect(stringArguments(TEST_SOURCE, ["getQuery"])).toEqual([["x"]])
	})

	it("keeps the closed arguments of a call that the source cuts off", ({
		expect,
	}) => {
		expect(stringArguments('f("a", // cut off', ["f"])).toEqual([["a"]])
	})
})
