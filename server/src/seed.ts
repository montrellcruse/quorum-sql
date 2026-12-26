import type { Pool } from 'pg';
import { createWithClient } from './lib/db-helpers.js';
import { hashPassword } from './middleware/auth.js';
import { RegisterBodySchema, type RegisterBody } from './schemas.js';

type SeedRequest = { kind: 'fixtures' } | { kind: 'bootstrap'; user: RegisterBody };

export function parseSeedRequest(args: string[], env: NodeJS.ProcessEnv): SeedRequest | undefined {
  if (args.includes('--seed')) {
    if (args.includes('--bootstrap') || !['development', 'test'].includes(env.NODE_ENV ?? '')) {
      throw new Error('--seed is for development or test fixtures only and cannot accompany --bootstrap');
    }
    return { kind: 'fixtures' };
  }
  if (!args.includes('--bootstrap')) return;

  const parsed = RegisterBodySchema.safeParse({
    email: env.ADMIN_EMAIL?.trim().toLowerCase(),
    password: env.ADMIN_PASSWORD,
    fullName: env.ADMIN_NAME?.trim() || undefined,
  });
  if (!parsed.success || Buffer.byteLength(parsed.data.password, 'utf8') > 72) {
    throw new Error('Bootstrap requires ADMIN_EMAIL and a valid registration password in ADMIN_PASSWORD (max 72 bytes)');
  }
  return { kind: 'bootstrap', user: parsed.data };
}

export async function bootstrapFirstUser(pool: Pool, user: RegisterBody): Promise<boolean> {
  const passwordHash = await hashPassword(user.password);
  const fullName = user.fullName ?? null;
  return createWithClient(pool)(null, async (client) => {
    // Serialize the empty-table check with concurrent bootstraps and registrations.
    await client.query('LOCK TABLE auth.users IN SHARE ROW EXCLUSIVE MODE');
    const result = await client.query(
      `INSERT INTO auth.users (id, email, full_name, encrypted_password, raw_user_meta_data)
       SELECT gen_random_uuid(), $1, $2, $3, $4::jsonb
       WHERE NOT EXISTS (SELECT 1 FROM auth.users)
       ON CONFLICT DO NOTHING`,
      [user.email, fullName, passwordHash, JSON.stringify(fullName ? { full_name: fullName } : {})],
    );
    return result.rowCount === 1;
  });
}
