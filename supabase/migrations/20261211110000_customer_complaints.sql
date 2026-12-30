-- Add complaint support to an existing contact inbox installation.
ALTER TABLE public.contact_messages
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'message'
    CHECK (category IN ('message', 'complaint'));

ALTER TABLE public.contact_messages
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;

DROP POLICY IF EXISTS "Public can submit contact messages" ON public.contact_messages;
CREATE POLICY "Public can submit contact messages"
  ON public.contact_messages FOR INSERT TO anon, authenticated
  WITH CHECK (
    name = btrim(name)
    AND email = btrim(email)
    AND subject = btrim(subject)
    AND message = btrim(message)
    AND (
      (category = 'message' AND user_id IS NULL)
      OR (
        category = 'complaint'
        AND auth.uid() IS NOT NULL
        AND user_id = auth.uid()
        AND lower(email) = lower(auth.jwt() ->> 'email')
        AND public.has_role(auth.uid(), 'user'::public.app_role)
      )
    )
  );
