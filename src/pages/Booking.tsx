import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { SearchFilter } from "@/components/SearchFilter";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import type { User } from "@supabase/supabase-js";

interface Station {
  id: string;
  name: string;
  city: string;
  state?: string;
  opens_at: string;
  closes_at: string;
  timezone: string;
}

interface Locker {
  id: string;
  locker_number: string;
  size: string;
  hourly_rate: number;
  daily_rate: number;
}

const zonedParts = (date: Date, timezone: string) => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
};

const dateInZone = (date: Date, timezone: string) => {
  const parts = zonedParts(date, timezone);
  return `${parts.year}-${parts.month}-${parts.day}`;
};

const timeInZone = (date: Date, timezone: string) => {
  const parts = zonedParts(date, timezone);
  return `${parts.hour}:${parts.minute}`;
};

const instantFromStationTime = (date: string, time: string, timezone: string) => {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const localAsUtc = Date.UTC(year, month - 1, day, hour, minute);
  const offsetParts = zonedParts(new Date(localAsUtc), timezone);
  const zoneAsUtc = Date.UTC(Number(offsetParts.year), Number(offsetParts.month) - 1, Number(offsetParts.day), Number(offsetParts.hour), Number(offsetParts.minute));
  return new Date(localAsUtc - (zoneAsUtc - localAsUtc));
};

const minutesOf = (time: string) => {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
};

const createTimeSlots = (opensAt: string, closesAt: string, includeClosing: boolean) => {
  const open = minutesOf(opensAt.slice(0, 5));
  const close = minutesOf(closesAt.slice(0, 5));
  const slots: string[] = [];
  for (let minute = open; includeClosing ? minute <= close : minute < close; minute += 30) {
    slots.push(`${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`);
  }
  return slots;
};

interface LockerSizeMeta {
  name: string;
  display_name: string;
  dimensions: string | null;
}

interface LockerSizeOption {
  size: string;
  displayName: string;
  dimensions: string | null;
  availableCount: number;
  sampleLocker: Locker;
}

const FALLBACK_LOCKER_SIZES: LockerSizeMeta[] = [
  { name: "small", display_name: "Small", dimensions: "Side 35 cm, Height 40 cm" },
  { name: "medium", display_name: "Medium", dimensions: "Side 45 cm, Height 55 cm" },
  { name: "large", display_name: "Large", dimensions: "Side 60 cm, Height 75 cm" },
];

export default function Booking() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const backendBaseUrl = (import.meta.env.VITE_BACKEND_URL || "http://localhost:8082").replace(/\/+$/, "");
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(false);
  
  const [stations, setStations] = useState<Station[]>([]);
  const [selectedStation, setSelectedStation] = useState(searchParams.get("station") || "");
  const [stationSearch, setStationSearch] = useState("");
  const [lockers, setLockers] = useState<Locker[]>([]);
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const availabilityRequestId = useRef(0);
  const [lockerSizesByName, setLockerSizesByName] = useState<Record<string, LockerSizeMeta>>({});
  const [selectedLockerSize, setSelectedLockerSize] = useState("");
  const [durationType, setDurationType] = useState<"hourly" | "daily">("hourly");
  const [startDate, setStartDate] = useState<Date>(() => {
    const tomorrow = dateInZone(new Date(Date.now() + 24 * 60 * 60 * 1000), "Asia/Kolkata");
    return instantFromStationTime(tomorrow, "09:00", "Asia/Kolkata");
  });
  const [endDate, setEndDate] = useState<Date>(() => {
    const tomorrow = dateInZone(new Date(Date.now() + 24 * 60 * 60 * 1000), "Asia/Kolkata");
    return instantFromStationTime(tomorrow, "13:00", "Asia/Kolkata");
  });
  const [bookingStatusMessage, setBookingStatusMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const fetchLockers = useCallback(async (stationId: string, start: Date, end: Date) => {
    const requestId = ++availabilityRequestId.current;
    const station = stations.find((row) => row.id === stationId);
    if (!station || start.getTime() < Date.now() || end <= start) {
      setLockers([]);
      setAvailabilityLoading(false);
      return;
    }
    const startLocal = zonedParts(start, station.timezone);
    const endLocal = zonedParts(end, station.timezone);
    const startClock = `${startLocal.hour}:${startLocal.minute}`;
    const endClock = `${endLocal.hour}:${endLocal.minute}`;
    if (
      minutesOf(startClock) % 30 !== 0 || minutesOf(endClock) % 30 !== 0 ||
      startClock < station.opens_at.slice(0, 5) || startClock >= station.closes_at.slice(0, 5) ||
      endClock < station.opens_at.slice(0, 5) || endClock > station.closes_at.slice(0, 5)
    ) {
      setLockers([]);
      setAvailabilityLoading(false);
      return;
    }
    setAvailabilityLoading(true);
    const { data, error } = await supabase.rpc("get_available_lockers", {
      p_station_id: stationId,
      p_start_time: start.toISOString(),
      p_end_time: end.toISOString(),
    });

    if (requestId !== availabilityRequestId.current) return;
    setAvailabilityLoading(false);
    if (error) {
      setLockers([]);
      toast.error(error.message);
      return;
    }
    setLockers(data || []);
  }, [stations]);

  useEffect(() => {
    const load = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        toast.error("Please login to book a locker");
        navigate("/auth");
        return;
      }
      setUser(session.user);
    };
    void load();
    fetchStations();
    fetchLockerSizes();
  }, [navigate]);

  useEffect(() => {
    if (selectedStation) {
      fetchLockers(selectedStation, startDate, endDate);
    }
  }, [selectedStation, startDate, endDate, fetchLockers]);

  useEffect(() => {
    if (!selectedStation) return;

    const channel = supabase
      .channel(`booking-lockers-${selectedStation}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "lockers", filter: `station_id=eq.${selectedStation}` },
        () => {
          fetchLockers(selectedStation, startDate, endDate);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [selectedStation, startDate, endDate, fetchLockers]);

  const fetchStations = async () => {
    const { data, error } = await supabase
      .from("stations")
      .select("id, name, city, opens_at, closes_at, timezone")
      .eq("is_active", true)
      .order("name");

    if (error) {
      toast.error(error.message);
      return;
    }

    setStations(data || []);
  };

  const fetchLockerSizes = async () => {
    const { data, error } = await supabase.from("locker_sizes").select("name, display_name, dimensions");

    if (error) {
      // Backward-compatible fallback when locker_sizes migration is not applied yet.
      if (error.message.includes("public.locker_sizes")) {
        const fallbackByName = FALLBACK_LOCKER_SIZES.reduce<Record<string, LockerSizeMeta>>(
          (acc, row) => {
            acc[row.name] = row;
            return acc;
          },
          {}
        );
        setLockerSizesByName(fallbackByName);
        return;
      }
      toast.error(error.message);
      return;
    }

    const byName = (data || []).reduce<Record<string, LockerSizeMeta>>((acc, row) => {
      acc[row.name] = row;
      return acc;
    }, {});
    setLockerSizesByName(byName);
  };

  const lockerSizeOptions = useMemo<LockerSizeOption[]>(() => {
    const bySize = new Map<string, Locker[]>();
    for (const locker of lockers) {
      const current = bySize.get(locker.size) || [];
      current.push(locker);
      bySize.set(locker.size, current);
    }

    return Array.from(bySize.entries())
      .map(([size, sizeLockers]) => ({
        size,
        displayName: lockerSizesByName[size]?.display_name || size,
        dimensions: lockerSizesByName[size]?.dimensions || null,
        availableCount: sizeLockers.length,
        sampleLocker: sizeLockers[0],
      }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  }, [lockers, lockerSizesByName]);

  useEffect(() => {
    if (!selectedLockerSize) return;
    if (!lockerSizeOptions.some((x) => x.size === selectedLockerSize)) {
      setSelectedLockerSize("");
    }
  }, [selectedLockerSize, lockerSizeOptions]);

  const calculateAmount = () => {
    const selectedOption = lockerSizeOptions.find((x) => x.size === selectedLockerSize);
    if (!selectedOption) return 0;

    const unitMs = durationType === "hourly" ? 3600000 : 86400000;
    const rawUnits = (endDate.getTime() - startDate.getTime()) / unitMs;
    const units = durationType === "hourly" ? rawUnits : Math.ceil(rawUnits);
    const rate = durationType === "hourly" ? selectedOption.sampleLocker.hourly_rate : selectedOption.sampleLocker.daily_rate;
    return units > 0 ? rate * units : 0;
  };

  const handleBooking = async () => {
    const durationMs = endDate.getTime() - startDate.getTime();
    const durationMinutes = (endDate.getTime() - startDate.getTime()) / 60000;
    const billedUnits = durationType === "hourly" ? durationMinutes / 60 : Math.ceil(durationMinutes / 1440);
    if (!selectedStation || !selectedLockerSize) {
      toast.error("Please fill all fields");
      return;
    }
    const selectedStationData = stations.find((station) => station.id === selectedStation);
    const startLocalTime = selectedStationData ? timeInZone(startDate, selectedStationData.timezone) : "";
    const endLocalTime = selectedStationData ? timeInZone(endDate, selectedStationData.timezone) : "";
    if (
      !selectedStationData || startDate.getTime() < Date.now() || durationMs <= 0 || durationMinutes % 30 !== 0 || billedUnits > 30 ||
      minutesOf(startLocalTime) % 30 !== 0 || minutesOf(endLocalTime) % 30 !== 0 ||
      startLocalTime < selectedStationData.opens_at.slice(0, 5) || startLocalTime >= selectedStationData.closes_at.slice(0, 5) ||
      endLocalTime < selectedStationData.opens_at.slice(0, 5) || endLocalTime > selectedStationData.closes_at.slice(0, 5)
    ) {
      toast.error("Choose future 30-minute slots within this station's operating hours, with pickup after storage start.");
      return;
    }

    setLoading(true);
    setBookingStatusMessage(null);
    
    try {
      const selectedLockerOption = lockerSizeOptions.find((option) => option.size === selectedLockerSize);
      if (!selectedLockerOption) {
        toast.error("No lockers available for selected size. Please try another size.");
        return;
      }

      const amount = calculateAmount();
      const { data: reservation, error: reservationError } = await supabase.rpc(
        "reserve_locker_booking",
        {
          p_station_id: selectedStation,
          p_locker_size: selectedLockerSize,
          p_start_time: startDate.toISOString(),
          p_end_time: endDate.toISOString(),
          p_duration_type: durationType,
          p_amount: amount,
          p_pin_code: "",
        }
      );

      if (reservationError) throw reservationError;

      const booking =
        reservation && typeof reservation === "object"
          ? (reservation as {
              booking_id: string;
              locker_number: string;
              locker_size: string;
              amount: number;
              pin_code: string;
              payment_status: string;
            })
          : null;

      if (!booking?.booking_id) {
        throw new Error("Booking was created, but the server did not return booking details.");
      }

      await fetchLockers(selectedStation, startDate, endDate);
      if (user?.email) {
        try {
          const emailResponse = await fetch(`${backendBaseUrl}/api/email/booking-confirmation`, {
            method: "POST",
            signal: AbortSignal.timeout(30000),
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${(await supabase.auth.getSession()).data.session?.access_token || ""}`,
            },
            body: JSON.stringify({ bookingId: booking.booking_id }),
          });

          if (!emailResponse.ok) {
            let detailedError = `HTTP ${emailResponse.status}`;
            try {
              const body = await emailResponse.json();
              if (body && typeof body === "object") {
                if ("message" in body && typeof body.message === "string") {
                  detailedError = body.message;
                } else if ("error" in body && typeof body.error === "string") {
                  detailedError = body.error;
                }
              }
            } catch {
              try {
                const text = await emailResponse.text();
                if (text) detailedError = text;
              } catch {
                // Keep fallback HTTP status message.
              }
            }

            const message = `Reservation saved. Confirmation email failed: ${detailedError}`;
            toast.error(message);
            setBookingStatusMessage({ type: "error", text: message });
          } else {
            const message = "Confirmation email sent.";
            toast.success(message);
            setBookingStatusMessage({ type: "success", text: message });
          }
        } catch (emailRequestError: unknown) {
          const detail = emailRequestError instanceof DOMException && emailRequestError.name === "TimeoutError"
            ? `Email service timed out at ${backendBaseUrl}. The reservation is saved; retry from your dashboard.`
            : emailRequestError instanceof TypeError
              ? `Email backend is unreachable at ${backendBaseUrl}. Start Spring Boot on port 8082; the reservation is saved and can be retried from your dashboard.`
              : emailRequestError instanceof Error ? emailRequestError.message : "Email service unavailable; the reservation is saved and can be retried from your dashboard.";
          const message = `Reservation saved, but email failed: ${detail}`;
          toast.error(message);
          setBookingStatusMessage({ type: "error", text: message });
        }
      } else {
        console.warn("Booking confirmation email skipped: user email missing", { userId: user?.id });
        const message = "Booking confirmed, but account email is missing.";
        toast.error(message);
        setBookingStatusMessage({ type: "error", text: message });
      }

      toast.success(`Reservation confirmed for INR ${Number(booking.amount).toFixed(2)}. Payment is pending. Redirecting to dashboard...`);
      setTimeout(() => navigate("/dashboard"), 2000);
    } catch (error: unknown) {
      console.error(error);
      toast.error(error instanceof Error ? error.message : "Booking failed. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const selectedLockerOption = lockerSizeOptions.find((x) => x.size === selectedLockerSize);
  const durationHours = (endDate.getTime() - startDate.getTime()) / 3600000;
  const durationDays = (endDate.getTime() - startDate.getTime()) / 86400000;
  const durationUnits = durationType === "hourly" ? durationHours : Math.ceil(durationDays);
  const durationMinutes = (endDate.getTime() - startDate.getTime()) / 60000;
  const durationLabel = durationMinutes > 0
    ? `${Math.floor(durationMinutes / 60) ? `${Math.floor(durationMinutes / 60)} hr ` : ""}${durationMinutes % 60 ? `${durationMinutes % 60} min` : ""}`.trim()
    : "Choose a valid duration";
  const currentStation = stations.find((station) => station.id === selectedStation);
  const timezone = currentStation?.timezone || "Asia/Kolkata";
  const startSlots = currentStation ? createTimeSlots(currentStation.opens_at, currentStation.closes_at, false) : [];
  const endSlots = currentStation ? createTimeSlots(currentStation.opens_at, currentStation.closes_at, true) : [];

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      <div className="container mx-auto px-4 py-12">
        <h1 className="text-4xl font-bold mb-8">Book a Locker</h1>

        <div className="grid lg:grid-cols-3 gap-8">
          <div className="lg:col-span-2 space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Booking Details</CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="space-y-2">
                  <Label htmlFor="booking-station">Select Station</Label>
                  <SearchFilter
                    id="booking-station-search"
                    label="Search stations"
                    placeholder="Search by station, city, or state"
                    value={stationSearch}
                    onChange={setStationSearch}
                  />
                  <Select value={selectedStation} onValueChange={setSelectedStation}>
                    <SelectTrigger id="booking-station">
                      <SelectValue placeholder="Choose a station" />
                    </SelectTrigger>
                    <SelectContent>
                      {stations.filter((station) => {
                        const query = stationSearch.trim().toLowerCase();
                        return !query || station.id === selectedStation || `${station.name} ${station.city} ${station.state || ""}`.toLowerCase().includes(query);
                      }).map((station) => (
                        <SelectItem key={station.id} value={station.id}>
                          {station.name}, {station.city}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {selectedStation && lockerSizeOptions.length > 0 && (
                  <div className="space-y-2">
                    <Label>Select Locker Size</Label>
                    <RadioGroup aria-label="Select locker size" value={selectedLockerSize} onValueChange={setSelectedLockerSize}>
                      {lockerSizeOptions.map((option) => (
                        <div key={option.size} className="flex items-center space-x-2 border p-4 rounded-lg">
                          <RadioGroupItem value={option.size} id={`size-${option.size}`} />
                          <Label htmlFor={`size-${option.size}`} className="flex-1 cursor-pointer">
                            <div className="flex justify-between items-center">
                              <div>
                                <div className="font-semibold">{option.displayName} Locker</div>
                                <div className="text-sm text-muted-foreground">
                                  Quantity available: {option.availableCount}
                                </div>
                                {option.dimensions && (
                                  <div className="text-sm text-muted-foreground">{option.dimensions}</div>
                                )}
                              </div>
                              <div className="text-right">
                                <div className="font-semibold">INR {option.sampleLocker.hourly_rate}/hr</div>
                                <div className="text-sm text-muted-foreground">
                                  INR {option.sampleLocker.daily_rate}/day
                                </div>
                              </div>
                            </div>
                          </Label>
                        </div>
                      ))}
                    </RadioGroup>
                  </div>
                )}

                {selectedStation && availabilityLoading && <p className="text-sm text-muted-foreground" role="status">Checking locker availability for this time range…</p>}
                {selectedStation && !availabilityLoading && lockerSizeOptions.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    No lockers are available for the selected time range. Try another time or locker size.
                  </p>
                )}

                {selectedLockerSize && (
                  <>
                    <div className="space-y-2">
                      <Label>Duration Type</Label>
                      <RadioGroup aria-label="Duration type" value={durationType} onValueChange={(value) => { if (value === "hourly" || value === "daily") setDurationType(value); }}>
                        <div className="flex items-center space-x-2">
                          <RadioGroupItem value="hourly" id="hourly" />
                          <Label htmlFor="hourly">Hourly</Label>
                        </div>
                        <div className="flex items-center space-x-2">
                          <RadioGroupItem value="daily" id="daily" />
                          <Label htmlFor="daily">Daily</Label>
                        </div>
                      </RadioGroup>
                    </div>

                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="space-y-2">
                        <Label htmlFor="booking-start-date">Storage start date</Label>
                        <Input id="booking-start-date" type="date" min={dateInZone(new Date(), timezone)} value={dateInZone(startDate, timezone)} onChange={(event) => { if (event.target.value) setStartDate(instantFromStationTime(event.target.value, timeInZone(startDate, timezone), timezone)); }} />
                        <Label htmlFor="booking-start-time">Storage start time ({timezone})</Label>
                        <Select value={timeInZone(startDate, timezone)} onValueChange={(value) => setStartDate(instantFromStationTime(dateInZone(startDate, timezone), value, timezone))}>
                          <SelectTrigger id="booking-start-time"><SelectValue placeholder="Select a start time" /></SelectTrigger>
                          <SelectContent>{startSlots.map((slot) => { const slotTime = instantFromStationTime(dateInZone(startDate, timezone), slot, timezone); return <SelectItem key={slot} value={slot} disabled={slotTime.getTime() <= Date.now()}>{slot}{slotTime.getTime() <= Date.now() ? " · past" : ""}</SelectItem>; })}</SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="booking-end-date">Pickup date</Label>
                        <Input id="booking-end-date" type="date" min={dateInZone(startDate, timezone)} value={dateInZone(endDate, timezone)} onChange={(event) => { if (event.target.value) setEndDate(instantFromStationTime(event.target.value, timeInZone(endDate, timezone), timezone)); }} />
                        <Label htmlFor="booking-end-time">Pickup time ({timezone})</Label>
                        <Select value={timeInZone(endDate, timezone)} onValueChange={(value) => setEndDate(instantFromStationTime(dateInZone(endDate, timezone), value, timezone))}>
                          <SelectTrigger id="booking-end-time"><SelectValue placeholder="Select a pickup time" /></SelectTrigger>
                          <SelectContent>{endSlots.map((slot) => { const slotTime = instantFromStationTime(dateInZone(endDate, timezone), slot, timezone); const invalid = dateInZone(endDate, timezone) < dateInZone(startDate, timezone) || slotTime <= startDate; return <SelectItem key={slot} value={slot} disabled={invalid}>{slot}{invalid ? " · choose after storage start" : ""}</SelectItem>; })}</SelectContent>
                        </Select>
                      </div>
                    </div>
                    <p className="text-xs text-muted-foreground">Times use the station timezone and are offered every 30 minutes during its operating hours ({currentStation?.opens_at.slice(0, 5)}–{currentStation?.closes_at.slice(0, 5)}).</p>
                    {endDate <= startDate && <p className="text-sm text-destructive">Pickup must be after storage start.</p>}
                  </>
                )}
              </CardContent>
            </Card>
          </div>

          <div>
            <Card className="sticky top-20">
              <CardHeader>
                <CardTitle>Booking Summary</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {selectedStation && selectedLockerOption ? (
                  <>
                    <div className="space-y-2">
                      <div className="flex justify-between text-sm">
                        <span className="text-muted-foreground">Locker Type</span>
                        <span className="font-semibold">{selectedLockerOption.displayName}</span>
                      </div>
                      {selectedLockerOption.dimensions && (
                        <div className="flex justify-between text-sm">
                          <span className="text-muted-foreground">Dimensions</span>
                          <span className="font-semibold">{selectedLockerOption.dimensions}</span>
                        </div>
                      )}
                      <div className="flex justify-between text-sm">
                        <span className="text-muted-foreground">Available for this time</span>
                        <span className="font-semibold">{selectedLockerOption.availableCount}</span>
                      </div>
                      <div className="flex justify-between text-sm">
                        <span className="text-muted-foreground">Duration</span>
                        <span className="font-semibold">
                          {durationType === "hourly" ? `${durationLabel} at half-hour increments` : durationUnits > 0 ? `${durationUnits} billed day(s)` : "Choose a valid duration"}
                        </span>
                      </div>
                      <div className="flex justify-between gap-3 text-sm"><span className="text-muted-foreground">Storage starts</span><span className="text-right font-semibold">{new Intl.DateTimeFormat("en-IN", { timeZone: timezone, dateStyle: "medium", timeStyle: "short" }).format(startDate)}</span></div>
                      <div className="flex justify-between gap-3 text-sm"><span className="text-muted-foreground">Pickup</span><span className="text-right font-semibold">{new Intl.DateTimeFormat("en-IN", { timeZone: timezone, dateStyle: "medium", timeStyle: "short" }).format(endDate)}</span></div>
                      <div className="flex justify-between text-sm">
                        <span className="text-muted-foreground">Rate</span>
                        <span className="font-semibold">
                          INR {durationType === "hourly" ? selectedLockerOption.sampleLocker.hourly_rate : selectedLockerOption.sampleLocker.daily_rate}/
                          {durationType === "hourly" ? "hr" : "day"}
                        </span>
                      </div>
                    </div>
                    <div className="border-t pt-4">
                      <div className="flex justify-between items-center">
                        <span className="font-semibold">Total Amount</span>
                        <span className="text-2xl font-bold text-foreground">INR {calculateAmount()}</span>
                      </div>
                    </div>

                    <Button
                      className="w-full"
                      size="lg"
                      onClick={handleBooking}
                      disabled={loading || availabilityLoading || durationUnits <= 0 || durationUnits > 30 || endDate <= startDate || lockers.length === 0}
                    >
                      {loading ? "Reserving..." : "Confirm Reservation"}
                    </Button>
                    <p className="text-xs text-muted-foreground">Payment is not processed in this phase; the reservation amount is recorded as pending.</p>

                    {bookingStatusMessage && (
                      <div
                        className={`rounded-md border p-3 text-sm ${
                          bookingStatusMessage.type === "success"
                            ? "border-secondary/40 bg-secondary/10 text-foreground"
                            : "border-destructive/40 bg-destructive/10 text-destructive"
                        }`}
                      >
                        {bookingStatusMessage.text}
                      </div>
                    )}

                  </>
                ) : (
                  <p className="text-muted-foreground text-sm">
                    Please select a station and locker to see booking details
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </div>

      <Footer />
    </div>
  );
}


