-- Make station_code inferable as a normal ON CONFLICT target for bulk CSV imports.
-- PostgreSQL unique indexes allow multiple NULL values, so existing stations without
-- a code remain valid while every supplied code stays unique.
DROP INDEX IF EXISTS public.stations_station_code_unique_idx;

CREATE UNIQUE INDEX stations_station_code_unique_idx
  ON public.stations (station_code);
