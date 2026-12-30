ALTER TABLE public.contact_messages
  ADD COLUMN IF NOT EXISTS complaint_status TEXT;

UPDATE public.contact_messages
SET complaint_status = 'submitted'
WHERE category = 'complaint'
  AND complaint_status IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'contact_messages_complaint_status_check'
      AND conrelid = 'public.contact_messages'::regclass
  ) THEN
    ALTER TABLE public.contact_messages
      ADD CONSTRAINT contact_messages_complaint_status_check
      CHECK (
        (category = 'message' AND complaint_status IS NULL)
        OR (category = 'complaint' AND complaint_status IN ('submitted', 'in_progress', 'resolved'))
      );
  END IF;
END $$;

GRANT UPDATE (complaint_status) ON public.contact_messages TO authenticated;

DROP POLICY IF EXISTS "Public can submit contact messages" ON public.contact_messages;
CREATE POLICY "Public can submit contact messages"
  ON public.contact_messages FOR INSERT TO anon, authenticated
  WITH CHECK (
    name = btrim(name)
    AND email = btrim(email)
    AND subject = btrim(subject)
    AND message = btrim(message)
    AND (
      (category = 'message' AND user_id IS NULL AND booking_id IS NULL AND complaint_status IS NULL)
      OR (
        category = 'complaint'
        AND complaint_status = 'submitted'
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

DROP POLICY IF EXISTS "Customers can read their own complaints" ON public.contact_messages;
CREATE POLICY "Customers can read their own complaints"
  ON public.contact_messages FOR SELECT TO authenticated
  USING (
    category = 'complaint'
    AND user_id = auth.uid()
    AND public.has_role(auth.uid(), 'user'::public.app_role)
  );
