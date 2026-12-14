import { ExternalTokenizer, type InputStream, type Stack } from "@lezer/lr"
import * as terms from "./parser.terms.ts"

// The token rules of Lucene's classic query parser, from QueryParser.jj.
// That parser reads a query in one of three states. A range is read from
// its opening bracket to its closing one, and a boost number right after
// its caret. Everything else is read in the default state. In each state
// the longest token wins, and of two equally long tokens the one written
// first in QueryParser.jj wins.

// the characters Lucene skips between tokens, from _WHITESPACE
export const WHITESPACE = [" ", "\t", "\n", "\r", "\u3000"]

// the characters a term cannot start with unless a backslash escapes
// them, from _TERM_START_CHAR. Inside a term, + and - need no escape.
export const NOT_TERM_START = [
	...WHITESPACE,
	"+",
	"-",
	"!",
	"(",
	")",
	":",
	"^",
	"[",
	"]",
	'"',
	"{",
	"}",
	"~",
	"*",
	"?",
	"\\",
	"/",
]

// the words and symbols that are operators. A term with this text is the
// operator instead, so it must be escaped or quoted to be a term.
export const OPERATORS: Record<string, number> = {
	AND: terms.And,
	"&&": terms.And,
	OR: terms.Or,
	"||": terms.Or,
	NOT: terms.Not,
}

// the word that separates the bounds of a range
export const RANGE_TO = "TO"

// a word that is only a variable. The variable is replaced before the
// query runs, so it may stand for any term.
const VARIABLE = /^\$[a-z][a-z0-9_]*$/

const SPACE_CODES = new Set(WHITESPACE.map(code))
const NOT_TERM_START_CODES = new Set(NOT_TERM_START.map(code))

const BACKSLASH = code("\\")
const QUOTE = code('"')
const SLASH = code("/")
const STAR = code("*")
const QUESTION = code("?")
const COLON = code(":")
const CARET = code("^")
const TILDE = code("~")
const PLUS = code("+")
const MINUS = code("-")
const BANG = code("!")
const SPACE = code(" ")
const DOT = code(".")
const EQUALS = code("=")
const GREATER = code(">")
const LESS = code("<")
const OPEN_SQUARE = code("[")
const CLOSE_SQUARE = code("]")
const OPEN_CURLY = code("{")
const CLOSE_CURLY = code("}")

// the characters that are a token of their own in the default state
const SINGLE: Record<number, number | undefined> = {
	[code("(")]: terms.openParen,
	[code(")")]: terms.closeParen,
	[COLON]: terms.opColon,
	[CARET]: terms.caret,
	[TILDE]: terms.tilde,
	[OPEN_SQUARE]: terms.rangeInStart,
	[OPEN_CURLY]: terms.rangeExStart,
}

export const tokens = new ExternalTokenizer(
	(input, stack) => {
		if (stack.canShift(terms.comparisonRest)) {
			readComparisonRest(input)
		} else if (stack.canShift(terms.Number)) {
			readNumber(input)
		} else if (inRange(stack)) {
			readRangeToken(input, stack)
		} else {
			readToken(input)
		}
	},
	{ contextual: true },
)

// inRange tells whether the parser is between the brackets of a range
function inRange(stack: Stack): boolean {
	return (
		stack.canShift(terms.rangeTerm) ||
		stack.canShift(terms.To) ||
		stack.canShift(terms.rangeInEnd)
	)
}

// readToken reads a token of the default state
function readToken(input: InputStream) {
	const next = input.next
	const single = SINGLE[next]

	if (single !== undefined) {
		input.acceptToken(single, 1)
	} else if (next === QUOTE) {
		acceptIfAny(input, terms.quoted, quotedLength(input))
	} else if (next === SLASH) {
		acceptIfAny(input, terms.regexp, regexpLength(input))
	} else if (next === PLUS || next === MINUS || next === BANG) {
		readOperatorSign(input)
	} else {
		readWord(input)
	}
}

// readOperatorSign reads a + - or !. With white space after it, Lucene
// reads the sign as a term of its own. At the end of the query it is
// still an operator.
function readOperatorSign(input: InputStream) {
	const next = input.next

	if (SPACE_CODES.has(input.peek(1))) {
		input.acceptToken(terms.bareOperator, 1)
	} else if (next === PLUS) {
		input.acceptToken(terms.opPlus, 1)
	} else if (next === MINUS) {
		input.acceptToken(terms.opMinus, 1)
	} else {
		input.acceptToken(terms.Not, 1)
	}
}

// readWord reads a term, a pattern or an operator word. A star or a
// question mark that follows the term makes it a pattern. The pattern is a
// prefix when its only star ends it.
function readWord(input: InputStream) {
	const term = termLength(input, 0)
	const pattern = patternLength(input)

	if (pattern > term) {
		if (term > 0 && pattern === term + 1 && input.peek(term) === STAR) {
			input.acceptToken(terms.prefixTerm, pattern)
		} else if (pattern === 1 && input.next === STAR) {
			input.acceptToken(terms.star, 1)
		} else {
			input.acceptToken(terms.wildcardTerm, pattern)
		}

		return
	}

	if (term === 0) {
		return
	}

	const text = read(input, 0, term)
	const operator = OPERATORS[text]
	const comparison = comparisonLength(input, text)

	if (operator !== undefined) {
		input.acceptToken(operator, term)
	} else if (VARIABLE.test(text)) {
		input.acceptToken(terms.VariableReference, term)
	} else if (comparison > 0) {
		input.acceptToken(terms.CompareOperator, comparison)
	} else {
		input.acceptToken(terms.term, term)
	}
}

// comparisonLength gives the length of the > >= < or <= that starts the
// term, or 0 when the term is no comparison. OpenSearch reads the rest of
// such a term as one bound of a range, so >= takes its = only when more
// follows. Before a colon the term names a field instead.
function comparisonLength(input: InputStream, text: string): number {
	const first = input.next

	if ((first !== GREATER && first !== LESS) || text.length < 2) {
		return 0
	}

	if (colonFollows(input, text.length)) {
		return 0
	}

	return text.length > 2 && input.peek(1) === EQUALS ? 2 : 1
}

// colonFollows tells whether a colon comes next after the offset, with
// only white space before it
function colonFollows(input: InputStream, from: number): boolean {
	let at = from

	while (SPACE_CODES.has(input.peek(at))) {
		at++
	}

	return input.peek(at) === COLON
}

// readComparisonRest reads the rest of the term after its comparison
function readComparisonRest(input: InputStream) {
	acceptWord(input, terms.comparisonRest, termCharsLength(input))
}

// readNumber reads the number right after a caret or a tilde. After a
// caret Lucene takes only digits with an optional fraction. After a tilde
// it takes the rest of the term, whatever it holds, and ignores what does
// not read as a number. A tilde needs no number, so without one the next
// token is read as usual.
function readNumber(input: InputStream) {
	const before = input.peek(-1)
	const fuzziness = before === TILDE ? termCharsLength(input) : 0

	if (before === CARET) {
		acceptIfAny(input, terms.Number, boostLength(input))
	} else if (fuzziness > 0) {
		input.acceptToken(terms.Number, fuzziness)
	} else {
		readToken(input)
	}
}

// termCharsLength gives the length of the characters at the start of the
// input that can go on a term
function termCharsLength(input: InputStream): number {
	let length = 0

	for (let step = termCharLength(input, 0); step > 0;) {
		length += step
		step = termCharLength(input, length)
	}

	return length
}

// boostLength gives the length of the digits, with an optional fraction,
// at the start of the input
function boostLength(input: InputStream): number {
	const whole = digitsLength(input, 0)
	if (whole === 0) {
		return 0
	}

	const fraction =
		input.peek(whole) === DOT ? digitsLength(input, whole + 1) : 0

	return fraction > 0 ? whole + 1 + fraction : whole
}

function digitsLength(input: InputStream, from: number): number {
	let at = from

	while (isDigit(input.peek(at))) {
		at++
	}

	return at - from
}

// readRangeToken reads a token between the brackets of a range. Only a
// space separates two bounds there. A tab or a line break is part of the
// bound it touches, and it is skipped only when it stands alone.
function readRangeToken(input: InputStream, stack: Stack) {
	const next = input.next

	if (next === CLOSE_SQUARE) {
		input.acceptToken(terms.rangeInEnd, 1)

		return
	}

	if (next === CLOSE_CURLY) {
		input.acceptToken(terms.rangeExEnd, 1)

		return
	}

	const word = rangeWordLength(input)
	const quoted = next === QUOTE ? rangeQuotedLength(input) : 0

	if (quoted > 0 && quoted >= word) {
		input.acceptToken(terms.rangeQuoted, quoted)

		return
	}

	if (word === 0 || (SPACE_CODES.has(next) && word === 1)) {
		return
	}

	const text = read(input, 0, word)

	if (text === RANGE_TO && stack.canShift(terms.To)) {
		input.acceptToken(terms.To, word)
	} else if (text === "*") {
		input.acceptToken(terms.rangeStar, word)
	} else {
		acceptWord(input, terms.rangeTerm, word)
	}
}

// rangeWordLength gives the length of a bound written as a word. It runs
// up to a space or a closing bracket.
function rangeWordLength(input: InputStream): number {
	let at = 0

	for (
		let c = input.next;
		c !== -1 && c !== SPACE && c !== CLOSE_SQUARE && c !== CLOSE_CURLY;
		c = input.peek(at)
	) {
		at++
	}

	return at
}

// rangeQuotedLength gives the length of a quoted bound. It holds at least
// one character, and a quote inside it is escaped. Of the quotes that can
// close it, the last one wins.
function rangeQuotedLength(input: InputStream): number {
	let end = 0

	for (let at = 1; ; at++) {
		const c = input.peek(at)

		if (c === -1) {
			return end
		}

		if (c !== QUOTE) {
			continue
		}

		if (at > 1) {
			end = at + 1
		}

		if (input.peek(at - 1) !== BACKSLASH) {
			return end
		}
	}
}

// quotedLength gives the length of a quoted phrase, or 0 when its closing
// quote is missing. A backslash escapes the character after it.
function quotedLength(input: InputStream): number {
	for (let at = 1; ; at++) {
		const c = input.peek(at)

		if (c === -1) {
			return 0
		}

		if (c === QUOTE) {
			return at + 1
		}

		if (c === BACKSLASH) {
			if (input.peek(at + 1) === -1) {
				return 0
			}

			at++
		}
	}
}

// regexpLength gives the length of a pattern between slashes, or 0 when
// no slash closes it. A slash with a backslash before it may stand inside
// the pattern or close it. Of the slashes that can close it, the last one
// wins.
function regexpLength(input: InputStream): number {
	let end = 0

	for (let at = 1; ; at++) {
		const c = input.peek(at)

		if (c === -1) {
			return end
		}

		if (c !== SLASH) {
			continue
		}

		end = at + 1

		if (input.peek(at - 1) !== BACKSLASH) {
			return end
		}
	}
}

// termLength gives the length of the term that starts at the offset, or
// 0 when none does
function termLength(input: InputStream, from: number): number {
	let length = termStartLength(input, from)
	if (length === 0) {
		return 0
	}

	for (let step = termCharLength(input, from + length); step > 0;) {
		length += step
		step = termCharLength(input, from + length)
	}

	return length
}

// patternLength gives the length of the longest pattern at the start of
// the input: a term in which stars and question marks may stand anywhere
function patternLength(input: InputStream): number {
	let length = 0

	for (;;) {
		const c = input.peek(length)
		const step =
			c === STAR || c === QUESTION
				? 1
				: length === 0
					? termStartLength(input, 0)
					: termCharLength(input, length)

		if (step === 0) {
			return length
		}

		length += step
	}
}

// termStartLength gives the length of the character at the offset when a
// term can start with it: 2 for a backslash and the character it escapes,
// 1 for any other allowed character, and 0 otherwise
function termStartLength(input: InputStream, at: number): number {
	const c = input.peek(at)

	if (c === BACKSLASH) {
		return input.peek(at + 1) === -1 ? 0 : 2
	}

	return c === -1 || NOT_TERM_START_CODES.has(c) ? 0 : 1
}

// termCharLength is termStartLength for a character inside a term, where
// a + or a - needs no escape
function termCharLength(input: InputStream, at: number): number {
	const c = input.peek(at)

	return c === PLUS || c === MINUS ? 1 : termStartLength(input, at)
}

// acceptWord accepts a word as the token, or as a variable when that is
// all it is
function acceptWord(input: InputStream, token: number, length: number) {
	if (length === 0) {
		return
	}

	const text = read(input, 0, length)

	input.acceptToken(
		VARIABLE.test(text) ? terms.VariableReference : token,
		length,
	)
}

function acceptIfAny(input: InputStream, token: number, length: number) {
	if (length > 0) {
		input.acceptToken(token, length)
	}
}

function read(input: InputStream, from: number, to: number): string {
	let text = ""

	for (let at = from; at < to; at++) {
		text += String.fromCharCode(input.peek(at))
	}

	return text
}

function isDigit(c: number): boolean {
	return c >= code("0") && c <= code("9")
}

function code(char: string): number {
	return char.charCodeAt(0)
}
