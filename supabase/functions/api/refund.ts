export interface RpcErrorLike {
  message?: string
  code?: string
  details?: string
}

export interface FailAndRefundParams {
  p_transaction_id: string
  p_sn?: string | null
  p_note?: string | null
}

export interface SupabaseRefundClient {
  rpc: (
    fn: string,
    params: Record<string, unknown>
  ) => Promise<{ data?: unknown; error: RpcErrorLike | null }>
  from: (table: string) => any
}

export interface FailAndRefundRetryResult {
  success: boolean
  attempts: number
  error: RpcErrorLike | null
}

export interface SweepResult {
  found: number
  refunded: number
  failed: number
  errors: Array<{ transactionId: string; message: string }>
}

const DEFAULT_RETRY_DELAYS_MS = [250, 500]

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Invoke the atomic `fail_and_refund` RPC with bounded retries on RPC errors.
 * Callers must NOT manually mark `status = 'gagal'` when this returns `success: false`.
 */
export async function failAndRefundWithRetry(
  supabase: Pick<SupabaseRefundClient, 'rpc'>,
  params: FailAndRefundParams,
  context: string,
  options: {
    maxAttempts?: number
    retryDelaysMs?: number[]
    sleep?: (ms: number) => Promise<void>
  } = {}
): Promise<FailAndRefundRetryResult> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3)
  const retryDelaysMs = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS
  const sleep = options.sleep ?? defaultSleep

  let lastError: RpcErrorLike | null = null

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const { error } = await supabase.rpc('fail_and_refund', {
        p_transaction_id: params.p_transaction_id,
        p_sn: params.p_sn ?? null,
        p_note: params.p_note ?? null
      })

      if (!error) {
        return { success: true, attempts: attempt, error: null }
      }

      lastError = error
      console.error(
        `[${context}] fail_and_refund RPC error (attempt ${attempt}/${maxAttempts}) trx=${params.p_transaction_id}:`,
        error.message || error
      )
    } catch (thrown: any) {
      lastError = { message: thrown?.message || String(thrown) }
      console.error(
        `[${context}] fail_and_refund RPC exception (attempt ${attempt}/${maxAttempts}) trx=${params.p_transaction_id}:`,
        lastError.message
      )
    }

    if (attempt < maxAttempts) {
      const delayMs = retryDelaysMs[attempt - 1] ?? retryDelaysMs[retryDelaysMs.length - 1] ?? 300
      if (delayMs > 0) {
        await sleep(delayMs)
      }
    }
  }

  return {
    success: false,
    attempts: maxAttempts,
    error: lastError || { message: 'Unknown fail_and_refund RPC failure' }
  }
}

/**
 * Safety sweep for any stuck transactions where `status = 'gagal'` and `is_refunded` is false/null.
 * Invokes idempotent `fail_and_refund` for each row and logs errors explicitly.
 */
export async function sweepUnrefundedFailedTransactions(
  supabase: SupabaseRefundClient,
  options: {
    maxAttempts?: number
    retryDelaysMs?: number[]
    sleep?: (ms: number) => Promise<void>
  } = {}
): Promise<SweepResult> {
  const { data: stuckRows, error: fetchError } = await supabase
    .from('transactions')
    .select('id, ref_id, sn, note')
    .eq('status', 'gagal')
    .or('is_refunded.eq.false,is_refunded.is.null')
    .order('created_at', { ascending: true })
    .limit(100)

  if (fetchError) {
    console.error('[sweep-unrefunded] Failed to query stuck transactions:', fetchError)
    throw new Error(`Safety sweep query failed: ${fetchError.message || String(fetchError)}`)
  }

  const rows = Array.isArray(stuckRows) ? stuckRows : []
  let refunded = 0
  const errors: Array<{ transactionId: string; message: string }> = []

  for (const row of rows) {
    const result = await failAndRefundWithRetry(
      supabase,
      {
        p_transaction_id: row.id,
        p_sn: row.sn ?? null,
        p_note: row.note || 'Safety sweep refund'
      },
      'sweep-unrefunded',
      options
    )

    if (result.success) {
      refunded++
    } else {
      const msg = result.error?.message || 'Unknown RPC failure'
      console.error(`[sweep-unrefunded] Exhausted retries for trx=${row.id} (ref=${row.ref_id}): ${msg}`)
      errors.push({ transactionId: row.id, message: msg })
    }
  }

  return {
    found: rows.length,
    refunded,
    failed: errors.length,
    errors
  }
}
