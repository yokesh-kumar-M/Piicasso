REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO pii_gateway, pii_policy;
GRANT SELECT, INSERT, UPDATE, DELETE ON accounts,workspaces,members,sessions,tickets,keys,challenges,recovery,throttle TO pii_gateway;
GRANT SELECT ON migrations,audit TO pii_gateway;
GRANT INSERT ON audit TO pii_gateway,pii_policy;
GRANT SELECT,INSERT,UPDATE ON policies TO pii_policy;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO pii_gateway,pii_policy;
