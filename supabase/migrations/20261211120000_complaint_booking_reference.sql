-- Attach a complaint to an optional booking owned by the submitting customer.
ALTER TABLE public.contact_messages
  ADD COLUMN IF NOT EXISTS booking_id UUID
    REFERENCES public.bookings(id) ON DELETE SET NULL;

DROP POLICY IF EXISTS "Public can submit contact messages" ON public.contact_messages;
CREATE POLICY "Public can submit contact messages"
  ON public.contact_messages FOR INSERT TO anon, authenticated
  WITH CHECK (
    name = btrim(name)
    AND email = btrim(email)
    AND subject = btrim(subject)
    AND message = btrim(message)
    AND (
      (category = 'message' AND user_id IS NULL AND booking_id IS NULL)
      OR (
        category = 'complaint'
        AND auth.uid() IS NOT NULL
        AND user_id = auth.uid()
        AND lower(email) = lower(auth.jwt() ->> 'email')
        AND public.has_role(auth.uid(), 'user'::public.app_role)
        AND (
          booking_id IS NULL
          OR EXISTS (
            SELECT 1
            FROM public.bookings AS customer_booking
            WHERE customer_booking.id = booking_id
              AND customer_booking.user_id = auth.uid()
          )
        )
      )
    )
  );
