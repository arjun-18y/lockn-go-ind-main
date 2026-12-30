-- Enforce booking intervals in Postgres as well as in the client. Locking the
-- parent locker row serializes competing reservations for the same locker.
CREATE OR REPLACE FUNCTION public.prevent_active_locker_overlap()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.booking_status <> 'active' THEN
    RETURN NEW;
  END IF;

  IF NEW.start_time IS NULL OR NEW.end_time IS NULL OR NEW.end_time <= NEW.start_time THEN
    RAISE EXCEPTION 'Booking end time must be after its start time';
  END IF;

  PERFORM 1 FROM public.lockers WHERE id = NEW.locker_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Locker not found';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.bookings b
    WHERE b.locker_id = NEW.locker_id
      AND b.booking_status = 'active'
      AND b.id IS DISTINCT FROM NEW.id
      AND b.start_time < NEW.end_time
      AND NEW.start_time < b.end_time
  ) THEN
    RAISE EXCEPTION 'Locker is already reserved for part of this time range';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.lockers l
    WHERE l.id = NEW.locker_id AND l.station_id = NEW.station_id
  ) THEN
    RAISE EXCEPTION 'Locker does not belong to the selected station';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_active_locker_overlap() FROM PUBLIC;

DROP TRIGGER IF EXISTS prevent_active_locker_overlap_trigger ON public.bookings;
DROP TRIGGER IF EXISTS prevent_active_locker_overlap_insert_trigger ON public.bookings;
DROP TRIGGER IF EXISTS prevent_active_locker_overlap_update_trigger ON public.bookings;
CREATE TRIGGER prevent_active_locker_overlap_insert_trigger
  BEFORE INSERT ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.prevent_active_locker_overlap();
CREATE TRIGGER prevent_active_locker_overlap_update_trigger
  BEFORE UPDATE OF locker_id, station_id, start_time, end_time, booking_status ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.prevent_active_locker_overlap();

CREATE INDEX IF NOT EXISTS bookings_user_created_idx
  ON public.bookings (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS bookings_station_status_time_idx
  ON public.bookings (station_id, booking_status, start_time, end_time);
CREATE INDEX IF NOT EXISTS bookings_locker_status_time_idx
  ON public.bookings (locker_id, booking_status, start_time, end_time);
CREATE INDEX IF NOT EXISTS lockers_station_size_status_idx
  ON public.lockers (station_id, size, status);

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
  IF p_start_time IS NULL OR p_end_time IS NULL OR p_end_time <= p_start_time THEN
    RAISE EXCEPTION 'Invalid booking time range';
  END IF;
  IF p_start_time < now() THEN
    RAISE EXCEPTION 'Booking start time cannot be in the past';
  END IF;

  RETURN QUERY
  SELECT l.id, l.station_id, l.locker_number, l.size, l.status, l.hourly_rate, l.daily_rate
  FROM public.lockers l
  JOIN public.stations s ON s.id = l.station_id
  WHERE l.station_id = p_station_id
    AND s.is_active = true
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

CREATE OR REPLACE FUNCTION public.get_station_availability()
RETURNS TABLE (
  station_id UUID,
  total_lockers BIGINT,
  available_lockers BIGINT,
  occupied_lockers BIGINT,
  reserved_lockers BIGINT,
  maintenance_lockers BIGINT
)
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.id,
    count(l.id),
    count(l.id) FILTER (
      WHERE l.status <> 'maintenance'
        AND NOT EXISTS (
          SELECT 1 FROM public.bookings b
          WHERE b.locker_id = l.id AND b.booking_status = 'active'
            AND b.start_time <= now() AND now() < b.end_time
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.bookings b
          WHERE b.locker_id = l.id AND b.booking_status = 'active'
            AND b.start_time > now()
        )

    ),
    count(l.id) FILTER (
      WHERE EXISTS (
        SELECT 1 FROM public.bookings b
        WHERE b.locker_id = l.id AND b.booking_status = 'active'
          AND b.start_time <= now() AND now() < b.end_time
      )
    ),
    count(l.id) FILTER (
      WHERE EXISTS (
        SELECT 1 FROM public.bookings b
        WHERE b.locker_id = l.id AND b.booking_status = 'active'
          AND b.start_time > now()
      )
    ),
    count(l.id) FILTER (WHERE l.status = 'maintenance')
  FROM public.stations s
  LEFT JOIN public.lockers l ON l.station_id = s.id
  WHERE s.is_active = true
  GROUP BY s.id;
$$;

REVOKE ALL ON FUNCTION public.get_station_availability() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_station_availability() TO anon, authenticated;

-- Keep locker status and realtime subscribers in sync whenever a booking changes.
CREATE OR REPLACE FUNCTION public.sync_locker_after_booking_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_locker_id UUID;
BEGIN
  v_locker_id := COALESCE(NEW.locker_id, OLD.locker_id);

  UPDATE public.lockers l
  SET current_booking_id = (
        SELECT b.id FROM public.bookings b
        WHERE b.locker_id = v_locker_id
          AND b.booking_status = 'active'
          AND b.start_time <= now()
          AND b.end_time > now()
        ORDER BY b.start_time
        LIMIT 1
      ),
      status = CASE
        WHEN l.status = 'maintenance' THEN 'maintenance'
        WHEN EXISTS (
          SELECT 1 FROM public.bookings b
          WHERE b.locker_id = v_locker_id
            AND b.booking_status = 'active'
            AND b.start_time <= now()
            AND b.end_time > now()
        ) THEN 'booked'
        ELSE 'available'
      END,
      updated_at = now()
  WHERE l.id = v_locker_id;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_locker_after_booking_change() FROM PUBLIC;
DROP TRIGGER IF EXISTS sync_locker_after_booking_change_trigger ON public.bookings;
CREATE TRIGGER sync_locker_after_booking_change_trigger
  AFTER INSERT OR UPDATE OR DELETE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.sync_locker_after_booking_change();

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
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_station_id IS NULL OR v_locker_size = '' THEN
    RAISE EXCEPTION 'Station and locker size are required';
  END IF;
  IF p_start_time IS NULL OR p_end_time IS NULL OR p_end_time <= p_start_time THEN
    RAISE EXCEPTION 'Invalid booking time range';
  END IF;
  IF p_start_time < now() THEN
    RAISE EXCEPTION 'Booking start time cannot be in the past';
  END IF;
  IF p_duration_type NOT IN ('hourly', 'daily') THEN
    RAISE EXCEPTION 'Invalid duration type';
  END IF;

  v_seconds := EXTRACT(EPOCH FROM (p_end_time - p_start_time));
  IF p_duration_type = 'hourly' THEN
    IF mod(v_seconds, 3600) <> 0 THEN
      RAISE EXCEPTION 'Hourly bookings must use whole-hour durations';
    END IF;
    v_units := v_seconds / 3600;
  ELSE
    IF mod(v_seconds, 86400) <> 0 THEN
      RAISE EXCEPTION 'Daily bookings must use whole-day durations';
    END IF;
    v_units := v_seconds / 86400;
  END IF;
  IF v_units < 1 OR v_units > 30 THEN
    RAISE EXCEPTION 'Booking duration must be between 1 and 30 units';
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
      WHERE b.locker_id = l.id
        AND b.booking_status = 'active'
        AND b.start_time < p_end_time
        AND p_start_time < b.end_time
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

  -- The client-supplied amount and PIN are deliberately ignored.
  v_pin_code := lpad(
    (('x' || substr(replace(gen_random_uuid()::TEXT, '-', ''), 1, 8))::bit(32)::BIGINT % 1000000)::TEXT,
    6,
    '0'
  );

  INSERT INTO public.bookings (
    user_id, locker_id, station_id, start_time, end_time,
    duration_type, amount, payment_status, booking_status, pin_code
  )
  VALUES (
    v_user_id, v_locker.id, v_locker.station_id, p_start_time, p_end_time,
    p_duration_type, v_amount, 'pending', 'active', v_pin_code
  )
  RETURNING * INTO v_booking;

  INSERT INTO public.payments (booking_id, user_id, amount, payment_method, status)
  VALUES (v_booking.id, v_user_id, v_amount, 'not_integrated', 'pending');

  RETURN jsonb_build_object(
    'booking_id', v_booking.id,
    'locker_id', v_locker.id,
    'locker_number', v_locker.locker_number,
    'locker_size', v_locker.size,
    'amount', v_amount,
    'payment_status', 'pending',
    'booking_status', 'active',
    'pin_code', v_pin_code
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_locker_booking(UUID, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, NUMERIC, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reserve_locker_booking(UUID, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, NUMERIC, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_booking(p_booking_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_booking public.bookings%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_booking
  FROM public.bookings
  WHERE id = p_booking_id AND user_id = v_user_id AND booking_status = 'active'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active booking not found';
  END IF;
  IF v_booking.start_time <= now() THEN
    RAISE EXCEPTION 'A booking cannot be cancelled after its start time';
  END IF;

  UPDATE public.bookings
  SET booking_status = 'cancelled', updated_at = now()
  WHERE id = p_booking_id;

  INSERT INTO public.notifications (user_id, message, type, is_read)
  VALUES (v_user_id, 'Your booking was cancelled. No payment refund was processed.', 'booking', false);

  RETURN jsonb_build_object(
    'booking_id', p_booking_id,
    'refund_amount', 0,
    'payment_status', v_booking.payment_status
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.extend_booking(p_booking_id UUID, p_units INTEGER)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_booking public.bookings%ROWTYPE;
  v_locker public.lockers%ROWTYPE;
  v_interval INTERVAL;
  v_extra_amount NUMERIC(10, 2);
  v_new_end_time TIMESTAMPTZ;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_units IS NULL OR p_units < 1 OR p_units > 30 THEN
    RAISE EXCEPTION 'Extension must be between 1 and 30 units';
  END IF;

  SELECT * INTO v_booking
  FROM public.bookings
  WHERE id = p_booking_id AND user_id = v_user_id AND booking_status = 'active'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active booking not found';
  END IF;
  IF v_booking.end_time <= now() THEN
    RAISE EXCEPTION 'Cannot extend an expired booking';
  END IF;

  SELECT * INTO v_locker FROM public.lockers WHERE id = v_booking.locker_id FOR UPDATE;
  IF v_booking.duration_type = 'hourly' THEN
    v_interval := make_interval(hours => p_units);
    v_extra_amount := round(v_locker.hourly_rate * p_units, 2);
  ELSIF v_booking.duration_type = 'daily' THEN
    v_interval := make_interval(days => p_units);
    v_extra_amount := round(v_locker.daily_rate * p_units, 2);
  ELSE
    RAISE EXCEPTION 'Unsupported duration type';
  END IF;

  v_new_end_time := v_booking.end_time + v_interval;
  IF EXISTS (
    SELECT 1 FROM public.bookings b
    WHERE b.locker_id = v_booking.locker_id
      AND b.id <> v_booking.id
      AND b.booking_status = 'active'
      AND b.start_time < v_new_end_time
      AND v_booking.end_time < b.end_time
  ) THEN
    RAISE EXCEPTION 'The extension overlaps another reservation';
  END IF;

  UPDATE public.bookings
  SET end_time = v_new_end_time,
      amount = amount + v_extra_amount,
      updated_at = now()
  WHERE id = p_booking_id;

  INSERT INTO public.payments (booking_id, user_id, amount, payment_method, status)
  VALUES (p_booking_id, v_user_id, v_extra_amount, 'not_integrated', 'pending');

  RETURN jsonb_build_object(
    'booking_id', p_booking_id,
    'new_end_time', v_new_end_time,
    'extra_amount', v_extra_amount
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.process_booking_expiries()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  WITH expired AS (
    UPDATE public.bookings b
    SET booking_status = 'completed', updated_at = now()
    WHERE b.booking_status = 'active' AND b.end_time <= now()
    RETURNING b.id, b.user_id
  ), notices AS (
    INSERT INTO public.notifications (user_id, message, type, is_read)
    SELECT e.user_id, 'Your locker booking has completed at its scheduled end time.', 'booking', false
    FROM expired e
    RETURNING id
  )
  SELECT count(*) INTO v_count FROM expired;

  UPDATE public.lockers l
  SET current_booking_id = (
        SELECT b.id FROM public.bookings b
        WHERE b.locker_id = l.id AND b.booking_status = 'active'
          AND b.start_time <= now() AND now() < b.end_time
        ORDER BY b.start_time LIMIT 1
      ),
      status = CASE
        WHEN l.status = 'maintenance' THEN 'maintenance'
        WHEN EXISTS (
          SELECT 1 FROM public.bookings b
          WHERE b.locker_id = l.id AND b.booking_status = 'active'
            AND b.start_time <= now() AND now() < b.end_time
        ) THEN 'booked'
        ELSE 'available'
      END,
      updated_at = now()
  WHERE l.status <> 'maintenance';

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_booking(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.extend_booking(UUID, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.process_booking_expiries() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cancel_booking(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.extend_booking(UUID, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.process_booking_expiries() TO authenticated;
