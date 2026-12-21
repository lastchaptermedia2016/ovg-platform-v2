/**
 * Dev seed: create (or refresh) a reseller login for local development.
 *
 * Replaces the auto sign-up that the /sign-in page used to run in
 * development. Every value comes from the environment; nothing is hardcoded.
 *
 * Run: npx dotenv -e .env.local -- node scripts/seed-dev-reseller.mjs
 *
 * Required environment variables:
 *   NEXT_PUBLIC_SUPABASE_URL   Supabase project URL (use your local or dev project)
 *   SUPABASE_SERVICE_ROLE_KEY  service role key for that project
 *   DEV_RESELLER_EMAIL         login email to create
 *   DEV_RESELLER_PASSWORD      login password to set
 *   DEV_RESELLER_SLUG          resellers.tenant_id the login belongs to
 */

import { createClient } from '@supabase/supabase-js';

const REQUIRED = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'DEV_RESELLER_EMAIL',
  'DEV_RESELLER_PASSWORD',
  'DEV_RESELLER_SLUG',
];

const missing = REQUIRED.filter((name) => !process.env[name]);
if (missing.length > 0) {
  console.error(`Missing environment variables: ${missing.join(', ')}`);
  process.exit(1);
}

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to seed a development login with NODE_ENV=production.');
  process.exit(1);
}

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { autoRefreshToken: false, persistSession: false } },
);

const email = process.env.DEV_RESELLER_EMAIL;
const password = process.env.DEV_RESELLER_PASSWORD;
const slug = process.env.DEV_RESELLER_SLUG;
const metadata = { reseller_slug: slug, role: 'reseller' };

const { data: reseller, error: resellerError } = await supabase
  .from('resellers')
  .select('id')
  .eq('tenant_id', slug)
  .maybeSingle();

if (resellerError || !reseller) {
  console.error(`No reseller with tenant_id "${slug}".`, resellerError?.message ?? '');
  process.exit(1);
}

const { error: createError } = await supabase.auth.admin.createUser({
  email,
  password,
  email_confirm: true,
  user_metadata: metadata,
});

if (createError) {
  // Already registered: find the user and bring password and metadata in line.
  let existing = null;
  for (let page = 1; !existing; page += 1) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
    if (error) {
      console.error('Could not list users:', error.message);
      process.exit(1);
    }
    existing = data.users.find((user) => user.email === email) ?? null;
    if (data.users.length < 200) break;
  }
  if (!existing) {
    console.error('Could not create the user:', createError.message);
    process.exit(1);
  }
  const { error: updateError } = await supabase.auth.admin.updateUserById(existing.id, {
    password,
    user_metadata: { ...existing.user_metadata, ...metadata },
  });
  if (updateError) {
    console.error('Could not update the user:', updateError.message);
    process.exit(1);
  }
  console.log(`Updated dev reseller login ${email} for ${slug}.`);
} else {
  console.log(`Created dev reseller login ${email} for ${slug}.`);
}
