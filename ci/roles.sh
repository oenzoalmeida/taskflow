#!/usr/bin/env bash
# Cria os papeis de minimo privilegio (_app: DML; _migrator: DDL) no banco do CI.
# Uso: roles.sh <db> <app_role> <migrator_role> <owner_role>
set -euo pipefail
D=$1; A=$2; M=$3; O=$4
psql "$ADMIN_URL" -v ON_ERROR_STOP=1 <<SQL
CREATE ROLE ${A} LOGIN PASSWORD 'ci-app'; CREATE ROLE ${M} LOGIN PASSWORD 'ci-migrator';
REVOKE ALL ON DATABASE ${D} FROM PUBLIC; GRANT CONNECT ON DATABASE ${D} TO ${A}, ${M};
REVOKE ALL ON SCHEMA public FROM PUBLIC; GRANT USAGE ON SCHEMA public TO ${A}; GRANT USAGE, CREATE ON SCHEMA public TO ${M};
ALTER DEFAULT PRIVILEGES FOR ROLE ${M} IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${A};
ALTER DEFAULT PRIVILEGES FOR ROLE ${M} IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${A};
SQL
