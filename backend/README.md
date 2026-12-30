# LockNGo Spring Boot Backend

This Java 17 backend sends booking status emails and scheduled booking reminders through Gmail SMTP. Frontend booking and account data use Supabase directly.

For complete setup instructions, including safe PowerShell prompts for the database password and Gmail App Password, see [`../SETUP.md`](../SETUP.md).

The email endpoints are `POST /api/email/booking-confirmation`, `POST /api/email/booking-status`, and `POST /api/email/booking-extension`. Send only `{ "bookingId": "<uuid>" }` plus the signed-in Supabase bearer token. The backend verifies that token, loads the booking from Supabase with its server-only key, and records idempotent delivery status. A scheduled task checks every minute and sends reminders 30 minutes before each active booking starts and ends. The backend must stay running for reminders to be sent. Apply `20261213110000_booking_reminders.sql` before enabling them. Set `PORT=8082` for local development to match the frontend's `VITE_BACKEND_URL`.

See the root [SETUP.md](../SETUP.md) for required Supabase, SMTP, CORS and database environment variables.

Never commit database passwords or Gmail App Passwords.
