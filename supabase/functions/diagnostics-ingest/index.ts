import { createDiagnosticsHandler } from './handler.ts'

const url = Deno.env.get('SUPABASE_URL')
const publishableKey =
  JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}').default ??
  Deno.env.get('SUPABASE_ANON_KEY')
const serviceKey =
  JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default ??
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')

if (!url || !publishableKey || !serviceKey) throw new Error('Missing Supabase configuration')

Deno.serve(
  createDiagnosticsHandler({
    url,
    publishableKey,
    serviceKey,
  }),
)
