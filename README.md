# lezer-lucene

A [Lezer](https://lezer.codemirror.net/) grammar for the Lucene query
syntax of [OpenSearch](https://opensearch.org/) and
[Elasticsearch](https://www.elastic.co/elasticsearch) (`query_string`). It
lets an editor such as CodeMirror 6 highlight a query, complete it and
mark its errors.

```
service:checkout AND level:(error OR warn) AND status:[500 TO 599]
  AND NOT path:/health.*/ -host:test-* message:"payment failed"~3
```

The grammar follows the classic query parser of Lucene, token by token,
and is checked against the answers of a real OpenSearch on hundreds of
queries. It reads the syntax as the OpenSearch release named in
[`upstream/sources.json`](upstream/sources.json) does, with the Lucene
version that release bundles.

[Oxynote](https://github.com/oxynote/oxynote) uses it in the query editor
of its OpenSearch logs.

## Installation

```sh
npm install @oxynote/lezer-lucene
```

`@lezer/lr`, `@lezer/highlight` and `@lezer/common` are peer dependencies,
so the parser shares the copies your editor already has.

## Usage

```ts
import { LanguageSupport, LRLanguage } from "@codemirror/language"
import { parser } from "@oxynote/lezer-lucene"

const lucene = LRLanguage.define({
	name: "lucene",
	parser: parser,
})

export const luceneSupport = new LanguageSupport(lucene)
```

The parser carries its highlighting, so a CodeMirror highlight style
colors the query with no further setup. To change the tags, pass your own
`styleTags` through `parser.configure({ props: [...] })`.

The package exports:

| Export | What it is |
| --- | --- |
| `parser` | The Lezer parser. |
| `luceneHighlighting` | The highlighting the parser carries, as a `NodePropSource`. |
| `operatorKeywords` | The operator words `AND`, `OR` and `NOT`, for completion menus. |

The tree names each part of a query. A completion source can read the
`FieldName` before the cursor to offer the values of that field.

| Node | Example |
| --- | --- |
| `FieldQuery`, `FieldName` | `level:error`, `*:error`, `_exists_:host` |
| `Term`, `Phrase` | `error`, `"payment failed"` |
| `Prefix`, `Wildcard`, `Regexp` | `err*`, `te?t`, `/err(or)?/` |
| `Range` | `[400 TO 499]`, `{* TO 2026-01-01}` |
| `Comparison`, `CompareOperator` | `status:>=500` |
| `Group` | `(error OR warn)` |
| `Boost`, `Fuzzy` | `error^2`, `eror~1`, `"a b"~3` |
| `And`, `Or`, `Not`, `+`, `-` | `a AND b`, `a && b`, `!a`, `+a -b` |

## Variables

A word that is only a variable, such as `$env`, parses as a
`VariableReference`. This is for tools that fill in variables before the
query runs. The grammar takes a variable as a term, a field name, a
comparison bound and a range bound:

```
env:$env AND $field:error AND status:>=$min AND time:[$from TO $to]
```

A variable is `$` and a lowercase name, such as `$env` or `$min_count`.
Inside a longer word, a pattern or a phrase it is plain text, so
`web-$zone`, `$env*` and `"$env"` stay a `Term`, a `Prefix` and a
`Phrase`. OpenSearch itself reads `$env` as an ordinary word.

The value that replaces a variable must be escaped for Lucene. A value
such as `web-1:8080` holds a colon, so unescaped it turns `host:$host`
into two fields.

## How the Grammar Is Checked

The grammar is held to four references, in this order of trust.

1. The parser of Lucene. The tokenizer in [`src/tokens.ts`](src/tokens.ts)
   and the rules in [`src/lucene.grammar`](src/lucene.grammar) follow
   [QueryParser.jj](https://github.com/apache/lucene/blob/main/lucene/queryparser/src/java/org/apache/lucene/queryparser/classic/QueryParser.jj),
   and OpenSearch's
   [QueryStringQueryParser](https://github.com/opensearch-project/OpenSearch/blob/main/server/src/main/java/org/opensearch/index/search/QueryStringQueryParser.java)
   for what it adds, such as `status:>=500`.
2. The tests of Lucene and OpenSearch. The queries in the classic query
   parser's tests, and in OpenSearch's
   `QueryStringQueryBuilderTests` and `QueryStringIT`, are copied into
   [`upstream/queries.json`](upstream/queries.json).
3. The OpenSearch docs. Every example in
   [query-string.md](https://github.com/opensearch-project/documentation-website/blob/main/_query-dsl/full-text/query-string.md),
   the source of
   [docs.opensearch.org/latest/query-dsl/full-text/query-string](https://docs.opensearch.org/latest/query-dsl/full-text/query-string/),
   is copied there too.
4. A running OpenSearch. Every query in the record was sent to the
   OpenSearch release in `upstream/sources.json`, and its answer is stored
   beside the query: valid, or invalid with the error message.

The tests hold the grammar to the queries in `upstream/queries.json`:

- The grammar accepts every query that OpenSearch accepts.
- The grammar rejects the queries that OpenSearch rejects, apart from
  those listed, with OpenSearch's reason for each, in
  [`test/accepted-invalid.txt`](test/accepted-invalid.txt).
- The tokenizer's white space, operator words and the characters that
  cannot start a term must equal those of `QueryParser.jj`, which are
  read from its source into [`upstream/tokens.json`](upstream/tokens.json).

This repository has test queries of its own.
[`test/cases/`](test/cases) holds queries with the tree each must give,
and [`test/invalid.txt`](test/invalid.txt) the mistakes the grammar must
catch. These are sent to OpenSearch as well, and its answers are kept
apart in [`test/answers.json`](test/answers.json). So a case cannot claim
something the server disagrees with. The exception is the variable cases
(see [Variables](#variables)), which OpenSearch reads as plain words.

CI writes both files again from a real OpenSearch on every push and fails
when either differs from the committed one. So the record cannot drift,
and it cannot be edited by hand.

### Elasticsearch

Elasticsearch parses queries with the same Lucene parser, so the grammar
works for it too. Every query is also sent to the Elasticsearch release in
`upstream/sources.json`, but only its verdict is stored, and the grammar
follows OpenSearch. The queries where the two disagree are listed in
[`test/elasticsearch-differences.txt`](test/elasticsearch-differences.txt).
Today they are the fuzzy terms with a fraction, such as `roam~0.8`, which
Elasticsearch 9 refuses.

### Checking a Query Yourself

Start both servers and ask all three sides about a query:

```sh
./scripts/start-servers.sh 3.10.1 9.6.0
OPENSEARCH_URL=http://127.0.0.1:9200 ELASTICSEARCH_URL=http://127.0.0.1:9201 \
	pnpm parse 'level:(error OR'
```

```
level:(error OR
Query
  FieldQuery
    FieldName "level"
    : ":"
    Group
      ( "("
      Term "error"
      Or "OR"
      ⚠ ""
grammar: invalid
OpenSearch: invalid, Encountered "<EOF>" at line 1, column 15.
Elasticsearch: invalid, Encountered "<EOF>" at line 1, column 15.
```

`docker rm -f lezer-lucene-opensearch lezer-lucene-elasticsearch` stops
the servers again.

## What the Grammar Does Not Check

The grammar checks the shape of a query. It leaves the values to
OpenSearch, and `test/accepted-invalid.txt` lists every known example:

- A regular expression that is too complex, such as
  `/[ac]*a[ac]{50,200}/`.
- An edit distance that is no number, such as `term~XXX`.
- A broken escape inside a word, such as `XY\u005`.

It does check every token rule of Lucene, including the ones that are easy
to miss: `a - b` searches for `-`, a tab ends no range bound, and
`a^ 2` is an error.

## Development

```sh
pnpm install
pnpm test          # generate the parser, run the tests with coverage
pnpm check-lint    # types, eslint, prettier and knip
pnpm build         # write dist/
pnpm parse '...'   # parse a query and print the result
```

The parser is generated from `src/lucene.grammar`. The tokenizer in
[`src/tokens.ts`](src/tokens.ts) reads every token, because Lucene splits
words by the longest match and by what comes before them: after `^` only
a number follows, and inside `[...]` a bound runs to the next space.

[SYNCING.md](SYNCING.md) says how the grammar follows new releases of
OpenSearch and Elasticsearch, and how to publish a version.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). The recorded
queries come from Lucene, OpenSearch and the OpenSearch docs, which are
also under Apache-2.0, and `NOTICE` names each file.
