#!/bin/sh
# Four independent runs, each with its own server and data, side by side.
pids=""
for part in care admin edge setup; do
  node --disable-warning=ExperimentalWarning test/e2e.mjs $part & pids="$pids $!"
done
fail=0
for p in $pids; do wait "$p" || fail=1; done
exit $fail
