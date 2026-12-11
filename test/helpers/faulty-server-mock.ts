// The module shape of '@/lib/supabase-server' with the client behind the fault
// injector: vi.mock('@/lib/supabase-server', () => import('../helpers/faulty-server-mock'))
export { faultyServer as supabaseServer } from './faulty-client'
