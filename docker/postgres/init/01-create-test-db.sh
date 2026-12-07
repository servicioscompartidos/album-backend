#!/bin/sh
# Crea la base de pruebas junto a la de desarrollo (solo corre la primera vez que se inicializa el volumen).
set -e

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
	CREATE DATABASE "$POSTGRES_TEST_DB" OWNER "$POSTGRES_USER";
EOSQL
