-- Stations in this project are in India. Times entered in the app are interpreted
-- in each station's configured timezone; timestamptz continues to be stored in UTC.
ALTER TABLE public.stations
  ADD COLUMN IF NOT EXISTS opens_at TIME NOT NULL DEFAULT TIME '09:00',
  ADD COLUMN IF NOT EXISTS closes_at TIME NOT NULL DEFAULT TIME '18:00',
  ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'stations_operating_hours_valid'
      AND conrelid = 'public.stations'::regclass
  ) THEN
    ALTER TABLE public.stations
      ADD CONSTRAINT stations_operating_hours_valid CHECK (opens_at < closes_at);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.is_valid_station_booking_window(
  p_station_id UUID,
  p_start_time TIMESTAMPTZ,
  p_end_time TIMESTAMPTZ
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_opens_at TIME;
  v_closes_at TIME;
  v_timezone TEXT;
  v_start_local TIMESTAMP;
  v_end_local TIMESTAMP;
BEGIN
  SELECT opens_at, closes_at, timezone
  INTO v_opens_at, v_closes_at, v_timezone
  FROM public.stations
  WHERE id = p_station_id AND is_active = true;

  IF NOT FOUND OR p_start_time IS NULL OR p_end_time IS NULL OR p_end_time <= p_start_time THEN
    RETURN FALSE;
  END IF;
  IF p_start_time < now() THEN
    RETURN FALSE;
  END IF;

  v_start_local := p_start_time AT TIME ZONE v_timezone;
  v_end_local := p_end_time AT TIME ZONE v_timezone;

  RETURN extract(minute FROM v_start_local)::INTEGER % 30 = 0
    AND extract(second FROM v_start_local) = 0
    AND extract(minute FROM v_end_local)::INTEGER % 30 = 0
    AND extract(second FROM v_end_local) = 0
    AND v_start_local::TIME >= v_opens_at
    AND v_start_local::TIME < v_closes_at
    AND v_end_local::TIME >= v_opens_at
    AND v_end_local::TIME <= v_closes_at;
END;
$$;

REVOKE ALL ON FUNCTION public.is_valid_station_booking_window(UUID, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_valid_station_booking_window(UUID, TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated;

CREATE OR REPLACE FUNCTION public.can_access_customer_dashboard(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_user_id = auth.uid()
    AND (
      public.has_role(auth.uid(), 'admin')
      OR (public.has_role(auth.uid(), 'user') AND NOT public.has_role(auth.uid(), 'partner'))
    );
$$;

REVOKE ALL ON FUNCTION public.can_access_customer_dashboard(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_access_customer_dashboard(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_available_lockers(
  p_station_id UUID,
  p_start_time TIMESTAMPTZ,
  p_end_time TIMESTAMPTZ
)
RETURNS TABLE (
  id UUID,
  station_id UUID,
  locker_number TEXT,
  size TEXT,
  status TEXT,
  hourly_rate NUMERIC,
  daily_rate NUMERIC
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_valid_station_booking_window(p_station_id, p_start_time, p_end_time) THEN
    RAISE EXCEPTION 'Choose 30-minute times within the station operating hours';
  END IF;

  RETURN QUERY
  SELECT l.id, l.station_id, l.locker_number, l.size, l.status, l.hourly_rate, l.daily_rate
  FROM public.lockers l
  WHERE l.station_id = p_station_id
    AND l.status <> 'maintenance'
    AND NOT EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.locker_id = l.id
        AND b.booking_status = 'active'
        AND b.start_time < p_end_time
        AND p_start_time < b.end_time
    )
  ORDER BY l.size, l.locker_number;
END;
$$;

REVOKE ALL ON FUNCTION public.get_available_lockers(UUID, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_available_lockers(UUID, TIMESTAMPTZ, TIMESTAMPTZ) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.reserve_locker_booking(
  p_station_id UUID,
  p_locker_size TEXT,
  p_start_time TIMESTAMPTZ,
  p_end_time TIMESTAMPTZ,
  p_duration_type TEXT,
  p_amount NUMERIC,
  p_pin_code TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_locker public.lockers%ROWTYPE;
  v_booking public.bookings%ROWTYPE;
  v_locker_size TEXT := lower(trim(COALESCE(p_locker_size, '')));
  v_units NUMERIC;
  v_amount NUMERIC(10, 2);
  v_pin_code TEXT;
  v_seconds NUMERIC;
BEGIN
  IF v_user_id IS NULL OR NOT public.can_access_customer_dashboard(v_user_id) THEN
    RAISE EXCEPTION 'Customer access required';
  END IF;
  IF p_station_id IS NULL OR v_locker_size = '' THEN
    RAISE EXCEPTION 'Station and locker size are required';
  END IF;
  IF NOT public.is_valid_station_booking_window(p_station_id, p_start_time, p_end_time) THEN
    RAISE EXCEPTION 'Choose 30-minute times within the station operating hours';
  END IF;
  IF p_duration_type IS NULL OR p_duration_type NOT IN ('hourly', 'daily') THEN
    RAISE EXCEPTION 'Invalid duration type';
  END IF;

  v_seconds := EXTRACT(EPOCH FROM (p_end_time - p_start_time));
  IF mod(v_seconds, 1800) <> 0 THEN
    RAISE EXCEPTION 'Bookings must use 30-minute increments';
  END IF;
  IF p_duration_type = 'hourly' THEN
    -- Customer requested pro-rated hourly billing: each 30 minutes is half the hourly rate.
    v_units := v_seconds / 3600;
  ELSE
    v_units := ceil(v_seconds / 86400);
  END IF;
  IF (p_duration_type = 'hourly' AND (v_units < 0.5 OR v_units > 30))
     OR (p_duration_type = 'daily' AND (v_units < 1 OR v_units > 30)) THEN
    RAISE EXCEPTION 'Hourly bookings must be at least 30 minutes; bookings cannot exceed 30 billed units';
  END IF;

  SELECT l.* INTO v_locker
  FROM public.lockers l
  JOIN public.stations s ON s.id = l.station_id
  WHERE l.station_id = p_station_id
    AND l.size = v_locker_size
    AND l.status <> 'maintenance'
    AND s.is_active = true
    AND NOT EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.locker_id = l.id AND b.booking_status = 'active'
        AND b.start_time < p_end_time AND p_start_time < b.end_time
    )
  ORDER BY l.locker_number
  FOR UPDATE OF l SKIP LOCKED
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No lockers available for the selected time and size';
  END IF;

  IF p_duration_type = 'hourly' THEN
    v_amount := round(v_locker.hourly_rate * v_units, 2);
  ELSE
    v_amount := round(v_locker.daily_rate * v_units, 2);
  END IF;
  v_pin_code := lpad(
    (('x' || substr(replace(gen_random_uuid()::TEXT, '-', ''), 1, 8))::bit(32)::BIGINT % 1000000)::TEXT,
    6, '0'
  );

  INSERT INTO public.bookings (
    user_id, locker_id, station_id, start_time, end_time,
    duration_type, amount, payment_status, booking_status, pin_code
  ) VALUES (
    v_user_id, v_locker.id, v_locker.station_id, p_start_time, p_end_time,
    p_duration_type, v_amount, 'pending', 'active', v_pin_code
  ) RETURNING * INTO v_booking;

  INSERT INTO public.payments (booking_id, user_id, amount, payment_method, status)
  VALUES (v_booking.id, v_user_id, v_amount, 'not_integrated', 'pending');

  RETURN jsonb_build_object(
    'booking_id', v_booking.id, 'locker_id', v_locker.id,
    'locker_number', v_locker.locker_number, 'locker_size', v_locker.size,
    'amount', v_amount, 'payment_status', 'pending',
    'booking_status', 'active', 'pin_code', v_pin_code
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_locker_booking(UUID, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, NUMERIC, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reserve_locker_booking(UUID, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, NUMERIC, TEXT) TO authenticated;
