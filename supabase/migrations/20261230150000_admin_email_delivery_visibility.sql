-- Allow administrators to review email delivery outcomes from the dashboard.
-- Service-role access used by the email backend remains unchanged.
GRANT SELECT ON public.booking_email_deliveries TO authenticated;
GRANT SELECT ON public.booking_reminder_deliveries TO authenticated;

DROP POLICY IF EXISTS "Admins can read booking email deliveries" ON public.booking_email_deliveries;
CREATE POLICY "Admins can read booking email deliveries"
  ON public.booking_email_deliveries
  FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Admins can read booking reminder deliveries" ON public.booking_reminder_deliveries;
CREATE POLICY "Admins can read booking reminder deliveries"
  ON public.booking_reminder_deliveries
  FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));
