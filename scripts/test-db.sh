#!/usr/bin/env bash
# Testa migrations + seed + regras de segurança num Postgres local "puro".
#
# Uso:
#   PGHOST=localhost PGPORT=5432 PGUSER=postgres ./scripts/test-db.sh
#
# Cria (e recria) o banco "agenda_teste", aplica uma simulação mínima do
# Supabase (scripts/db-local/supabase_mock.sql), todas as migrations em ordem,
# o seed e por fim os testes em supabase/tests/*.sql.
set -euo pipefail

cd "$(dirname "$0")/.."
DB="${TEST_DB:-agenda_teste}"
PSQL=(psql -v ON_ERROR_STOP=1 -q -X)

echo "→ recriando banco $DB"
"${PSQL[@]}" -d postgres -c "drop database if exists $DB with (force)" -c "create database $DB"

echo "→ simulação do Supabase"
"${PSQL[@]}" -d "$DB" -f scripts/db-local/supabase_mock.sql

for f in supabase/migrations/*.sql; do
  echo "→ migration $(basename "$f")"
  "${PSQL[@]}" -d "$DB" -f "$f"
done

echo "→ seed"
"${PSQL[@]}" -d "$DB" -f supabase/seed.sql

for f in supabase/tests/*.sql; do
  echo "→ teste $(basename "$f")"
  # resultados das consultas vão para /dev/null; os "ok - ..." aparecem como NOTICE
  "${PSQL[@]}" -d "$DB" -o /dev/null -f "$f" 2>&1 | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
  test "${PIPESTATUS[0]}" -eq 0
done

echo "✔ banco OK"
