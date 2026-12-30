-- Remove only the imported all-stations directory. Keep the original station
-- records, their lockers, and all booking data intact.
DROP FUNCTION IF EXISTS public.search_station_directory(TEXT, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS public.search_station_directory(TEXT, TEXT, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS public.list_station_directory_states();
DROP TABLE IF EXISTS public.station_directory CASCADE;

-- A stable station code is used to import the user's replacement station list.
ALTER TABLE public.stations
  ADD COLUMN IF NOT EXISTS station_code TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS stations_station_code_unique_idx
  ON public.stations (station_code)
  WHERE station_code IS NOT NULL;
