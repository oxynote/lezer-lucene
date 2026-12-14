import { describe, it } from "vitest"
import { operatorKeywords } from "./keywords.ts"
import { upstreamTokens } from "./test-helpers.ts"

// the operator words of QueryParser.jj. The other spellings (&&, || and
// !) are symbols, so an editor does not complete them.
const isWord = (text: string) => /^[A-Z]+$/.test(text)

describe("keywords", () => {
	it("lists the operator words of QueryParser.jj", ({ expect }) => {
		const { literals } = upstreamTokens()
		const words = ["AND", "OR", "NOT"].flatMap((name) =>
			(literals[name] ?? []).filter(isWord),
		)

		expect(operatorKeywords).toEqual(words)
	})
})
