-- Create the mirage_web database used by the Web dashboard.
--
-- Postgres auto-runs files in /docker-entrypoint-initdb.d/ on first startup
-- (only when data volume is empty). This ensures mirage_web exists
-- alongside the litellm database created by POSTGRES_DB.
--
-- To apply to an existing deployment without data loss, create the DB
-- manually: `docker exec mirage-postgres psql -U mirage -c "CREATE DATABASE mirage_web;"`

CREATE DATABASE mirage_web;
GRANT ALL PRIVILEGES ON DATABASE mirage_web TO mirage;
