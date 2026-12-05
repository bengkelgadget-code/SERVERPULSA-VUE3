-- Add pg_cron safety sweep for any transactions stuck at status='gagal' with is_refunded=false/null.
-- Note: Does NOT modify public.fail_and_refund (already verified live).
-- Contains no secrets.

BEGIN;

CREATE OR REPLACE FUNCTION public.sweep_unrefunded_failed_transactions()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_trx RECORD;
  v_fixed INTEGER := 0;
BEGIN
  FOR v_trx IN
    SELECT id, sn, note
    FROM public.transactions
    WHERE status = 'gagal'
      AND COALESCE(is_refunded, FALSE) = FALSE
    ORDER BY created_at ASC
  LOOP
    BEGIN
      IF public.fail_and_refund(
        v_trx.id,
        v_trx.sn,
        COALESCE(v_trx.note, 'Scheduled safety sweep refund')
      ) THEN
        v_fixed := v_fixed + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING '[sweep_unrefunded_failed_transactions] Failed to refund trx %: %', v_trx.id, SQLERRM;
    END;
  END LOOP;

  RETURN v_fixed;
END;
$$;

DO $$
BEGIN
  PERFORM cron.unschedule('sweep-unrefunded-failed-transactions');
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

SELECT cron.schedule(
  'sweep-unrefunded-failed-transactions',
  '*/15 * * * *',
  $$SELECT public.sweep_unrefunded_failed_transactions();$$
);

COMMIT;
