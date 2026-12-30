# LockNGo Local Setup

This guide covers the React frontend, Supabase project, and optional Spring Boot email backend.

## Requirements

- Node.js and npm
- Java 17
- Maven
- A Supabase project for authentication and app data
- A Gmail account with 2-Step Verification and an App Password, if booking emails are needed

## 1. Install frontend dependencies

Open PowerShell in the project folder. For the current workspace, run:

```powershell
Set-Location "E:\project\mca sem1\lockn-go-ind-main"
npm.cmd install
```

Install dependencies once, and again after pulling changes to `package.json` or `package-lock.json`. On Windows, use `npm.cmd` if PowerShell blocks the `npm` script.

## 2. Configure Supabase

Create or select a Supabase project. In **Project Settings > API Keys**, copy the Project URL and the **publishable** key. The legacy `anon` key also works. Never use a `service_role` or `secret` key in the frontend.

Copy `.env.example` to `.env` in the repository root, then set your own project's values. Do not commit `.env`:

```env
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<publishable-key-or-legacy-anon-key>
VITE_BACKEND_URL=http://localhost:8082
```

These `VITE_*` values are exposed to the browser. Only put the Supabase URL, publishable/anon key, and local backend URL here. Do not put database passwords, Gmail App Passwords, or Supabase secret keys in this file.

### Set up the database schema

For a **new, empty Supabase project**, open its SQL Editor and run the migration files below, one at a time, in filename order:

1. `supabase/migrations/20251109072522_32db03a4-3d34-4c44-889b-a91f99d8e5c8.sql`
2. `supabase/migrations/20260307223000_booking_lifecycle_controls.sql`
3. `supabase/migrations/20260308091500_admin_incidents.sql`
4. `supabase/migrations/20260312110000_dynamic_locker_sizes_and_station_seed.sql`
5. `supabase/migrations/20260312123000_india_50_station_seed_and_size_dimensions.sql`
6. `supabase/migrations/20260312133000_auto_seed_india_50_stations.sql`
7. `supabase/migrations/20260316194500_atomic_booking_reservation.sql`
8. `supabase/migrations/20261210090000_add_partner_role.sql`
9. `supabase/migrations/20261210090100_partner_access_and_write_boundaries.sql`
10. `supabase/migrations/20261210090200_booking_integrity_and_availability.sql`
11. `supabase/migrations/20261210090300_station_hours_and_half_hour_bookings.sql`
12. `supabase/migrations/20261210090400_idempotent_booking_email_delivery.sql`
13. `supabase/migrations/20261211090000_remove_partner_feature.sql`
14. `supabase/migrations/20261211091000_contact_messages_inbox.sql`
15. `supabase/migrations/20261211110000_customer_complaints.sql`
16. `supabase/migrations/20261211120000_complaint_booking_reference.sql`
17. `supabase/migrations/20261211132000_remove_bundled_station_directory.sql`
18. `supabase/migrations/20261211133000_complaint_tracking.sql`
19. `supabase/migrations/20261213100000_station_code_bulk_import.sql`
20. `supabase/migrations/20261213110000_booking_reminders.sql`
21. `supabase/migrations/20261230150000_admin_email_delivery_visibility.sql`

If this project already has migrations `900`–`904` applied, run only `20261211090000_remove_partner_feature.sql` to remove partner assignments and convert existing partner accounts back to customers. Do not rerun earlier migrations on an existing database.

Run `20261211091000_contact_messages_inbox.sql` to enable the Contact form and admin inbox. Then run `20261211110000_customer_complaints.sql` and `20261211120000_complaint_booking_reference.sql` to enable customer complaints and booking references. Anyone can submit a contact message; signed-in customers can submit complaints from **Dashboard → Raise a Complaint** and optionally associate one of their bookings. Only admins can read inbox items or mark them as read in **Admin → Messages**.

Run `20261211132000_remove_bundled_station_directory.sql` to remove the large imported directory and add a unique station code field for your own station list. It preserves the original 50 stations, their lockers, and bookings.

Run `20261211133000_complaint_tracking.sql` to let customers view their submitted complaints and let admins set each complaint to **Submitted**, **In progress**, or **Resolved**. It leaves the contact inbox's read/unread status separate.

Run `20261230150000_admin_email_delivery_visibility.sql` after the booking email delivery and reminder migrations to let admins see recorded booking and reminder delivery outcomes in **Admin → Email delivery**. Failed booking status emails can be retried from that tab. It grants read access only to admins.

Use `station_import_template.csv` for station records and `locker_import_template.csv` for locker inventory. Keep one station per row; station codes must be unique. These create the app tables, policies, booking functions, incident support, and the original sample stations/lockers. Don't rerun the initial schema migration on a project that already has these tables.

### Configure local authentication

In Supabase Auth settings, set the local Site URL to `http://localhost:8080` and allow that URL for redirects. For local development, you can turn off email confirmation. Supabase's default email sender is restricted; configure a custom SMTP provider if confirmation emails must reach users outside your Supabase organization.

Users from another Supabase project do not transfer automatically. Sign up again in this project. To make a user an admin, copy their UUID from **Authentication > Users** and run:

```sql
insert into public.user_roles (user_id, role)
values ('<USER_UUID>', 'admin')
on conflict (user_id, role) do nothing;
```

Stations default to 09:00 to 18:00 Asia/Kolkata. Admins can edit each station's hours in the Stations tab. Start and pickup time slots are offered every 30 minutes in the station timezone. Hourly bookings are billed pro-rata by half-hour; daily bookings retain daily-rate billing, rounded up to each started day.

## 3. Run the frontend

First make sure the root `.env` has your Supabase project URL and publishable key (see step 2). In PowerShell, go to the repository root and start Vite:

```powershell
Set-Location "E:\project\mca sem1\lockn-go-ind-main"
npm.cmd run dev -- --host 127.0.0.1
```

Open **http://127.0.0.1:8080** in your browser. Keep the terminal open while using the app. If port 8080 is busy, use the URL printed by Vite. Restart Vite after changing `.env`. The Spring Boot email backend is optional for the frontend; booking reservations are stored with payment pending because online payment is not connected in this phase.

## 4. Run the pre-launch checks

From the repository root, run:

```powershell
npm.cmd test
npm.cmd run lint
npm.cmd run build
```

The Vitest suite exercises customer signup and login, available and unavailable locker time slots, pending and failed reservations, cancellation, and complaint submission/status display. Supabase calls are mocked, so these checks need no database credentials and do not alter your project. They verify frontend behavior; apply the required migrations and test against a separate Supabase project before deploying database or RLS changes.

GitHub Actions runs the test suite, lint, and production build on pushes and pull requests.

## 5. Configure booking confirmation email (optional)

Booking data is saved in Supabase. Sending the confirmation email is a separate optional feature provided by the Spring Boot backend at `http://localhost:8082`.

### Gmail setup

Use a Gmail account you control; it does not need to be a special `noreply` account. Turn on Google 2-Step Verification, then create an App Password from your Google Account's **Security > App passwords** page. Use that App Password, not your normal Gmail password. Keep it private and revoke it if it is exposed.

### Start the backend

The backend needs a database connection. In Supabase, open **Connect → Session pooler** and copy the host and username. Use your project database password. Keep all credentials private and enter passwords only at the hidden prompts below.

Only do this step if you need booking or cancellation emails. Keep the frontend running, open a **second PowerShell window**, go to the repository root, and run the following, replacing the host, username, project reference, and Gmail address with your own values:

```powershell
Set-Location .\backend

$env:PORT = "8082"
$env:DB_URL = "jdbc:postgresql://YOUR_POOLER_HOST:5432/postgres?sslmode=require"
$env:DB_USER = "postgres.YOUR_PROJECT_REF"
$db = Read-Host "New Supabase database password" -AsSecureString
$env:DB_PASSWORD = [System.Net.NetworkCredential]::new("", $db).Password
$env:MAIL_USERNAME = "lockngo04@gmail.com"
$mail = Read-Host "Gmail App Password" -AsSecureString
$env:MAIL_APP_PASSWORD = ([System.Net.NetworkCredential]::new("", $mail).Password).Replace(" ", "")
$env:MAIL_FROM = $env:MAIL_USERNAME
$env:JWT_SECRET = ([guid]::NewGuid().ToString() + [guid]::NewGuid().ToString())
$env:SUPABASE_URL = "https://YOUR_PROJECT_REF.supabase.co"
$publicKey = Read-Host "Supabase Publishable Key" -AsSecureString
$env:SUPABASE_PUBLISHABLE_KEY = [System.Net.NetworkCredential]::new("", $publicKey).Password
$key = Read-Host "Supabase Secret Key" -AsSecureString
$env:SUPABASE_SERVICE_ROLE_KEY = [System.Net.NetworkCredential]::new("", $key).Password
mvn spring-boot:run
```

Keep this terminal open. A successful start shows `Started LockNGoBackendApplication`. The database and mail variables must be set in the same PowerShell window that runs Maven. They are not stored in `.env`.

The email backend verifies the Supabase access token and looks up booking details from Supabase before sending. `SUPABASE_SERVICE_ROLE_KEY` bypasses RLS, so keep it only in the backend terminal or a private server environment; never add it to a `VITE_*` variable, frontend `.env`, screenshot, or Git commit. Email delivery is idempotent by booking status, and a customer can retry from the dashboard after a failed or unavailable email service. Email failures do not undo a reservation. Cancellation email is attempted separately.

If you change `VITE_BACKEND_URL`, restart the frontend too. A booking can succeed even if email delivery fails; the booking is not emailed retroactively after fixing SMTP.

## Troubleshooting

- **Cannot reach Supabase:** Check the URL/key in `.env`, confirm Supabase Auth and PostgREST are healthy, then restart Vite.
- **Email HTTP 404:** The Spring backend is not running at `VITE_BACKEND_URL`, or the URL points to a frontend server. Start the backend on port 8082.
- **Booking email failed:** Confirm the backend is running with `SUPABASE_URL`, the publishable key, the backend-only service role key, and valid Gmail SMTP settings. Check the backend terminal for more detail; email failure does not undo a reservation.
- **Backend database connection failed:** Recheck the Session pooler host, username, project database password, and port from Supabase's Connect dialog.
- **Email confirmation signup is restricted:** Supabase's default SMTP is limited. Disable confirmation for local-only development or configure custom SMTP for wider delivery.
