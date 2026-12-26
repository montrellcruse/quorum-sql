-- Development and CI only. smoke-api.ts uses the dev header, never a password.
INSERT INTO auth.users (id, email, full_name)
VALUES ('00000000-0000-4000-8000-000000000001', 'ci-test@test.dev', 'CI Test User')
ON CONFLICT DO NOTHING;
