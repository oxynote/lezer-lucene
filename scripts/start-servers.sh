#!/usr/bin/env bash
#
# Starts a throwaway OpenSearch on port 9200 and a throwaway Elasticsearch
# on port 9201, which is where the sync script looks for them. It waits
# until both answer and gives each the index that queries are checked on:
#
#   ./scripts/start-servers.sh 3.10.1 9.6.0
#
# Stop them with:
#   docker rm -f lezer-lucene-opensearch lezer-lucene-elasticsearch

set -euo pipefail

opensearch="${1:?usage: start-servers.sh <opensearch-version> <elasticsearch-version>}"
elasticsearch="${2:?usage: start-servers.sh <opensearch-version> <elasticsearch-version>}"

# the field a term without a field searches. The sync names it in every
# query, and a text field reads any term.
index='{"mappings":{"properties":{"message":{"type":"text"}}}}'

docker rm -f lezer-lucene-opensearch lezer-lucene-elasticsearch >/dev/null 2>&1 || true

docker run --detach --rm --name lezer-lucene-opensearch \
	--publish 127.0.0.1:9200:9200 \
	--env discovery.type=single-node \
	--env DISABLE_SECURITY_PLUGIN=true \
	--env DISABLE_INSTALL_DEMO_CONFIG=true \
	--env "OPENSEARCH_JAVA_OPTS=-Xms512m -Xmx512m" \
	"opensearchproject/opensearch:$opensearch" >/dev/null

docker run --detach --rm --name lezer-lucene-elasticsearch \
	--publish 127.0.0.1:9201:9200 \
	--env discovery.type=single-node \
	--env xpack.security.enabled=false \
	--env "ES_JAVA_OPTS=-Xms512m -Xmx512m" \
	"docker.elastic.co/elasticsearch/elasticsearch:$elasticsearch" >/dev/null

# wait_until_up waits for the server on the port and creates the index
wait_until_up() {
	local name="$1" url="http://127.0.0.1:$2"

	for _ in $(seq 1 120); do
		if curl --silent --fail --output /dev/null "$url/_cluster/health?wait_for_status=yellow&timeout=1s"; then
			curl --silent --fail --output /dev/null --request PUT \
				--header "Content-Type: application/json" \
				--data "$index" "$url/lezer-lucene"
			echo "$name is up on $url"

			return 0
		fi

		sleep 1
	done

	echo "$name did not start" >&2
	docker logs "lezer-lucene-$(echo "$name" | tr '[:upper:]' '[:lower:]')" >&2 || true

	return 1
}

wait_until_up OpenSearch 9200
wait_until_up Elasticsearch 9201
