-- Run this manually in the Supabase SQL Editor for the intended project.
-- This permanently deletes all booking history and associated payment/email-delivery rows.
-- Stations, lockers, users, and complaints are preserved. Complaint booking links become NULL.

BEGIN;

SELECT count(*) AS bookings_to_delete
FROM public.bookings;

DELETE FROM public.bookings;

COMMIT;
