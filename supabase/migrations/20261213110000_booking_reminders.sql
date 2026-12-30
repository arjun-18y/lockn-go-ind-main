CREATE TABLE IF NOT EXISTS public.booking_reminder_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  reminder_type TEXT NOT NULL CHECK (reminder_type IN ('before_start', 'before_end')),
  scheduled_for TIMESTAMPTZ NOT NULL,
  delivery_status TEXT NOT NULL CHECK (delivery_status IN ('sending', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (booking_id, reminder_type, scheduled_for)
);

ALTER TABLE public.booking_reminder_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.booking_reminder_deliveries FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.booking_reminder_deliveries TO service_role;

CREATE OR REPLACE FUNCTION public.claim_booking_reminder(
  p_booking_id UUID,
  p_reminder_type TEXT,
  p_scheduled_for TIMESTAMPTZ,
  p_lead_time_minutes INTEGER DEFAULT 30
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
  v_is_due BOOLEAN := false;
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required';
  END IF;
  IF p_reminder_type NOT IN ('before_start', 'before_end') THEN
    RAISE EXCEPTION 'Invalid booking reminder type';
  END IF;
  IF p_lead_time_minutes IS NULL OR p_lead_time_minutes < 1 OR p_lead_time_minutes > 1440 THEN
    RAISE EXCEPTION 'Reminder lead time must be between 1 and 1440 minutes';
  END IF;

  SELECT CASE p_reminder_type
    WHEN 'before_start' THEN start_time = p_scheduled_for
      AND start_time > now()
      AND start_time <= now() + make_interval(mins => p_lead_time_minutes)
    WHEN 'before_end' THEN end_time = p_scheduled_for
      AND end_time > now()
      AND end_time <= now() + make_interval(mins => p_lead_time_minutes)
    ELSE false
  END INTO v_is_due
  FROM public.bookings
  WHERE id = p_booking_id AND booking_status = 'active';

  IF NOT COALESCE(v_is_due, false) THEN
    RETURN false;
  END IF;

  INSERT INTO public.booking_reminder_deliveries (
    booking_id, reminder_type, scheduled_for, delivery_status
  ) VALUES (p_booking_id, p_reminder_type, p_scheduled_for, 'sending')
  ON CONFLICT (booking_id, reminder_type, scheduled_for) DO UPDATE
    SET delivery_status = 'sending', attempts = public.booking_reminder_deliveries.attempts + 1, updated_at = now()
    WHERE public.booking_reminder_deliveries.delivery_status = 'failed'
       OR (public.booking_reminder_deliveries.delivery_status = 'sending'
           AND public.booking_reminder_deliveries.updated_at < now() - interval '10 minutes')
  RETURNING id INTO v_id;

  RETURN v_id IS NOT NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_booking_reminder(
  p_booking_id UUID,
  p_reminder_type TEXT,
  p_scheduled_for TIMESTAMPTZ,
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

  UPDATE public.booking_reminder_deliveries
  SET delivery_status = CASE WHEN p_sent THEN 'sent' ELSE 'failed' END,
      updated_at = now()
  WHERE booking_id = p_booking_id
    AND reminder_type = p_reminder_type
    AND scheduled_for = p_scheduled_for
    AND delivery_status = 'sending';
END;
$$;

REVOKE ALL ON FUNCTION public.claim_booking_reminder(UUID, TEXT, TIMESTAMPTZ, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_booking_reminder(UUID, TEXT, TIMESTAMPTZ, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_booking_reminder(UUID, TEXT, TIMESTAMPTZ, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_booking_reminder(UUID, TEXT, TIMESTAMPTZ, BOOLEAN) TO service_role;
