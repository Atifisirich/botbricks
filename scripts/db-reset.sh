#!/usr/bin/env bash
# Local plain-Postgres reset (Supabase users: use `supabase db reset` instead).
set -euo pipefail
DB=${1:-botbricks}
PSQL="psql -v ON_ERROR_STOP=1 -q -U postgres -h localhost"
$PSQL -c "drop database if exists $DB" -c "create database $DB"
$PSQL -d $DB -f supabase/test-shim.sql
for f in supabase/migrations/*.sql; do echo "apply $f"; $PSQL -d $DB -f "$f"; done
[ -f supabase/seed.sql ] && $PSQL -d $DB -f supabase/seed.sql || true
