-- Fix live public.deposits schema & deposit_status enum so add_balance (Transfer Saldo)
-- can insert audit logs without silent failure.
-- Live inspection (11 Dec 2026) confirmed:
--   1) payment_method and notes columns do not exist on public.deposits
--   2) deposit_status enum only had ('pending', 'approved', 'rejected'), missing 'success'
-- Minimal additive migration: does NOT alter/remove existing columns, rows, approve_deposit, or fail_and_refund.

ALTER TYPE public.deposit_status ADD VALUE IF NOT EXISTS 'success';

ALTER TABLE public.deposits
  ADD COLUMN IF NOT EXISTS payment_method TEXT,
  ADD COLUMN IF NOT EXISTS notes TEXT;
