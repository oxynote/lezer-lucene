// Reads what the sync needs out of Java source text: string literals, and
// the string arguments of calls.

const SIMPLE_ESCAPES: Record<string, string | undefined> = {
	b: "\b",
	t: "\t",
	n: "\n",
	f: "\f",
	r: "\r",
	s: " ",
	'"': '"',
	"'": "'",
	"\\": "\\",
}

export interface JavaString {
	value: string
	// the offset right after the closing quote
	end: number
}

// readJavaString reads the string literal that starts at from, or gives
// null when none does. A text block is not read.
export function readJavaString(
	source: string,
	from: number,
): JavaString | null {
	if (source[from] !== '"' || source.startsWith('"""', from)) {
		return null
	}

	let value = ""
	let at = from + 1

	while (at < source.length && source[at] !== '"') {
		if (source[at] === "\n") {
			return null
		}

		if (source[at] !== "\\") {
			value += source.charAt(at)
			at++

			continue
		}

		const escape = source[at + 1] ?? ""
		const simple = SIMPLE_ESCAPES[escape]
		const unicode = /^u+([0-9a-fA-F]{4})/.exec(source.slice(at + 1))
		const octal = /^[0-3]?[0-7]{1,2}/.exec(source.slice(at + 1))

		if (simple !== undefined) {
			value += simple
			at += 2
		} else if (unicode?.[1]) {
			value += String.fromCharCode(parseInt(unicode[1], 16))
			at += 1 + unicode[0].length
		} else if (octal) {
			value += String.fromCharCode(parseInt(octal[0], 8))
			at += 1 + octal[0].length
		} else {
			return null
		}
	}

	return at < source.length ? { value: value, end: at + 1 } : null
}

// stringArguments lists, for every call to one of the named methods or
// constructors, the arguments that are string literals. Literals joined
// by + count as one. Any other argument is left out, and so is a call
// without a string argument.
export function stringArguments(source: string, callees: string[]): string[][] {
	const calls: string[][] = []
	const start = new RegExp(`\\b(?:${callees.join("|")})\\s*\\(`, "g")

	for (const match of source.matchAll(start)) {
		const strings = splitArguments(source, match.index + match[0].length)
			.map(literalValue)
			.filter((value) => value !== null)

		if (strings.length) {
			calls.push(strings)
		}
	}

	return calls
}

// splitArguments gives the text of each argument of the call whose
// arguments start at from. It stops at the parenthesis that closes the
// call.
function splitArguments(source: string, from: number): string[] {
	const args: string[] = []
	let depth = 0
	let start = from

	for (let at = from; at < source.length; at++) {
		const c = source[at]

		if (c === '"' || c === "'") {
			at = quotedEnd(source, at) - 1
		} else if (source.startsWith("//", at)) {
			at = lineEnd(source, at) - 1
		} else if (c === "(" || c === "[" || c === "{") {
			depth++
		} else if (c === ")" || c === "]" || c === "}") {
			if (depth === 0) {
				args.push(source.slice(start, at))

				return args
			}

			depth--
		} else if (c === "," && depth === 0) {
			args.push(source.slice(start, at))
			start = at + 1
		}
	}

	return args
}

// literalValue gives the value of an argument made only of string
// literals joined by +, or null for any other argument
function literalValue(argument: string): string | null {
	let value = ""
	let at = skipSpace(argument, 0)

	for (;;) {
		const literal = readJavaString(argument, at)
		if (!literal) {
			return null
		}

		value += literal.value
		at = skipSpace(argument, literal.end)

		if (at === argument.length) {
			return value
		}

		if (argument[at] !== "+") {
			return null
		}

		at = skipSpace(argument, at + 1)
	}
}

// quotedEnd gives the offset after the string or character literal that
// starts at from
function quotedEnd(source: string, from: number): number {
	const quote = source[from]
	let at = from + 1

	while (at < source.length && source[at] !== quote) {
		at += source[at] === "\\" ? 2 : 1
	}

	return at + 1
}

function lineEnd(source: string, from: number): number {
	const end = source.indexOf("\n", from)

	return end < 0 ? source.length : end
}

// skipSpace skips white space and line comments
function skipSpace(text: string, from: number): number {
	let at = from

	for (;;) {
		if (/\s/.test(text.charAt(at))) {
			at++
		} else if (text.startsWith("//", at)) {
			at = lineEnd(text, at)
		} else {
			return at
		}
	}
}
