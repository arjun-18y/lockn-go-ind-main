-- Add a first-class partner role without changing existing customer/admin rows.
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'partner';
