CREATE TABLE IF NOT EXISTS public.contact_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category TEXT NOT NULL DEFAULT 'message' CHECK (category IN ('message', 'complaint')),
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  email TEXT NOT NULL CHECK (
    char_length(email) <= 320
    AND email ~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+[.][A-Z]{2,}$'
  ),
  subject TEXT NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 1 AND 160),
  message TEXT NOT NULL CHECK (char_length(btrim(message)) BETWEEN 1 AND 5000),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'read')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- CREATE TABLE IF NOT EXISTS does not update an older inbox table.
ALTER TABLE public.contact_messages
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'message'
    CHECK (category IN ('message', 'complaint'));
ALTER TABLE public.contact_messages
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.contact_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.contact_messages FROM PUBLIC, anon, authenticated;
GRANT INSERT ON public.contact_messages TO anon, authenticated;
GRANT SELECT ON public.contact_messages TO authenticated;
GRANT UPDATE (status) ON public.contact_messages TO authenticated;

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

DROP POLICY IF EXISTS "Admins can read contact messages" ON public.contact_messages;
CREATE POLICY "Admins can read contact messages"
  ON public.contact_messages FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Admins can mark contact messages read" ON public.contact_messages;
CREATE POLICY "Admins can mark contact messages read"
  ON public.contact_messages FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));
