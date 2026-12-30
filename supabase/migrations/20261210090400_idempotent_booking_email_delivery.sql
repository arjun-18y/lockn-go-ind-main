CREATE TABLE IF NOT EXISTS public.booking_email_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  booking_status TEXT NOT NULL CHECK (booking_status IN ('active', 'cancelled', 'completed')),
  delivery_status TEXT NOT NULL CHECK (delivery_status IN ('sending', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (booking_id, booking_status)
);

ALTER TABLE public.booking_email_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.booking_email_deliveries FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.booking_email_deliveries TO service_role;

CREATE OR REPLACE FUNCTION public.claim_booking_email(p_booking_id UUID, p_booking_status TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required';
  END IF;
  IF p_booking_status NOT IN ('active', 'cancelled', 'completed') OR NOT EXISTS (
    SELECT 1 FROM public.bookings
    WHERE id = p_booking_id AND booking_status = p_booking_status
  ) THEN
    RAISE EXCEPTION 'Booking status changed or booking was not found';
  END IF;

  INSERT INTO public.booking_email_deliveries (booking_id, booking_status, delivery_status)
  VALUES (p_booking_id, p_booking_status, 'sending')
  ON CONFLICT (booking_id, booking_status) DO UPDATE
    SET delivery_status = 'sending', attempts = public.booking_email_deliveries.attempts + 1, updated_at = now()
    WHERE public.booking_email_deliveries.delivery_status = 'failed'
       OR (public.booking_email_deliveries.delivery_status = 'sending'
           AND public.booking_email_deliveries.updated_at < now() - interval '10 minutes')
  RETURNING id INTO v_id;

  RETURN v_id IS NOT NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_booking_email(
  p_booking_id UUID,
  p_booking_status TEXT,
  p_sent BOOLEAN
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required';
  END IF;
  UPDATE public.booking_email_deliveries
  SET delivery_status = CASE WHEN p_sent THEN 'sent' ELSE 'failed' END,
      updated_at = now()
  WHERE booking_id = p_booking_id
    AND booking_status = p_booking_status
    AND delivery_status = 'sending';
END;
$$;

REVOKE ALL ON FUNCTION public.claim_booking_email(UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_booking_email(UUID, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_booking_email(UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_booking_email(UUID, TEXT, BOOLEAN) TO service_role;
