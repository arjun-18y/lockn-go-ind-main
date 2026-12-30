-- Retire partner access. Existing partner accounts become normal customers.
INSERT INTO public.user_roles (user_id, role)
SELECT affected.user_id, 'user'::public.app_role
FROM (
  SELECT user_id
  FROM public.user_roles
  WHERE role = 'partner'::public.app_role
  UNION
  SELECT user_id
  FROM public.station_partner_assignments
) AS affected
ON CONFLICT (user_id, role) DO NOTHING;

DELETE FROM public.user_roles
WHERE role = 'partner'::public.app_role;

DROP POLICY IF EXISTS "Partners can view assigned stations" ON public.stations;
DROP POLICY IF EXISTS "Partners can view assigned bookings" ON public.bookings;
DROP POLICY IF EXISTS "Partners can view assigned booking customers" ON public.profiles;

DROP FUNCTION IF EXISTS public.admin_assign_station_partner(UUID, UUID, BOOLEAN);
DROP FUNCTION IF EXISTS public.partner_set_locker_status(UUID, TEXT);
DROP TABLE IF EXISTS public.station_partner_assignments;

CREATE OR REPLACE FUNCTION public.can_access_customer_dashboard(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_user_id = auth.uid()
    AND (
      public.has_role(auth.uid(), 'admin'::public.app_role)
      OR public.has_role(auth.uid(), 'user'::public.app_role)
    );
$$;

REVOKE ALL ON FUNCTION public.can_access_customer_dashboard(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_access_customer_dashboard(UUID) TO authenticated;

-- PostgreSQL enum values cannot be removed in-place. The legacy 'partner'
-- value remains unused; all partner roles, assignments, functions, and policies
-- are removed by this migration.
