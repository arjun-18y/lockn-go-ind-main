-- Partner assignments are scoped to a station and can only be changed by admins.
CREATE TABLE IF NOT EXISTS public.station_partner_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  station_id UUID NOT NULL REFERENCES public.stations(id) ON DELETE CASCADE,
  assigned_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, station_id)
);

CREATE INDEX IF NOT EXISTS station_partner_assignments_station_user_idx
  ON public.station_partner_assignments (station_id, user_id);

ALTER TABLE public.station_partner_assignments ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.station_partner_assignments TO authenticated;

-- A caller may inspect only their own role membership. Admin access to the full
-- user_roles table is supplied by its existing admin policy.
CREATE OR REPLACE FUNCTION public.has_role(_user_id UUID, _role public.app_role)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT _user_id IS NOT NULL
    AND _user_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.user_roles
      WHERE user_id = auth.uid()
        AND role = _role
    );
$$;

REVOKE ALL ON FUNCTION public.has_role(UUID, public.app_role) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_role(UUID, public.app_role) TO anon, authenticated;

DROP POLICY IF EXISTS "Admins can manage partner assignments" ON public.station_partner_assignments;
CREATE POLICY "Admins can manage partner assignments"
  ON public.station_partner_assignments FOR ALL
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Partners can view their assignments" ON public.station_partner_assignments;
CREATE POLICY "Partners can view their assignments"
  ON public.station_partner_assignments FOR SELECT
  USING (auth.uid() = user_id AND public.has_role(auth.uid(), 'partner'));

DROP POLICY IF EXISTS "Partners can view assigned stations" ON public.stations;
CREATE POLICY "Partners can view assigned stations"
  ON public.stations FOR SELECT
  USING (
    public.has_role(auth.uid(), 'partner')
    AND EXISTS (
      SELECT 1
      FROM public.station_partner_assignments spa
      WHERE spa.user_id = auth.uid()
        AND spa.station_id = stations.id
    )
  );

DROP POLICY IF EXISTS "Partners can view assigned bookings" ON public.bookings;
CREATE POLICY "Partners can view assigned bookings"
  ON public.bookings FOR SELECT
  USING (
    public.has_role(auth.uid(), 'partner')
    AND EXISTS (
      SELECT 1
      FROM public.station_partner_assignments spa
      WHERE spa.user_id = auth.uid()
        AND spa.station_id = bookings.station_id
    )
  );

DROP POLICY IF EXISTS "Admins can view all profiles" ON public.profiles;
CREATE POLICY "Admins can view all profiles"
  ON public.profiles FOR SELECT
  USING (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Partners can view assigned booking customers" ON public.profiles;
CREATE POLICY "Partners can view assigned booking customers"
  ON public.profiles FOR SELECT
  USING (
    public.has_role(auth.uid(), 'partner')
    AND EXISTS (
      SELECT 1 FROM public.bookings b
      JOIN public.station_partner_assignments spa
        ON spa.station_id = b.station_id AND spa.user_id = auth.uid()
      WHERE b.user_id = profiles.id
    )
  );

-- Users must use the validated database functions for booking and payment
-- writes. Direct row updates allowed arbitrary price/status changes.
DROP POLICY IF EXISTS "Users can create their own bookings" ON public.bookings;
DROP POLICY IF EXISTS "Users can update their own bookings" ON public.bookings;
DROP POLICY IF EXISTS "Users can create their own payments" ON public.payments;
DROP POLICY IF EXISTS "System can create notifications" ON public.notifications;

CREATE OR REPLACE FUNCTION public.admin_assign_station_partner(
  p_user_id UUID,
  p_station_id UUID,
  p_assigned BOOLEAN
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Administrator access required';
  END IF;
  IF p_user_id IS NULL OR p_station_id IS NULL THEN
    RAISE EXCEPTION 'Partner and station are required';
  END IF;

  IF p_assigned THEN
    INSERT INTO public.user_roles (user_id, role)
    VALUES (p_user_id, 'partner')
    ON CONFLICT (user_id, role) DO NOTHING;

    INSERT INTO public.station_partner_assignments (user_id, station_id, assigned_by)
    VALUES (p_user_id, p_station_id, auth.uid())
    ON CONFLICT (user_id, station_id) DO NOTHING;
  ELSE
    DELETE FROM public.station_partner_assignments
    WHERE user_id = p_user_id AND station_id = p_station_id;

    IF NOT EXISTS (
      SELECT 1 FROM public.station_partner_assignments WHERE user_id = p_user_id
    ) THEN
      DELETE FROM public.user_roles
      WHERE user_id = p_user_id AND role = 'partner';
    END IF;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_assign_station_partner(UUID, UUID, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_assign_station_partner(UUID, UUID, BOOLEAN) TO authenticated;

CREATE OR REPLACE FUNCTION public.partner_set_locker_status(
  p_locker_id UUID,
  p_status TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_station_id UUID;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'partner') THEN
    RAISE EXCEPTION 'Storage partner access required';
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('available', 'maintenance') THEN
    RAISE EXCEPTION 'Partners may set lockers to available or maintenance';
  END IF;

  SELECT station_id INTO v_station_id
  FROM public.lockers
  WHERE id = p_locker_id
  FOR UPDATE;

  IF NOT FOUND OR NOT EXISTS (
    SELECT 1
    FROM public.station_partner_assignments
    WHERE user_id = auth.uid() AND station_id = v_station_id
  ) THEN
    RAISE EXCEPTION 'Locker is outside your assigned station';
  END IF;

  IF p_status = 'maintenance' AND EXISTS (
    SELECT 1 FROM public.bookings
    WHERE locker_id = p_locker_id
      AND booking_status = 'active'
      AND end_time > now()
  ) THEN
    RAISE EXCEPTION 'A locker with an active or upcoming booking cannot be put into maintenance';
  END IF;

  UPDATE public.lockers
  SET status = CASE
        WHEN EXISTS (
          SELECT 1 FROM public.bookings
          WHERE locker_id = p_locker_id
            AND booking_status = 'active'
            AND start_time <= now()
            AND end_time > now()
        ) THEN 'booked'
        ELSE p_status
      END,
      current_booking_id = CASE
        WHEN EXISTS (
          SELECT 1 FROM public.bookings
          WHERE locker_id = p_locker_id
            AND booking_status = 'active'
            AND start_time <= now()
            AND end_time > now()
        ) THEN (
          SELECT id FROM public.bookings
          WHERE locker_id = p_locker_id
            AND booking_status = 'active'
            AND start_time <= now()
            AND end_time > now()
          ORDER BY start_time
          LIMIT 1
        )
        ELSE NULL
      END,
      updated_at = now()
  WHERE id = p_locker_id;
END;
$$;

REVOKE ALL ON FUNCTION public.partner_set_locker_status(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.partner_set_locker_status(UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_set_booking_status(
  p_booking_id UUID,
  p_status TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_locker_id UUID;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Administrator access required';
  END IF;
  IF p_status NOT IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Unsupported booking status';
  END IF;

  SELECT locker_id INTO v_locker_id
  FROM public.bookings
  WHERE id = p_booking_id AND booking_status = 'active'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active booking not found';
  END IF;

  UPDATE public.bookings
  SET booking_status = p_status, updated_at = now()
  WHERE id = p_booking_id;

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
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_booking_status(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_set_booking_status(UUID, TEXT) TO authenticated;
