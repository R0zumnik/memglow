#!/bin/sh
# bench/health.js: stands in for the `claude` CLI, so the maintenance workers run their scans as in
# production but no AI is ever called (no network, no cost). Always fails, at once.
echo "bench stub: no AI in a benchmark" >&2
exit 1
