#!/usr/bin/env bash
# One-time setup on this server: creates the architecture_software role and two databases
# (architecture_software for real data, architecture_software_test for tests) in the local Postgres 16,
# and writes the connection strings to .env. Safe to re-run: keeps an existing password.
set -euo pipefail
cd "$(dirname "$0")/.."
ROLE=architecture_software
if [ -f .env ] && grep -q '^DATABASE_URL=' .env; then
  PW=$(grep '^DATABASE_URL=' .env | sed -E 's#^DATABASE_URL=postgres://[^:]+:([^@]+)@.*#\1#')
else
  PW=$(openssl rand -hex 24)
fi
sudo -u postgres psql -v ON_ERROR_STOP=1 -q <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '$ROLE') THEN
    CREATE ROLE $ROLE LOGIN PASSWORD '$PW';
  ELSE
    ALTER ROLE $ROLE LOGIN PASSWORD '$PW';
  END IF;
END \$\$;
SQL
for DB in architecture_software architecture_software_test; do
  if ! sudo -u postgres psql -Atc "select 1 from pg_database where datname='$DB'" | grep -q 1; then
    sudo -u postgres createdb -O "$ROLE" "$DB"
  fi
done
if [ ! -f .env ]; then
  cat > .env <<ENV
DATABASE_URL=postgres://$ROLE:$PW@127.0.0.1:5432/architecture_software
TEST_DATABASE_URL=postgres://$ROLE:$PW@127.0.0.1:5432/architecture_software_test
# Phase 3 (paste-and-parse) will need this:
ANTHROPIC_API_KEY=
ENV
  chmod 600 .env
fi
echo "Databases architecture_software and architecture_software_test are ready; connection strings are in .env"
