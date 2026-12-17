-- Roles and schema for the tracker (psql variables: dbname, owner_pw, app_pw).
-- Run once on an empty cluster by 10-roles.sh; tests run the same file (tests/conftest.py).
--   tracker_owner  owns schema "tracker"; used only by the one-shot migrate service.
--   tracker_app    used by the API: read/write rows, no DDL, nothing outside "tracker".
CREATE ROLE tracker_owner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD :'owner_pw';
CREATE ROLE tracker_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD :'app_pw';
ALTER ROLE tracker_app CONNECTION LIMIT 20;

REVOKE ALL ON DATABASE :"dbname" FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE :"dbname" TO tracker_owner;
GRANT CONNECT ON DATABASE :"dbname" TO tracker_app;
REVOKE ALL ON SCHEMA public FROM PUBLIC;

CREATE SCHEMA tracker AUTHORIZATION tracker_owner;
GRANT USAGE ON SCHEMA tracker TO tracker_app;
ALTER DEFAULT PRIVILEGES FOR ROLE tracker_owner IN SCHEMA tracker
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO tracker_app;
ALTER DEFAULT PRIVILEGES FOR ROLE tracker_owner IN SCHEMA tracker
  GRANT USAGE, SELECT ON SEQUENCES TO tracker_app;

ALTER ROLE tracker_owner IN DATABASE :"dbname" SET search_path = tracker;
ALTER ROLE tracker_app IN DATABASE :"dbname" SET search_path = tracker;
