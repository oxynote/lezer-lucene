import type { NodePropSource } from "@lezer/common"
import { styleTags, tags } from "@lezer/highlight"

export const luceneHighlighting: NodePropSource = styleTags({
	FieldName: tags.propertyName,
	Phrase: tags.string,
	Regexp: tags.regexp,
	Number: tags.number,
	"Prefix Wildcard": tags.special(tags.string),
	VariableReference: tags.special(tags.variableName),
	// a + or a - in front of a clause makes it required or excluded
	'And Or Not "+" "-"': tags.logicOperator,
	CompareOperator: tags.compareOperator,
	To: tags.operatorKeyword,
	'"^" "~"': tags.modifier,
	":": tags.punctuation,
	"( )": tags.paren,
	"[ ]": tags.squareBracket,
	"{ }": tags.brace,
})
