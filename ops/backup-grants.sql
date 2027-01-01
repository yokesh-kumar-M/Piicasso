-- Apply as schema owner after creating a dedicated non-owner pii_backup login.
GRANT USAGE ON SCHEMA public TO pii_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO pii_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO pii_backup;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO pii_backup;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON SEQUENCES TO pii_backup;
