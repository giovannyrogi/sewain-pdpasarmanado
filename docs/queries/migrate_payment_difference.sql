-- Run before deploying the payment-difference application code.
-- Validate payment/approval and tenant/location reports in development before VPS deployment.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS payment_difference NUMERIC(18,2),
  ADD COLUMN IF NOT EXISTS difference_reason TEXT;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'payments'::regclass AND conname = 'payments_difference_valid') THEN
    ALTER TABLE payments ADD CONSTRAINT payments_difference_valid CHECK (
      (payment_difference IS NULL AND difference_reason IS NULL)
      OR (payment_difference IS NOT NULL AND payment_difference >= 0
        AND amount IS NOT NULL AND amount <> 'NaN'::numeric
        AND payment_difference < amount
        AND payment_difference <> 'NaN'::numeric
        AND ((payment_difference = 0 AND difference_reason IS NULL)
          OR (payment_difference > 0 AND difference_reason IS NOT NULL
            AND length(btrim(difference_reason)) BETWEEN 1 AND 1000)))
    );
  END IF;
END;
$$;
COMMIT;
