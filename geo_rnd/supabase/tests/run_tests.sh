#!/usr/bin/env bash
# Runs the geo tracking database tests on a LOCAL Postgres (never on Supabase).
# Needs: psql + a local Postgres where user "postgres" can connect.
#   PGHOST=/var/run/postgresql ./geo_rnd/supabase/tests/run_tests.sh
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
PSQL="psql -U ${PGUSER:-postgres} -v ON_ERROR_STOP=1 -q"

$PSQL -d postgres -c "DROP DATABASE IF EXISTS geo_test" -c "CREATE DATABASE geo_test" >/dev/null
$PSQL -d geo_test -f "$DIR/supabase_stub.sql" >/dev/null
$PSQL -d geo_test -f "$DIR/../geo_rnd_schema.sql" 2>&1 | grep -v NOTICE || true
$PSQL -d geo_test -f "$DIR/../geo_rnd_schema.sql" 2>&1 | grep -v NOTICE || true   # must be safe to re-run
$PSQL -d geo_test -f "$DIR/accuracy_test.sql" 2>&1 | grep -v "^$" | grep -v NOTICE
