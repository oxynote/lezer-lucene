# Following OpenSearch and Elasticsearch

The Lucene query syntax rarely changes. But each OpenSearch release
bundles a Lucene release, adds tests and changes its docs, and either
server may start to read a query differently. This file says how the
grammar notices such a change, and what to do about it.

## What Is Tracked

`upstream/` holds what the grammar is checked against. All of it is
written by `pnpm sync-upstream` and never by hand.

| File | Holds |
| --- | --- |
| `upstream/sources.json` | The OpenSearch and Elasticsearch releases, the Lucene release OpenSearch bundles, and the commit of the OpenSearch docs. |
| `upstream/tokens.json` | The literal tokens, the white space and the characters that cannot start a term, read from `QueryParser.jj`. |
| `upstream/queries.json` | Queries from the tests of Lucene and OpenSearch and the OpenSearch docs, each with the verdicts of both servers. |

The sync also sends this repository's own test queries, from `test/cases/`
and `test/invalid.txt`, to the same servers. Their verdicts go to
`test/answers.json`, so `upstream/` holds only what comes from upstream.

The docs change on their release branch without a new release. So the
sync keeps the recorded docs commit while the OpenSearch release stays the
same, and reads the head of the branch, such as `3.10`, for a new one.

## The Weekly Sync

[`.github/workflows/sync.yml`](.github/workflows/sync.yml) runs every
Monday, and on demand with optional versions. It looks up the newest
release of each server: the highest version, since both keep releasing
patches for an older major line. If `upstream/sources.json` already names
both, or the branch `sync/opensearch-<version>-elasticsearch-<version>`
already exists, the run ends. So the run never touches a branch you have
pushed fixes to. To sync the same releases again, delete the branch first.

Otherwise it starts both releases in Docker, writes `upstream/` again,
runs the tests, and opens a pull request from that branch. The pull
request says whether the tests still pass.

A pull request opened by a workflow does not start the QA workflow by
itself. Pushing a commit to the branch does.

## Reading the Pull Request

Each file tells one thing:

- `upstream/sources.json` changed `lucene`: OpenSearch moved to a new
  Lucene. Read the changes to `QueryParser.jj` between the two tags
  first, because the tokenizer follows that file.
- `upstream/tokens.json` changed: Lucene changed a token. The tests in
  `src/tokens.test.ts` and `src/keywords.test.ts` fail until the
  tokenizer matches.
- `upstream/queries.json` gained lines: Lucene or OpenSearch has new
  tests, or the docs new examples. A changed `opensearch` on an old line
  means the release reads that query differently. That is rare, and it is
  the change to look at first.
- `test/answers.json` changed: a release reads one of this repository's
  own test queries differently. The test that compares each case with its
  verdict says which one.
- `test/accepted-invalid.txt` changed: the grammar now accepts an invalid
  query it rejected before, or the other way around. The file lists the
  invalid queries the grammar lets through on purpose, so each new line
  needs a look.
- `test/elasticsearch-differences.txt` changed: the two servers now
  disagree on another query, or agree again. The grammar follows
  OpenSearch, so this needs no change. It is worth a line in the
  changelog.

## Changing the Grammar

1. Find the code behind the change in
   [QueryParser.jj](https://github.com/apache/lucene/blob/main/lucene/queryparser/src/java/org/apache/lucene/queryparser/classic/QueryParser.jj)
   for the syntax, or OpenSearch's
   [QueryStringQueryParser](https://github.com/opensearch-project/OpenSearch/blob/main/server/src/main/java/org/opensearch/index/search/QueryStringQueryParser.java)
   for what OpenSearch adds.
2. A token change goes into [`src/tokens.ts`](src/tokens.ts), a rule
   change into [`src/lucene.grammar`](src/lucene.grammar).
3. Add a case to a file in `test/cases/`: a `# name` line, the query, a
   `==>` line and the tree. `pnpm parse '<query>'` prints the tree to copy
   from. A mistake the grammar must catch goes into `test/invalid.txt`.
4. Run the sync again, so the new cases get their verdicts (see below).
5. Run `pnpm test`. If only the two snapshot files in `test/` differ and
   the new lines are fine, `pnpm exec vitest run --update` rewrites them.

## Syncing by Hand

The sync needs Docker and a network connection.

```sh
# the releases in upstream/sources.json, or the ones to move to
OPENSEARCH="$(node -p "require('./upstream/sources.json').opensearch")"
ELASTICSEARCH="$(node -p "require('./upstream/sources.json').elasticsearch")"

./scripts/start-servers.sh "$OPENSEARCH" "$ELASTICSEARCH"
pnpm generate
pnpm sync-upstream "$OPENSEARCH" "$ELASTICSEARCH"
pnpm test

docker rm -f lezer-lucene-opensearch lezer-lucene-elasticsearch
```

The script refuses to run when a server reports another version than the
one given, so a record can never mix releases. To point it at other
servers, set `OPENSEARCH_URL` and `ELASTICSEARCH_URL`.

Running it for the releases in `upstream/sources.json` must change
nothing. CI does exactly that on every push.

## Publishing

1. Bump `version` in `package.json`.
2. Push a tag with the same number, such as `v0.1.1`.

[`.github/workflows/publish.yml`](.github/workflows/publish.yml) runs the
QA workflow, checks the tag against `package.json` and publishes to npm
through trusted publishing.
