import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// A fault injector around the REAL supabase-js client, for the failures the local
// database can't be made to produce on demand: a lookup or write on one table that
// errors, an RPC transport error, a storage upload or remove that errors. Every
// other call passes straight through, so the code under test runs its real queries
// against the real database with exactly one thing failing. Tests arm a fault,
// call, then disarm.

const OFF = {
  table: null as string | null, // every query on this table resolves to an error
  // The next `times` queries on this table resolve to an error, then they pass
  // through (a transient blip, for code that retries a failed read).
  tableFailTimes: null as { table: string; times: number } | null,
  rpc: false, // every rpc() resolves to an error
  rpcErrorOnce: null as { code: string } | null, // the next rpc() resolves to this error, then passes through
  storageRemove: false,
  storageUpload: false,
  // Only uploads whose object path matches fail (e.g. one variant of a set); the
  // rest go through. Independent of `storageUpload`, which fails every upload.
  storageUploadMatch: null as RegExp | null,
}
export const faults = { ...OFF }
export const counters = { uploads: 0, removes: 0 }

export const INJECTED = { message: 'injected failure', code: '08006', details: '', hint: '' }
export const disarm = () => Object.assign(faults, OFF)

// A query builder that accepts any chain and resolves to an error.
function failingBuilder(error: unknown = INJECTED): unknown {
  const p: unknown = new Proxy(function () {}, {
    get(_t, prop) {
      if (prop === 'then') {
        return (res: (v: unknown) => void) => res({ data: null, error, count: null, status: 500, statusText: 'injected' })
      }
      return () => p
    },
    apply: () => p,
  })
  return p
}

export function faulty(real: SupabaseClient): SupabaseClient {
  return new Proxy(real, {
    get(target, prop, receiver) {
      if (prop === 'from') {
        return (table: string) => {
          const once = faults.tableFailTimes
          if (once && once.table === table && once.times > 0) {
            once.times--
            return failingBuilder()
          }
          return faults.table === table ? failingBuilder() : target.from(table)
        }
      }
      if (prop === 'rpc') {
        return (...args: unknown[]) => {
          if (faults.rpcErrorOnce) {
            const error = { ...INJECTED, code: faults.rpcErrorOnce.code }
            faults.rpcErrorOnce = null
            return failingBuilder(error)
          }
          return faults.rpc ? failingBuilder() : (target.rpc as (...a: unknown[]) => unknown)(...args)
        }
      }
      if (prop === 'storage') {
        return {
          from: (bucket: string) => {
            const b = target.storage.from(bucket)
            return new Proxy(b, {
              get(bt, bprop) {
                if (bprop === 'remove') {
                  return (...args: unknown[]) => {
                    counters.removes++
                    if (faults.storageRemove) return Promise.resolve({ data: null, error: INJECTED })
                    return (bt.remove as (...a: unknown[]) => unknown)(...args)
                  }
                }
                if (bprop === 'upload') {
                  return (...args: unknown[]) => {
                    if (faults.storageUpload) return Promise.resolve({ data: null, error: INJECTED })
                    if (faults.storageUploadMatch && typeof args[0] === 'string' && faults.storageUploadMatch.test(args[0])) {
                      return Promise.resolve({ data: null, error: INJECTED })
                    }
                    counters.uploads++
                    return (bt.upload as (...a: unknown[]) => unknown)(...args)
                  }
                }
                const v = Reflect.get(bt, bprop)
                return typeof v === 'function' ? v.bind(bt) : v
              },
            })
          },
        }
      }
      const v = Reflect.get(target, prop, receiver)
      return typeof v === 'function' ? v.bind(target) : v
    },
  })
}

/** Drop-in for supabaseServer() inside vi.mock('@/lib/supabase-server'). */
export const faultyServer = () =>
  faulty(createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } }))
