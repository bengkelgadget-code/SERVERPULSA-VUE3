-- Fix fail_and_refund regression introduced in 20260928000000_security_hardening.sql:
-- process_purchase / process_transaction deducts harga_jual from Mitra balance,
-- so failed transactions MUST refund harga_jual (not harga_modal),
-- while preserving 20260928 anti-double-refund & status='sukses' guards
-- and 20260919 fallback to users.saldo when mitra_id IS NULL.

BEGIN;

CREATE OR REPLACE FUNCTION public.fail_and_refund(
  p_transaction_id UUID,
  p_sn TEXT DEFAULT NULL,
  p_note TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_user_id UUID;
  v_mitra_id UUID;
  v_harga_jual NUMERIC;
  v_is_refunded BOOLEAN;
  v_status TEXT;
BEGIN
  SELECT user_id, mitra_id, COALESCE(harga_jual, 0), COALESCE(is_refunded, FALSE), status
  INTO v_user_id, v_mitra_id, v_harga_jual, v_is_refunded, v_status
  FROM public.transactions
  WHERE id = p_transaction_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaction not found';
  END IF;

  -- Guard anti-double-refund
  IF v_is_refunded THEN
    RETURN TRUE;
  END IF;

  -- Guard: jangan refund transaksi yang sudah sukses
  IF v_status = 'sukses' THEN
    RETURN FALSE;
  END IF;

  UPDATE public.transactions
  SET status = 'gagal',
      sn = COALESCE(p_sn, sn),
      note = COALESCE(p_note, note),
      is_refunded = TRUE,
      updated_at = NOW()
  WHERE id = p_transaction_id;

  IF v_mitra_id IS NOT NULL THEN
    UPDATE public.mitras
    SET saldo = saldo + v_harga_jual
    WHERE id = v_mitra_id;
  ELSE
    -- Fallback untuk transaksi lama tanpa mitra_id
    UPDATE public.users
    SET saldo = saldo + v_harga_jual
    WHERE id = v_user_id;
  END IF;

  RETURN TRUE;
END;
$$;

COMMIT;
