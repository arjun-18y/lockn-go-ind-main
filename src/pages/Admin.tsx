import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Navbar } from "@/components/Navbar";
import { SearchFilter } from "@/components/SearchFilter";
import { PaginationControls } from "@/components/PaginationControls";
import { paginate } from "@/lib/pagination";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { Users, Lock, Building2, DollarSign, AlertCircle, Wrench, Mail } from "lucide-react";

type Station = {
  id: string;
  station_code: string | null;
  name: string;
  city: string;
  state: string;
  location: string;
  is_active: boolean;
  opens_at: string;
  closes_at: string;
  timezone: string;
};

type Locker = {
  id: string;
  station_id: string;
  locker_number: string;
  size: string;
  status: string;
  hourly_rate: number;
  daily_rate: number;
};

type LockerSize = {
  name: string;
  display_name: string;
  dimensions: string | null;
  sort_order: number;
};

type Booking = {
  id: string;
  start_time: string;
  booking_status: string;
  payment_status: string;
  amount: number;
  locker_id: string;
  stations: { name: string } | null;
  lockers: { locker_number: string; size: string } | null;
};

type Profile = { id: string; full_name: string; email: string; phone: string | null };
type Role = { user_id: string; role: "admin" | "user" | "partner" };
type Incident = {
  id: string;
  title: string;
  description: string;
  severity: "low" | "medium" | "high" | "critical";
  status: "open" | "in_progress" | "resolved" | "closed";
  station_id: string | null;
  locker_id: string | null;
  created_at: string;
};

type ContactMessage = {
  category: "message" | "complaint";
  booking_id: string | null;
  complaint_status: "submitted" | "in_progress" | "resolved" | null;
  id: string;
  name: string;
  email: string;
  user_id: string | null;
  subject: string;
  message: string;
  status: "new" | "read";
  created_at: string;
};
type EmailDelivery = {
  id: string;
  booking_id: string;
  delivery_status: "sending" | "sent" | "failed";
  attempts: number;
  updated_at: string;
  event: string;
  source: "booking" | "reminder";
};

const FALLBACK_LOCKER_SIZES: LockerSize[] = [
  {
    name: "small",
    display_name: "Small",
    dimensions: "Side 35 cm, Height 40 cm",
    sort_order: 1,
  },
  {
    name: "medium",
    display_name: "Medium",
    dimensions: "Side 45 cm, Height 55 cm",
    sort_order: 2,
  },
  {
    name: "large",
    display_name: "Large",
    dimensions: "Side 60 cm, Height 75 cm",
    sort_order: 3,
  },
];

const normalizeLockerSizeName = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_")
    .replace(/[^a-z0-9_]/g, "");

const formatLockerSizeLabel = (value: string) =>
  value
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");

const parseCsv = (content: string): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const source = content.replace(/^\uFEFF/, "");

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (character === '"') {
      if (quoted && source[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === "," && !quoted) {
      row.push(field.trim());
      field = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && source[index + 1] === "\n") index += 1;
      row.push(field.trim());
      if (row.some((value) => value !== "")) rows.push(row);
      row = [];
      field = "";
    } else {
      field += character;
    }
  }
  row.push(field.trim());
  if (row.some((value) => value !== "")) rows.push(row);
  return rows;
};

const normalizeImportTime = (value: string) => {
  const match = value.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${match[3] || "00"}`;
};

const splitIntoBatches = <T,>(values: T[], batchSize = 200): T[][] => {
  const batches: T[][] = [];
  for (let index = 0; index < values.length; index += batchSize) {
    batches.push(values.slice(index, index + batchSize));
  }
  return batches;
};

const stationIdentity = (station: Pick<Station, "name" | "city" | "state">) =>
  [station.name, station.city, station.state].map((value) => value.trim().toLowerCase()).join("|");

const matchesSearch = (query: string, ...values: Array<string | number | null | undefined>) => {
  const normalized = query.trim().toLowerCase();
  return !normalized || values.some((value) => String(value ?? "").toLowerCase().includes(normalized));
};

export default function Admin() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [currentUserId, setCurrentUserId] = useState("");
  const [stations, setStations] = useState<Station[]>([]);
  const [lockers, setLockers] = useState<Locker[]>([]);
  const [lockerSizes, setLockerSizes] = useState<LockerSize[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [contactMessages, setContactMessages] = useState<ContactMessage[]>([]);
  const [emailDeliveries, setEmailDeliveries] = useState<EmailDelivery[]>([]);
  const [emailDeliveryUnavailable, setEmailDeliveryUnavailable] = useState(false);
  const [importing, setImporting] = useState<"stations" | "lockers" | null>(null);
  const [savingStation, setSavingStation] = useState(false);
  const [savingLocker, setSavingLocker] = useState(false);
  const [savingIncident, setSavingIncident] = useState(false);
  const [updatingBookingId, setUpdatingBookingId] = useState<string | null>(null);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [stationSearch, setStationSearch] = useState("");
  const [lockerSearch, setLockerSearch] = useState("");
  const [bookingSearch, setBookingSearch] = useState("");
  const [userSearch, setUserSearch] = useState("");
  const [incidentSearch, setIncidentSearch] = useState("");
  const [messageSearch, setMessageSearch] = useState("");
  const [lockerStationSearch, setLockerStationSearch] = useState("");
  const [incidentStationSearch, setIncidentStationSearch] = useState("");
  const [incidentLockerSearch, setIncidentLockerSearch] = useState("");
  const [bookingStatusFilter, setBookingStatusFilter] = useState("all");
  const [bookingPaymentFilter, setBookingPaymentFilter] = useState("all");
  const [bookingStationFilter, setBookingStationFilter] = useState("all");
  const [bookingFrom, setBookingFrom] = useState("");
  const [bookingTo, setBookingTo] = useState("");
  const [lockerStatusFilter, setLockerStatusFilter] = useState("all");
  const [stationStateFilter, setStationStateFilter] = useState("all");
  const [userRoleFilter, setUserRoleFilter] = useState("all");
  const [incidentStatusFilter, setIncidentStatusFilter] = useState("all");
  const [messageCategoryFilter, setMessageCategoryFilter] = useState("all");
  const [messageStatusFilter, setMessageStatusFilter] = useState("all");
  const [emailSearch, setEmailSearch] = useState("");
  const [emailStatusFilter, setEmailStatusFilter] = useState("all");
  const [stationPage, setStationPage] = useState(1);
  const [lockerPage, setLockerPage] = useState(1);
  const [bookingPage, setBookingPage] = useState(1);
  const [userPage, setUserPage] = useState(1);
  const [incidentPage, setIncidentPage] = useState(1);
  const [messagePage, setMessagePage] = useState(1);
  const [emailPage, setEmailPage] = useState(1);

  const [stationName, setStationName] = useState("");
  const [stationCity, setStationCity] = useState("");
  const [stationState, setStationState] = useState("");
  const [stationLocation, setStationLocation] = useState("");
  const [stationOpensAt, setStationOpensAt] = useState("09:00");
  const [stationClosesAt, setStationClosesAt] = useState("18:00");

  const [lockerStationId, setLockerStationId] = useState("");
  const [lockerNumber, setLockerNumber] = useState("");
  const [lockerSize, setLockerSize] = useState("small");
  const [lockerRateHourly, setLockerRateHourly] = useState("20");
  const [lockerRateDaily, setLockerRateDaily] = useState("200");

  const [newLockerSizeName, setNewLockerSizeName] = useState("");
  const [newLockerSizeDimensions, setNewLockerSizeDimensions] = useState("");

  const [incidentTitle, setIncidentTitle] = useState("");
  const [incidentDescription, setIncidentDescription] = useState("");
  const [incidentSeverity, setIncidentSeverity] = useState<Incident["severity"]>("medium");
  const [incidentStationId, setIncidentStationId] = useState("");
  const [incidentLockerId, setIncidentLockerId] = useState("");

  useEffect(() => {
    const init = async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) return navigate("/auth");

      const { data: role } = await supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", session.user.id)
        .eq("role", "admin")
        .single();
      if (!role) return navigate("/dashboard");

      setCurrentUserId(session.user.id);
      await refreshAll();
      setLoading(false);
    };

    init();
  }, [navigate]);

  useEffect(() => {
    if (lockerSizes.length === 0) return;
    const selectedIsValid = lockerSizes.some((x) => x.name === lockerSize);
    if (!selectedIsValid) {
      setLockerSize(lockerSizes[0].name);
    }
  }, [lockerSizes, lockerSize]);

  const refreshAll = async () => {
    const [s, l, ls, b, p, r, i, m, be, br] = await Promise.all([
      supabase.from("stations").select("*").order("name"),
      supabase.from("lockers").select("*").order("locker_number"),
      supabase.from("locker_sizes").select("*").order("sort_order").order("name"),
      supabase
        .from("bookings")
        .select("id, start_time, booking_status, payment_status, amount, locker_id, stations(name), lockers(locker_number, size)")
        .order("created_at", { ascending: false }),
      supabase.from("profiles").select("id, full_name, email, phone"),
      supabase.from("user_roles").select("user_id, role"),
      supabase.from("incidents").select("*").order("created_at", { ascending: false }).limit(100),
      supabase.from("contact_messages").select("*").order("created_at", { ascending: false }).limit(100),
      supabase.from("booking_email_deliveries").select("id, booking_id, booking_status, delivery_status, attempts, updated_at").order("updated_at", { ascending: false }).limit(200),
      supabase.from("booking_reminder_deliveries").select("id, booking_id, reminder_type, delivery_status, attempts, updated_at").order("updated_at", { ascending: false }).limit(200),
    ]);

    setStations((s.data || []) as Station[]);
    setLockers((l.data || []) as Locker[]);
    if (ls.error?.message.includes("public.locker_sizes")) {
      setLockerSizes(FALLBACK_LOCKER_SIZES);
    } else {
      setLockerSizes((ls.data || []) as LockerSize[]);
    }
    setBookings((b.data || []) as Booking[]);
    setProfiles((p.data || []) as Profile[]);
    setRoles((r.data || []) as Role[]);
    setIncidents((i.data || []) as Incident[]);
    setContactMessages((m.data || []) as ContactMessage[]);
    setEmailDeliveries([
      ...((be.data || []).map((row) => ({ ...row, event: row.booking_status, source: "booking" as const })) as EmailDelivery[]),
      ...((br.data || []).map((row) => ({ ...row, event: row.reminder_type, source: "reminder" as const })) as EmailDelivery[]),
    ].sort((a, b) => b.updated_at.localeCompare(a.updated_at)));
    setEmailDeliveryUnavailable(Boolean(be.error || br.error));
  };

  const stats = useMemo(() => {
    const revenue = bookings
      .filter((x) => x.payment_status === "completed")
      .reduce((sum, x) => sum + Number(x.amount), 0);
    const occupancy = lockers.length
      ? (lockers.filter((x) => x.status === "booked").length / lockers.length) * 100
      : 0;
    return {
      revenue,
      occupancy,
      openIncidents: incidents.filter((x) => x.status !== "resolved" && x.status !== "closed")
        .length,
      availableLockers: lockers.filter((locker) => locker.status === "available").length,
      occupiedLockers: lockers.filter((locker) => locker.status === "booked").length,
      cancelledBookings: bookings.filter((booking) => booking.booking_status === "cancelled").length,
      completedBookings: bookings.filter((booking) => booking.booking_status === "completed").length,
    };
  }, [bookings, lockers, incidents]);

  const adminIds = useMemo(
    () => new Set(roles.filter((x) => x.role === "admin").map((x) => x.user_id)),
    [roles]
  );

  const filteredStations = useMemo(
    () => stations.filter((station) => matchesSearch(stationSearch, station.station_code, station.name, station.city, station.state, station.location)
      && (stationStateFilter === "all" || station.state === stationStateFilter)),
    [stations, stationSearch, stationStateFilter]
  );
  const filteredLockers = useMemo(
    () => lockers.filter((locker) => (lockerStatusFilter === "all" || locker.status === lockerStatusFilter) && matchesSearch(
      lockerSearch,
      locker.locker_number,
      locker.size,
      locker.status,
      stations.find((station) => station.id === locker.station_id)?.name
    )),
    [lockers, lockerSearch, stations, lockerStatusFilter]
  );
  const filteredBookings = useMemo(
    () => bookings.filter((booking) => (bookingStatusFilter === "all" || booking.booking_status === bookingStatusFilter)
      && (bookingPaymentFilter === "all" || booking.payment_status === bookingPaymentFilter)
      && (bookingStationFilter === "all" || booking.station_id === bookingStationFilter)
      && (!bookingFrom || booking.start_time >= `${bookingFrom}T00:00:00`)
      && (!bookingTo || booking.start_time <= `${bookingTo}T23:59:59`)
      && matchesSearch(
      bookingSearch,
      booking.id,
      booking.booking_status,
      booking.payment_status,
      booking.amount,
      booking.stations?.name,
      booking.lockers?.locker_number,
      booking.lockers?.size
    )),
    [bookings, bookingSearch, bookingStatusFilter, bookingPaymentFilter, bookingStationFilter, bookingFrom, bookingTo]
  );
  const filteredProfiles = useMemo(
    () => profiles.filter((profile) => (userRoleFilter === "all" || (adminIds.has(profile.id) ? "admin" : "customer") === userRoleFilter) && matchesSearch(
      userSearch,
      profile.full_name,
      profile.email,
      profile.phone,
      adminIds.has(profile.id) ? "admin" : "customer"
    )),
    [profiles, userSearch, adminIds, userRoleFilter]
  );
  const filteredIncidents = useMemo(
    () => incidents.filter((incident) => (incidentStatusFilter === "all" || incident.status === incidentStatusFilter) && matchesSearch(
      incidentSearch,
      incident.title,
      incident.description,
      incident.severity,
      incident.status,
      stations.find((station) => station.id === incident.station_id)?.name,
      lockers.find((locker) => locker.id === incident.locker_id)?.locker_number
    )),
    [incidents, incidentSearch, lockers, stations, incidentStatusFilter]
  );
  const filteredMessages = useMemo(
    () => contactMessages.filter((message) => (messageCategoryFilter === "all" || message.category === messageCategoryFilter)
      && (messageStatusFilter === "all" || message.status === messageStatusFilter)
      && matchesSearch(
      messageSearch,
      message.subject,
      message.message,
      message.name,
      message.email,
      message.category,
      message.status,
      message.complaint_status,
      message.booking_id
    )),
    [contactMessages, messageSearch, messageCategoryFilter, messageStatusFilter]
  );
  const filteredEmailDeliveries = emailDeliveries.filter((delivery) =>
    (emailStatusFilter === "all" || delivery.delivery_status === emailStatusFilter)
    && matchesSearch(emailSearch, delivery.booking_id, delivery.event, delivery.source, delivery.delivery_status)
  );
  const pagedStations = paginate(filteredStations, stationPage, 10);
  const pagedLockers = paginate(filteredLockers, lockerPage, 10);
  const pagedBookings = paginate(filteredBookings, bookingPage, 10);
  const pagedProfiles = paginate(filteredProfiles, userPage, 10);
  const pagedIncidents = paginate(filteredIncidents, incidentPage, 10);
  const pagedMessages = paginate(filteredMessages, messagePage, 10);
  const pagedEmailDeliveries = paginate(filteredEmailDeliveries, emailPage, 10);

  const addStation = async () => {
    const errors: Record<string, string> = {};
    if (!stationName.trim()) errors.stationName = "Enter a station name.";
    if (!stationCity.trim()) errors.stationCity = "Enter a city.";
    if (!stationState.trim()) errors.stationState = "Enter a state.";
    if (!stationLocation.trim()) errors.stationLocation = "Enter a station address or location.";
    if (stationOpensAt >= stationClosesAt) errors.stationHours = "Closing time must be later than opening time.";
    setFormErrors((current) => ({ ...current, stationName: errors.stationName || "", stationCity: errors.stationCity || "", stationState: errors.stationState || "", stationLocation: errors.stationLocation || "", stationHours: errors.stationHours || "" }));
    if (Object.keys(errors).length) return;

    setSavingStation(true);
    try {
      const { error } = await supabase.from("stations").insert({
        name: stationName.trim(), city: stationCity.trim(), state: stationState.trim(), location: stationLocation.trim(),
        opens_at: stationOpensAt, closes_at: stationClosesAt, timezone: "Asia/Kolkata", is_active: true,
      });
      if (error) throw error;
      setStationName(""); setStationCity(""); setStationState(""); setStationLocation("");
      setStationOpensAt("09:00"); setStationClosesAt("18:00");
      toast.success("Station created");
      await refreshAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create station.");
    } finally {
      setSavingStation(false);
    }
  };

  const importStationsCsv = async (file: File) => {
    setImporting("stations");
    try {
      const [headerRow, ...rows] = parseCsv(await file.text());
      if (!headerRow || rows.length === 0) throw new Error("The station CSV has no data rows.");
      const headers = headerRow.map((header) => header.toLowerCase());
      const required = ["station_code", "name", "city", "state", "location", "opens_at", "closes_at"];
      const missing = required.filter((header) => !headers.includes(header));
      if (missing.length) throw new Error(`Missing CSV columns: ${missing.join(", ")}`);
      const valueAt = (values: string[], key: string) => values[headers.indexOf(key)]?.trim() || "";
      const errors: string[] = [];
      const seenCodes = new Set<string>();
      const records: Array<{
        station_code: string;
        name: string;
        city: string;
        state: string;
        location: string;
        platform_info: string | null;
        latitude: number | null;
        longitude: number | null;
        opens_at: string;
        closes_at: string;
        timezone: string;
        is_active: boolean;
      }> = [];

      rows.forEach((values, index) => {
        const rowNumber = index + 2;
        const code = valueAt(values, "station_code").toUpperCase();
        const name = valueAt(values, "name");
        const city = valueAt(values, "city");
        const state = valueAt(values, "state");
        const location = valueAt(values, "location");
        const opensAt = normalizeImportTime(valueAt(values, "opens_at"));
        const closesAt = normalizeImportTime(valueAt(values, "closes_at"));
        const latitudeText = valueAt(values, "latitude");
        const longitudeText = valueAt(values, "longitude");
        const latitude = latitudeText ? Number(latitudeText) : null;
        const longitude = longitudeText ? Number(longitudeText) : null;
        const activeText = valueAt(values, "is_active").toLowerCase();

        if (!code || !name || !city || !state || !location) {
          errors.push(`Row ${rowNumber}: station code, name, city, state and location are required.`);
          return;
        }
        if (seenCodes.has(code)) {
          errors.push(`Row ${rowNumber}: duplicate station code ${code} in this file.`);
          return;
        }
        if (!opensAt || !closesAt || opensAt >= closesAt) {
          errors.push(`Row ${rowNumber}: enter valid opening and closing times; closing must be later.`);
          return;
        }
        if ((latitudeText && !Number.isFinite(latitude)) || (longitudeText && !Number.isFinite(longitude))) {
          errors.push(`Row ${rowNumber}: latitude and longitude must be numbers.`);
          return;
        }
        if (activeText && !["true", "false", "1", "0"].includes(activeText)) {
          errors.push(`Row ${rowNumber}: is_active must be true or false.`);
          return;
        }
        seenCodes.add(code);
        records.push({
          station_code: code,
          name,
          city,
          state,
          location,
          platform_info: valueAt(values, "platform_info") || null,
          latitude,
          longitude,
          opens_at: opensAt,
          closes_at: closesAt,
          timezone: valueAt(values, "timezone") || "Asia/Kolkata",
          is_active: activeText ? activeText === "true" || activeText === "1" : true,
        });
      });

      if (records.length === 0) throw new Error(errors.slice(0, 3).join(" ") || "No valid station rows found.");
      const existingCodes = new Set<string>();
      const legacyStations = new Map(
        stations
          .filter((station) => !station.station_code)
          .map((station) => [stationIdentity(station), station.id])
      );
      let legacyUpdatedCount = 0;
      for (const batch of splitIntoBatches(records)) {
        const { data: existingRows, error: lookupError } = await supabase
          .from("stations")
          .select("station_code")
          .in("station_code", batch.map((record) => record.station_code));
        if (lookupError) throw lookupError;
        (existingRows || []).forEach((station) => {
          if (station.station_code) existingCodes.add(station.station_code.toUpperCase());
        });
        const codedRows = [];
        for (const record of batch) {
          const legacyId = existingCodes.has(record.station_code)
            ? undefined
            : legacyStations.get(stationIdentity(record));
          if (legacyId) {
            const { error } = await supabase.from("stations").update(record).eq("id", legacyId);
            if (error) throw error;
            legacyUpdatedCount += 1;
          } else {
            codedRows.push(record);
          }
        }
        if (codedRows.length) {
          const { error } = await supabase.from("stations").upsert(codedRows, { onConflict: "station_code" });
          if (error) throw error;
        }
      }
      await refreshAll();
      const updatedCount = records.filter((record) => existingCodes.has(record.station_code)).length + legacyUpdatedCount;
      toast.success(`Imported ${records.length} station${records.length === 1 ? "" : "s"} (${records.length - updatedCount} added, ${updatedCount} updated).`);
      if (errors.length) toast.error(`${errors.length} row${errors.length === 1 ? " was" : "s were"} skipped. ${errors.slice(0, 2).join(" ")}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not import station CSV.");
    } finally {
      setImporting(null);
    }
  };

  const importLockersCsv = async (file: File) => {
    setImporting("lockers");
    try {
      const [headerRow, ...rows] = parseCsv(await file.text());
      if (!headerRow || rows.length === 0) throw new Error("The locker CSV has no data rows.");
      const headers = headerRow.map((header) => header.toLowerCase());
      const required = ["station_code", "locker_number", "size", "hourly_rate", "daily_rate"];
      const missing = required.filter((header) => !headers.includes(header));
      if (missing.length) throw new Error(`Missing CSV columns: ${missing.join(", ")}`);
      const valueAt = (values: string[], key: string) => values[headers.indexOf(key)]?.trim() || "";
      const stationCodes = [...new Set(rows.map((values) => valueAt(values, "station_code").toUpperCase()).filter(Boolean))];
      const { data: stationRows, error: stationError } = await supabase
        .from("stations")
        .select("id, station_code")
        .in("station_code", stationCodes);
      if (stationError) throw stationError;
      const stationIdsByCode = new Map((stationRows || []).map((station) => [station.station_code?.toUpperCase(), station.id]));
      const seenKeys = new Set<string>();
      const sizeKeys = new Set(lockerSizes.map((size) => size.name.toLowerCase()));
      const errors: string[] = [];
      const records: Array<{
        station_id: string;
        locker_number: string;
        size: string;
        hourly_rate: number;
        daily_rate: number;
        status: "available" | "maintenance";
      }> = [];

      rows.forEach((values, index) => {
        const rowNumber = index + 2;
        const code = valueAt(values, "station_code").toUpperCase();
        const stationId = stationIdsByCode.get(code);
        const lockerNumber = valueAt(values, "locker_number");
        const size = normalizeLockerSizeName(valueAt(values, "size"));
        const hourlyRate = Number(valueAt(values, "hourly_rate"));
        const dailyRate = Number(valueAt(values, "daily_rate"));
        const statusValue = valueAt(values, "status").toLowerCase() || "available";
        if (!stationId) {
          errors.push(`Row ${rowNumber}: station code ${code || "(empty)"} was not found.`);
          return;
        }
        if (!lockerNumber || !size || !sizeKeys.has(size)) {
          errors.push(`Row ${rowNumber}: enter a locker number and a size already configured in Admin → Lockers.`);
          return;
        }
        if (!Number.isFinite(hourlyRate) || hourlyRate <= 0 || !Number.isFinite(dailyRate) || dailyRate <= 0) {
          errors.push(`Row ${rowNumber}: hourly and daily rates must be greater than zero.`);
          return;
        }
        if (!["available", "maintenance"].includes(statusValue)) {
          errors.push(`Row ${rowNumber}: imported status must be available or maintenance; booked lockers cannot be imported.`);
          return;
        }
        const key = `${stationId}:${lockerNumber.toLowerCase()}`;
        if (seenKeys.has(key)) {
          errors.push(`Row ${rowNumber}: locker ${lockerNumber} already exists at station ${code}.`);
          return;
        }
        seenKeys.add(key);
        records.push({ station_id: stationId, locker_number: lockerNumber, size, hourly_rate: hourlyRate, daily_rate: dailyRate, status: statusValue as "available" | "maintenance" });
      });

      let insertedCount = 0;
      if (records.length) {
        for (const batch of splitIntoBatches(records)) {
          const { data, error } = await supabase
            .from("lockers")
            .upsert(batch, { onConflict: "station_id,locker_number", ignoreDuplicates: true })
            .select("id");
          if (error) throw error;
          insertedCount += data?.length || 0;
        }
      }
      await refreshAll();
      if (insertedCount) toast.success(`Added ${insertedCount} locker${insertedCount === 1 ? "" : "s"}.`);
      if (insertedCount < records.length) errors.push(`${records.length - insertedCount} locker row(s) already existed and were ignored.`);
      if (errors.length) toast.error(`${errors.length} row${errors.length === 1 ? " was" : "s were"} skipped. ${errors.slice(0, 2).join(" ")}`);
      if (!records.length && !errors.length) toast.error("No valid locker rows found.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not import locker CSV.");
    } finally {
      setImporting(null);
    }
  };

  const deleteStation = async (id: string) => {
    if (lockers.some((locker) => locker.station_id === id)) {
      return toast.error("Move or remove this station's lockers before deleting it. Booked inventory must be preserved.");
    }
    const { error } = await supabase.from("stations").delete().eq("id", id);
    if (error) return toast.error(error.message);
    await refreshAll();
  };

  const saveStationHours = async (stationId: string, opensAt: string, closesAt: string) => {
    if (opensAt >= closesAt) return toast.error("Closing time must be later than opening time");
    const { error } = await supabase.from("stations").update({ opens_at: opensAt, closes_at: closesAt }).eq("id", stationId);
    if (error) return toast.error(error.message);
    toast.success("Operating hours updated");
    await refreshAll();
  };

  const addLockerSize = async () => {
    const normalizedName = normalizeLockerSizeName(newLockerSizeName);
    if (!normalizedName) return toast.error("Enter a valid locker size name");

    const { error } = await supabase.from("locker_sizes").insert({
      name: normalizedName,
      display_name: formatLockerSizeLabel(normalizedName),
      dimensions: newLockerSizeDimensions.trim() || null,
      sort_order: lockerSizes.length + 1,
    });
    if (error) return toast.error(error.message);

    setNewLockerSizeName("");
    setNewLockerSizeDimensions("");
    toast.success("Locker size added");
    await refreshAll();
    setLockerSize(normalizedName);
  };

  const addLocker = async () => {
    const errors: Record<string, string> = {};
    if (!lockerStationId) errors.lockerStationId = "Choose the station for this locker.";
    if (!lockerNumber.trim()) errors.lockerNumber = "Enter a locker number.";
    if (!lockerSize) errors.lockerSize = "Choose a locker size.";
    const hourly = Number(lockerRateHourly);
    const daily = Number(lockerRateDaily);
    if (!Number.isFinite(hourly) || hourly <= 0) errors.lockerRateHourly = "Enter an hourly rate greater than 0.";
    if (!Number.isFinite(daily) || daily <= 0) errors.lockerRateDaily = "Enter a daily rate greater than 0.";
    setFormErrors((current) => ({ ...current, lockerStationId: errors.lockerStationId || "", lockerNumber: errors.lockerNumber || "", lockerSize: errors.lockerSize || "", lockerRateHourly: errors.lockerRateHourly || "", lockerRateDaily: errors.lockerRateDaily || "" }));
    if (Object.keys(errors).length) return;

    setSavingLocker(true);
    try {
      const { error } = await supabase.from("lockers").insert({ station_id: lockerStationId, locker_number: lockerNumber.trim(), size: lockerSize, status: "available", hourly_rate: hourly, daily_rate: daily });
      if (error) throw error;
      setLockerNumber("");
      toast.success("Locker created");
      await refreshAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create locker.");
    } finally {
      setSavingLocker(false);
    }
  };

  const updateLockerStatus = async (locker: Locker, status: "available" | "maintenance") => {
    if (locker.status === "booked") return toast.error("A booked locker status is managed by its booking.");
    if (status === "maintenance" && bookings.some((booking) => booking.locker_id === locker.id && booking.booking_status === "active")) {
      return toast.error("This locker has an active booking and cannot be put into maintenance.");
    }
    const { error } = await supabase.from("lockers").update({ status }).eq("id", locker.id);
    if (error) return toast.error(error.message);
    toast.success(status === "maintenance" ? "Locker removed from customer availability." : "Locker is available for booking.");
    await refreshAll();
  };

  const deleteLocker = async (id: string) => {
    if (bookings.some((booking) => booking.locker_id === id)) {
      return toast.error("This locker has booking history and cannot be deleted.");
    }
    const { error } = await supabase.from("lockers").delete().eq("id", id);
    if (error) return toast.error(error.message);
    await refreshAll();
  };

  const updateBookingStatus = async (booking: Booking, status: "completed" | "cancelled") => {
    if (status === "cancelled" && !window.confirm("Cancel this booking? No refund will be issued because payment processing is not connected.")) return;
    if (status === "completed" && !window.confirm("Mark this booking completed? The customer will receive a status email.")) return;
    setUpdatingBookingId(booking.id);
    try {
      const { error } = await supabase.rpc("admin_set_booking_status", { p_booking_id: booking.id, p_status: status });
      if (error) throw error;
      const session = (await supabase.auth.getSession()).data.session;
      if (session) {
        try {
        const response = await fetch(`${(import.meta.env.VITE_BACKEND_URL || "http://localhost:8082").replace(/\/+$/, "")}/api/email/booking-status`, {
          method: "POST",
          signal: AbortSignal.timeout(30000),
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
          body: JSON.stringify({ bookingId: booking.id }),
        });
          if (!response.ok) toast.error("Booking status updated, but customer email could not be sent. Check Email delivery for the failure.");
        } catch {
          toast.error("Booking status updated, but the email backend could not be reached. Check Email delivery for the failure.");
        }
      }
      await refreshAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update booking status.");
    } finally {
      setUpdatingBookingId(null);
    }
  };

  const toggleAdmin = async (userId: string, makeAdmin: boolean) => {
    if (!makeAdmin && userId === currentUserId) {
      return toast.error("Cannot remove your own admin role");
    }

    const req = makeAdmin
      ? supabase.from("user_roles").upsert({ user_id: userId, role: "admin" }, { onConflict: "user_id,role" })
      : supabase.from("user_roles").delete().eq("user_id", userId).eq("role", "admin");

    const { error } = await req;
    if (error) return toast.error(error.message);
    await refreshAll();
  };

  const markContactMessageRead = async (messageId: string) => {
    const { error } = await supabase
      .from("contact_messages")
      .update({ status: "read" })
      .eq("id", messageId);
    if (error) return toast.error(error.message);
    toast.success("Message marked as read");
    await refreshAll();
  };

  const retryBookingEmail = async (delivery: EmailDelivery) => {
    if (delivery.source !== "booking") return;
    try {
      const session = (await supabase.auth.getSession()).data.session;
      if (!session) throw new Error("Your session expired. Sign in again.");
      const response = await fetch(`${(import.meta.env.VITE_BACKEND_URL || "http://localhost:8082").replace(/\/+$/, "")}/api/email/booking-status`, {
        method: "POST",
        signal: AbortSignal.timeout(30000),
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ bookingId: delivery.booking_id }),
      });
      if (!response.ok) {
        let detail = `HTTP ${response.status}`;
        try { const body = await response.json(); if (typeof body?.message === "string") detail = body.message; } catch { /* Keep status. */ }
        throw new Error(detail);
      }
      toast.success("Email retry requested");
      await refreshAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not retry email");
    }
  };

  const updateComplaintStatus = async (messageId: string, complaintStatus: "submitted" | "in_progress" | "resolved") => {
    const { error } = await supabase
      .from("contact_messages")
      .update({ complaint_status: complaintStatus })
      .eq("id", messageId)
      .eq("category", "complaint");
    if (error) return toast.error(error.message);
    toast.success("Complaint status updated");
    await refreshAll();
  };

  const createIncident = async () => {
    const errors: Record<string, string> = {};
    if (!incidentTitle.trim()) errors.incidentTitle = "Enter a short incident title.";
    if (!incidentDescription.trim()) errors.incidentDescription = "Describe the incident.";
    setFormErrors((current) => ({ ...current, incidentTitle: errors.incidentTitle || "", incidentDescription: errors.incidentDescription || "" }));
    if (Object.keys(errors).length) return;

    setSavingIncident(true);
    try {
      const { error } = await supabase.from("incidents").insert({ title: incidentTitle.trim(), description: incidentDescription.trim(), severity: incidentSeverity, status: "open", station_id: incidentStationId || null, locker_id: incidentLockerId || null, reported_by: currentUserId });
      if (error) throw error;
      setIncidentTitle(""); setIncidentDescription("");
      toast.success("Incident created");
      await refreshAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not submit incident.");
    } finally {
      setSavingIncident(false);
    }
  };

  const updateIncidentStatus = async (id: string, status: Incident["status"]) => {
    const { error } = await supabase
      .from("incidents")
      .update({
        status,
        resolved_at:
          status === "resolved" || status === "closed" ? new Date().toISOString() : null,
      })
      .eq("id", id);
    if (error) return toast.error(error.message);
    await refreshAll();
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        Loading admin panel...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <div className="container mx-auto px-4 py-12 space-y-6">
        <h1 className="text-4xl font-bold">Admin Dashboard</h1>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-4">
          <Card>
            <CardContent className="p-4 flex items-center gap-3">
              <Users className="h-5 w-5 text-foreground" />
              <div>
                <div className="font-bold text-xl">{profiles.length}</div>
                <div className="text-xs text-muted-foreground">Users</div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4 flex items-center gap-3">
              <Building2 className="h-5 w-5 text-foreground" />
              <div>
                <div className="font-bold text-xl">{stations.length}</div>
                <div className="text-xs text-muted-foreground">Stations</div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4 flex items-center gap-3">
              <Lock className="h-5 w-5 text-foreground" />
              <div>
                <div className="font-bold text-xl">{lockers.length}</div>
                <div className="text-xs text-muted-foreground">Lockers</div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4 flex items-center gap-3">
              <Wrench className="h-5 w-5 text-foreground" />
              <div>
                <div className="font-bold text-xl">
                  {bookings.filter((x) => x.booking_status === "active").length}
                </div>
                <div className="text-xs text-muted-foreground">Active</div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4 flex items-center gap-3">
              <DollarSign className="h-5 w-5 text-foreground" />
              <div>
                <div className="font-bold text-xl">INR {stats.revenue.toFixed(0)}</div>
                <div className="text-xs text-muted-foreground">Revenue</div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4 flex items-center gap-3">
              <AlertCircle className="h-5 w-5 text-foreground" />
              <div>
                <div className="font-bold text-xl">{stats.openIncidents}</div>
                <div className="text-xs text-muted-foreground">Incidents</div>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
          {[["Available lockers", stats.availableLockers], ["Occupied lockers", stats.occupiedLockers], ["Total bookings", bookings.length], ["Cancelled", stats.cancelledBookings], ["Completed", stats.completedBookings]].map(([label, value]) => (
            <Card key={label}><CardContent className="p-4"><div className="text-xl font-bold">{value}</div><div className="text-xs text-muted-foreground">{label}</div></CardContent></Card>
          ))}
        </div>

        <Tabs defaultValue="overview" className="space-y-4">
          <TabsList className="flex flex-wrap h-auto">
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="stations">Stations</TabsTrigger>
            <TabsTrigger value="lockers">Lockers</TabsTrigger>
            <TabsTrigger value="bookings">Bookings</TabsTrigger>
            <TabsTrigger value="users">Users</TabsTrigger>
            <TabsTrigger value="incidents">Incidents</TabsTrigger>
            <TabsTrigger value="messages">Messages</TabsTrigger>
            <TabsTrigger value="emails">Email delivery</TabsTrigger>
            <TabsTrigger value="emails">Email delivery</TabsTrigger>
          </TabsList>

          <TabsContent value="overview" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Occupancy Analytics</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{stats.occupancy.toFixed(1)}%</div>
                <div className="h-3 bg-muted rounded mt-2">
                  <div
                    className="h-3 bg-primary rounded"
                    style={{ width: `${Math.min(100, Math.max(0, stats.occupancy))}%` }}
                  />
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="stations" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Import stations from CSV</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <div className="space-y-2">
                  <Label htmlFor="station-csv">Station CSV file</Label>
                  <Input
                    id="station-csv"
                    type="file"
                    accept=".csv,text/csv"
                    disabled={importing !== null}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) void importStationsCsv(file);
                      event.currentTarget.value = "";
                    }}
                  />
                  <p className="text-sm text-muted-foreground">
                    Existing station codes are updated; new codes add stations and preserve their locker inventory.
                    <a className="ml-1 font-medium text-foreground underline decoration-accent underline-offset-4" href="/station_import_template.csv" download>
                      Download template
                    </a>
                  </p>
                </div>
                {importing === "stations" && <p className="text-sm font-medium">Importing stations…</p>}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Add Station</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div className="space-y-2">
                  <Label htmlFor="new-station-name">Station name</Label>
                  <Input id="new-station-name" placeholder="e.g. Thane" value={stationName} aria-invalid={Boolean(formErrors.stationName)} onChange={(e) => { setStationName(e.target.value); setFormErrors((current) => ({ ...current, stationName: "" })); }} />
                  {formErrors.stationName && <p role="alert" className="text-sm text-destructive">{formErrors.stationName}</p>}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="new-station-city">City</Label>
                  <Input id="new-station-city" placeholder="e.g. Thane" value={stationCity} aria-invalid={Boolean(formErrors.stationCity)} onChange={(e) => { setStationCity(e.target.value); setFormErrors((current) => ({ ...current, stationCity: "" })); }} />
                  {formErrors.stationCity && <p role="alert" className="text-sm text-destructive">{formErrors.stationCity}</p>}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="new-station-state">State</Label>
                  <Input id="new-station-state" placeholder="e.g. Maharashtra" value={stationState} aria-invalid={Boolean(formErrors.stationState)} onChange={(e) => { setStationState(e.target.value); setFormErrors((current) => ({ ...current, stationState: "" })); }} />
                  {formErrors.stationState && <p role="alert" className="text-sm text-destructive">{formErrors.stationState}</p>}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="new-station-location">Location / address</Label>
                  <Input id="new-station-location" placeholder="e.g. Thane station, station road" value={stationLocation} aria-invalid={Boolean(formErrors.stationLocation)} onChange={(e) => { setStationLocation(e.target.value); setFormErrors((current) => ({ ...current, stationLocation: "" })); }} />
                  {formErrors.stationLocation && <p role="alert" className="text-sm text-destructive">{formErrors.stationLocation}</p>}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="new-station-opens">Opens (station local time)</Label>
                  <Input id="new-station-opens" type="time" step="1800" value={stationOpensAt} aria-invalid={Boolean(formErrors.stationHours)} onChange={(e) => { setStationOpensAt(e.target.value); setFormErrors((current) => ({ ...current, stationHours: "" })); }} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="new-station-closes">Closes (station local time)</Label>
                  <Input id="new-station-closes" type="time" step="1800" value={stationClosesAt} aria-invalid={Boolean(formErrors.stationHours)} onChange={(e) => { setStationClosesAt(e.target.value); setFormErrors((current) => ({ ...current, stationHours: "" })); }} />
                  {formErrors.stationHours && <p role="alert" className="text-sm text-destructive">{formErrors.stationHours}</p>}
                </div>
                <Button className="sm:col-span-2 lg:col-span-3" onClick={addStation} disabled={savingStation}>
                  {savingStation ? "Creating…" : "Create Station"}
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Stations</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <SearchFilter id="admin-station-search" label="Search stations" placeholder="Name, station code, city, or state" value={stationSearch} onChange={setStationSearch} />
                <div className="flex flex-wrap items-center gap-2">
                  <Label htmlFor="admin-station-state">State</Label>
                  <select id="admin-station-state" className="h-10 rounded-xl border border-foreground/30 bg-card px-3 text-sm" value={stationStateFilter} onChange={(event) => setStationStateFilter(event.target.value)}>
                    <option value="all">All states</option>
                    {[...new Set(stations.map((station) => station.state).filter(Boolean))].sort().map((state) => <option key={state} value={state}>{state}</option>)}
                  </select>
                  <Button type="button" size="sm" variant="ghost" onClick={() => { setStationSearch(""); setStationStateFilter("all"); }}>Clear filters</Button>
                </div>
                {filteredStations.length === 0 ? (
                  <p className="py-3 text-sm text-muted-foreground">No stations match this search.</p>
                ) : pagedStations.items.map((station) => (
                  <div
                    key={station.id}
                    className="flex flex-col gap-3 rounded-xl border border-foreground/15 px-3 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <div className="font-semibold">{station.name}</div>
                      <div className="text-sm text-muted-foreground">
                        {station.city}, {station.state} · {station.opens_at?.slice(0, 5)}–{station.closes_at?.slice(0, 5)} ({station.timezone || "Asia/Kolkata"})
                      </div>
                      <div className="mt-1 text-sm">
                        {(() => {
                          const inventory = lockers.filter((locker) => locker.station_id === station.id);
                          return `${inventory.length} lockers · ${inventory.filter((locker) => locker.status === "available").length} available · ${inventory.filter((locker) => locker.status === "booked").length} booked · ${inventory.filter((locker) => locker.status === "maintenance").length} maintenance`;
                        })()}
                      </div>
                    </div>
                    <div className="grid w-full grid-cols-2 gap-2 sm:w-auto sm:grid-cols-[auto_auto_auto_auto] sm:items-center">
                      <Input aria-label={`Opening time for ${station.name}`} className="w-full sm:w-32" type="time" step="1800" defaultValue={station.opens_at?.slice(0, 5) || "09:00"} id={`open-${station.id}`} />
                      <Input aria-label={`Closing time for ${station.name}`} className="w-full sm:w-32" type="time" step="1800" defaultValue={station.closes_at?.slice(0, 5) || "18:00"} id={`close-${station.id}`} />
                      <Button size="sm" variant="outline" onClick={() => saveStationHours(station.id, (document.getElementById(`open-${station.id}`) as HTMLInputElement).value, (document.getElementById(`close-${station.id}`) as HTMLInputElement).value)}>Save hours</Button>
                      <Button className="w-full sm:w-auto" variant="destructive" size="sm" onClick={() => deleteStation(station.id)}>Delete</Button>
                    </div>
                  </div>
                ))}
                <PaginationControls page={pagedStations.page} pageCount={pagedStations.pageCount} itemCount={filteredStations.length} pageSize={10} onPageChange={setStationPage} />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="lockers" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Import locker capacity from CSV</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <Label htmlFor="locker-csv">Locker inventory CSV file</Label>
                <Input
                  id="locker-csv"
                  type="file"
                  accept=".csv,text/csv"
                  disabled={importing !== null}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void importLockersCsv(file);
                    event.currentTarget.value = "";
                  }}
                />
                <p className="text-sm text-muted-foreground">
                  Imports add lockers using a station code and configured locker size. Existing locker numbers are skipped.
                  <a className="ml-1 font-medium text-foreground underline decoration-accent underline-offset-4" href="/locker_import_template.csv" download>
                    Download template
                  </a>
                </p>
                {importing === "lockers" && <p className="text-sm font-medium">Importing lockers…</p>}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Locker Sizes</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <div className="space-y-2">
                    <Label htmlFor="new-locker-size">Size key</Label>
                    <Input id="new-locker-size" placeholder="e.g. extra_large" value={newLockerSizeName} onChange={(e) => setNewLockerSizeName(e.target.value)} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="new-locker-dimensions">Dimensions</Label>
                    <Input id="new-locker-dimensions" placeholder="e.g. Side 45 cm, Height 55 cm" value={newLockerSizeDimensions} onChange={(e) => setNewLockerSizeDimensions(e.target.value)} />
                  </div>
                  <div className="flex items-end">
                    <Button className="w-full md:w-auto" onClick={addLockerSize}>Add Locker Size</Button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {lockerSizes.map((size) => (
                    <Badge key={size.name} variant="secondary">
                      {size.display_name} ({size.name})
                      {size.dimensions ? ` | ${size.dimensions}` : ""}
                    </Badge>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Add Locker</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div className="space-y-2">
                  <Label htmlFor="new-locker-station">Station</Label>
                  <SearchFilter id="new-locker-station-search" label="Search stations for locker" placeholder="Station name, city, or state" value={lockerStationSearch} onChange={setLockerStationSearch} />
                  <select id="new-locker-station" aria-invalid={Boolean(formErrors.lockerStationId)} className="h-11 w-full rounded-2xl border border-foreground/30 bg-card px-4 text-sm shadow-soft" value={lockerStationId} onChange={(e) => { setLockerStationId(e.target.value); setFormErrors((current) => ({ ...current, lockerStationId: "" })); }}>
                    <option value="">Choose a station</option>
                    {stations.filter((station) => matchesSearch(lockerStationSearch, station.name, station.city, station.state) || station.id === lockerStationId).map((station) => <option key={station.id} value={station.id}>{station.name}, {station.city}</option>)}
                  </select>
                  {formErrors.lockerStationId && <p role="alert" className="text-sm text-destructive">{formErrors.lockerStationId}</p>}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="new-locker-number">Locker number</Label>
                  <Input id="new-locker-number" placeholder="e.g. T-01" value={lockerNumber} aria-invalid={Boolean(formErrors.lockerNumber)} onChange={(e) => { setLockerNumber(e.target.value); setFormErrors((current) => ({ ...current, lockerNumber: "" })); }} />
                  {formErrors.lockerNumber && <p role="alert" className="text-sm text-destructive">{formErrors.lockerNumber}</p>}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="new-locker-size">Locker size</Label>
                  <select id="new-locker-size" className="h-11 w-full rounded-2xl border border-foreground/30 bg-card px-4 text-sm shadow-soft" value={lockerSize} onChange={(e) => setLockerSize(e.target.value)}>
                    {lockerSizes.map((size) => <option key={size.name} value={size.name}>{size.display_name}</option>)}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="new-locker-hourly-rate">Hourly rate (INR)</Label>
                  <Input id="new-locker-hourly-rate" type="number" min="0.01" step="0.01" placeholder="e.g. 35" value={lockerRateHourly} aria-invalid={Boolean(formErrors.lockerRateHourly)} onChange={(e) => { setLockerRateHourly(e.target.value); setFormErrors((current) => ({ ...current, lockerRateHourly: "" })); }} />
                  {formErrors.lockerRateHourly && <p role="alert" className="text-sm text-destructive">{formErrors.lockerRateHourly}</p>}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="new-locker-daily-rate">Daily rate (INR)</Label>
                  <Input id="new-locker-daily-rate" type="number" min="0.01" step="0.01" placeholder="e.g. 320" value={lockerRateDaily} aria-invalid={Boolean(formErrors.lockerRateDaily)} onChange={(e) => { setLockerRateDaily(e.target.value); setFormErrors((current) => ({ ...current, lockerRateDaily: "" })); }} />
                  {formErrors.lockerRateDaily && <p role="alert" className="text-sm text-destructive">{formErrors.lockerRateDaily}</p>}
                </div>
                <div className="flex items-end">
                  <Button className="w-full" onClick={addLocker} disabled={lockerSizes.length === 0 || savingLocker}>
                    {savingLocker ? "Creating…" : "Create Locker"}
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Lockers</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <SearchFilter id="admin-locker-search" label="Search lockers" placeholder="Locker number, station, size, or status" value={lockerSearch} onChange={setLockerSearch} />
                <div className="flex flex-wrap items-center gap-2">
                  <Label htmlFor="admin-locker-status">Status</Label>
                  <select id="admin-locker-status" className="h-10 rounded-xl border border-foreground/30 bg-card px-3 text-sm" value={lockerStatusFilter} onChange={(event) => setLockerStatusFilter(event.target.value)}>
                    <option value="all">All statuses</option><option value="available">Available</option><option value="booked">Booked</option><option value="maintenance">Maintenance</option>
                  </select>
                  <Button type="button" size="sm" variant="ghost" onClick={() => { setLockerSearch(""); setLockerStatusFilter("all"); }}>Clear filters</Button>
                </div>
                {filteredLockers.length === 0 ? (
                  <p className="py-3 text-sm text-muted-foreground">No lockers match this search.</p>
                ) : pagedLockers.items.map((locker) => (
                  <div
                    key={locker.id}
                    className="flex flex-col gap-3 rounded border p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <div className="font-semibold">
                        #{locker.locker_number} ({formatLockerSizeLabel(locker.size)})
                      </div>
                      <div className="text-sm text-muted-foreground">
                        {stations.find((station) => station.id === locker.station_id)?.name || "Unknown"} |{" "}
                        {locker.status}
                      </div>
                    </div>
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <Select
                        value={locker.status}
                        disabled={locker.status === "booked"}
                        onValueChange={(value: "available" | "maintenance") => void updateLockerStatus(locker, value)}
                      >
                        <SelectTrigger className="w-full sm:w-44" aria-label={`Capacity status for locker ${locker.locker_number}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="available">Available for booking</SelectItem>
                          <SelectItem value="maintenance">Out of service</SelectItem>
                          {locker.status === "booked" && <SelectItem value="booked" disabled>Booked (managed by reservation)</SelectItem>}
                        </SelectContent>
                      </Select>
                      <Button className="w-full sm:w-auto" variant="destructive" size="sm" onClick={() => deleteLocker(locker.id)}>
                        Delete
                      </Button>
                    </div>
                  </div>
                ))}
                <PaginationControls page={pagedLockers.page} pageCount={pagedLockers.pageCount} itemCount={filteredLockers.length} pageSize={10} onPageChange={setLockerPage} />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="bookings">
            <Card>
              <CardHeader>
                <CardTitle>Bookings</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <SearchFilter id="admin-booking-search" label="Search bookings" placeholder="Station, locker, booking ID, or status" value={bookingSearch} onChange={setBookingSearch} />
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <div className="space-y-1"><Label htmlFor="admin-booking-status">Booking status</Label><select id="admin-booking-status" className="h-10 w-full rounded-xl border border-foreground/30 bg-card px-3 text-sm" value={bookingStatusFilter} onChange={(event) => setBookingStatusFilter(event.target.value)}><option value="all">All statuses</option><option value="active">Active</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select></div>
                  <div className="space-y-1"><Label htmlFor="admin-payment-status">Payment status</Label><select id="admin-payment-status" className="h-10 w-full rounded-xl border border-foreground/30 bg-card px-3 text-sm" value={bookingPaymentFilter} onChange={(event) => setBookingPaymentFilter(event.target.value)}><option value="all">All payment statuses</option>{[...new Set(bookings.map((booking) => booking.payment_status).filter(Boolean))].sort().map((status) => <option key={status} value={status}>{status}</option>)}</select></div>
                  <div className="space-y-1"><Label htmlFor="admin-booking-station">Station</Label><select id="admin-booking-station" className="h-10 w-full rounded-xl border border-foreground/30 bg-card px-3 text-sm" value={bookingStationFilter} onChange={(event) => setBookingStationFilter(event.target.value)}><option value="all">All stations</option>{stations.map((station) => <option key={station.id} value={station.id}>{station.name}, {station.city}</option>)}</select></div>
                  <div className="space-y-1"><Label htmlFor="admin-booking-from">From date</Label><Input id="admin-booking-from" type="date" value={bookingFrom} onChange={(event) => setBookingFrom(event.target.value)} /></div>
                  <div className="space-y-1"><Label htmlFor="admin-booking-to">To date</Label><Input id="admin-booking-to" type="date" value={bookingTo} onChange={(event) => setBookingTo(event.target.value)} /></div>
                  <div className="flex items-end"><Button type="button" variant="ghost" onClick={() => { setBookingSearch(""); setBookingStatusFilter("all"); setBookingPaymentFilter("all"); setBookingStationFilter("all"); setBookingFrom(""); setBookingTo(""); }}>Clear filters</Button></div>
                </div>
                {filteredBookings.length === 0 ? (
                  <p className="py-3 text-sm text-muted-foreground">No bookings match this search.</p>
                ) : pagedBookings.items.map((booking) => (
                  <div
                    key={booking.id}
                    className="flex flex-col gap-3 rounded border p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <div className="font-semibold">
                        {booking.stations?.name || "-"} | Locker {booking.lockers?.locker_number || "-"} (
                        {booking.lockers?.size ? formatLockerSizeLabel(booking.lockers.size) : "-"})
                      </div>
                      <div className="text-sm text-muted-foreground">INR {booking.amount}</div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="secondary">{booking.booking_status}</Badge>
                      {booking.booking_status === "active" && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={updatingBookingId === booking.id}
                            onClick={() => updateBookingStatus(booking, "completed")}
                          >
                            {updatingBookingId === booking.id ? "Updating…" : "Complete"}
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            disabled={updatingBookingId === booking.id}
                            onClick={() => updateBookingStatus(booking, "cancelled")}
                          >
                            Cancel
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
                <PaginationControls page={pagedBookings.page} pageCount={pagedBookings.pageCount} itemCount={filteredBookings.length} pageSize={10} onPageChange={setBookingPage} />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="users">
            <Card>
              <CardHeader>
                <CardTitle>Users</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <SearchFilter id="admin-user-search" label="Search users" placeholder="Name, email, phone, or role" value={userSearch} onChange={setUserSearch} />
                <div className="flex flex-wrap items-center gap-2"><Label htmlFor="admin-user-role">Role</Label><select id="admin-user-role" className="h-10 rounded-xl border border-foreground/30 bg-card px-3 text-sm" value={userRoleFilter} onChange={(event) => setUserRoleFilter(event.target.value)}><option value="all">All roles</option><option value="customer">Customer</option><option value="admin">Admin</option></select><Button type="button" size="sm" variant="ghost" onClick={() => { setUserSearch(""); setUserRoleFilter("all"); }}>Clear filters</Button></div>
                {filteredProfiles.length === 0 ? (
                  <p className="py-3 text-sm text-muted-foreground">No users match this search.</p>
                ) : pagedProfiles.items.map((profile) => (
                  <div
                    key={profile.id}
                    className="flex flex-col gap-3 rounded border p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <div className="font-semibold">{profile.full_name}</div>
                      <div className="text-sm text-muted-foreground">{profile.email}</div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={adminIds.has(profile.id) ? "default" : "secondary"}>
                        {adminIds.has(profile.id) ? "Admin" : "Customer"}
                      </Badge>
                      {adminIds.has(profile.id) ? (
                        <Button size="sm" variant="outline" onClick={() => toggleAdmin(profile.id, false)}>
                          Remove Admin
                        </Button>
                      ) : (
                        <Button size="sm" variant="outline" onClick={() => toggleAdmin(profile.id, true)}>
                          Make Admin
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
                <PaginationControls page={pagedProfiles.page} pageCount={pagedProfiles.pageCount} itemCount={filteredProfiles.length} pageSize={10} onPageChange={setUserPage} />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="incidents" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Report Incident</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="incident-title">Title</Label>
                  <Input id="incident-title" placeholder="Short incident summary" value={incidentTitle} aria-invalid={Boolean(formErrors.incidentTitle)} onChange={(e) => { setIncidentTitle(e.target.value); setFormErrors((current) => ({ ...current, incidentTitle: "" })); }} />
                  {formErrors.incidentTitle && <p role="alert" className="text-sm text-destructive">{formErrors.incidentTitle}</p>}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="incident-severity">Severity</Label>
                  <select id="incident-severity" className="h-11 w-full rounded-2xl border border-foreground/30 bg-card px-4 text-sm shadow-soft" value={incidentSeverity} onChange={(e) => setIncidentSeverity(e.target.value as Incident["severity"])}>
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="critical">Critical</option>
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="incident-station">Station (optional)</Label>
                  <SearchFilter id="incident-station-search" label="Search incident stations" placeholder="Station name, city, or state" value={incidentStationSearch} onChange={setIncidentStationSearch} />
                  <select id="incident-station" className="h-11 w-full rounded-2xl border border-foreground/30 bg-card px-4 text-sm shadow-soft" value={incidentStationId} onChange={(e) => setIncidentStationId(e.target.value)}>
                    <option value="">Choose a station</option>
                    {stations.filter((station) => matchesSearch(incidentStationSearch, station.name, station.city, station.state) || station.id === incidentStationId).map((station) => <option key={station.id} value={station.id}>{station.name}, {station.city}</option>)}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="incident-locker">Locker (optional)</Label>
                  <SearchFilter id="incident-locker-search" label="Search incident lockers" placeholder="Locker number, size, or station" value={incidentLockerSearch} onChange={setIncidentLockerSearch} />
                  <select id="incident-locker" className="h-11 w-full rounded-2xl border border-foreground/30 bg-card px-4 text-sm shadow-soft" value={incidentLockerId} onChange={(e) => setIncidentLockerId(e.target.value)}>
                    <option value="">Choose a locker</option>
                    {lockers.filter((locker) => matchesSearch(incidentLockerSearch, locker.locker_number, locker.size, stations.find((station) => station.id === locker.station_id)?.name) || locker.id === incidentLockerId).map((locker) => <option key={locker.id} value={locker.id}>{locker.locker_number} ({locker.size})</option>)}
                  </select>
                </div>
                <div className="space-y-2 md:col-span-2">
                  <Label htmlFor="incident-description">Description</Label>
                  <Textarea id="incident-description" placeholder="Describe what happened" rows={4} value={incidentDescription} aria-invalid={Boolean(formErrors.incidentDescription)} onChange={(e) => { setIncidentDescription(e.target.value); setFormErrors((current) => ({ ...current, incidentDescription: "" })); }} />
                  {formErrors.incidentDescription && <p role="alert" className="text-sm text-destructive">{formErrors.incidentDescription}</p>}
                </div>
                <Button className="md:col-span-2" onClick={createIncident} disabled={savingIncident}>
                  {savingIncident ? "Submitting…" : "Submit Incident"}
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Incident Reports</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <SearchFilter id="admin-incident-search" label="Search incident reports" placeholder="Title, details, station, locker, or status" value={incidentSearch} onChange={setIncidentSearch} />
                <div className="flex flex-wrap items-center gap-2"><Label htmlFor="admin-incident-status-filter">Status</Label><select id="admin-incident-status-filter" className="h-10 rounded-xl border border-foreground/30 bg-card px-3 text-sm" value={incidentStatusFilter} onChange={(event) => setIncidentStatusFilter(event.target.value)}><option value="all">All statuses</option><option value="open">Open</option><option value="in_progress">In progress</option><option value="resolved">Resolved</option><option value="closed">Closed</option></select><Button type="button" size="sm" variant="ghost" onClick={() => { setIncidentSearch(""); setIncidentStatusFilter("all"); }}>Clear filters</Button></div>
                {filteredIncidents.length === 0 ? (
                  <p className="py-3 text-sm text-muted-foreground">No incidents match this search.</p>
                ) : pagedIncidents.items.map((incident) => (
                  <div
                    key={incident.id}
                    className="flex flex-col gap-3 rounded border p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <div className="font-semibold">{incident.title}</div>
                      <div className="text-sm text-muted-foreground">{incident.description}</div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="secondary">{incident.severity}</Badge>
                      <select
                        className="h-9 rounded-md border border-foreground/30 bg-card px-2 text-sm"
                        aria-label={`Update incident status for ${incident.title}`}
                        value={incident.status}
                        onChange={(e) => updateIncidentStatus(incident.id, e.target.value as Incident["status"])}
                      >
                        <option value="open">open</option>
                        <option value="in_progress">in_progress</option>
                        <option value="resolved">resolved</option>
                        <option value="closed">closed</option>
                      </select>
                    </div>
                  </div>
                ))}
                <PaginationControls page={pagedIncidents.page} pageCount={pagedIncidents.pageCount} itemCount={filteredIncidents.length} pageSize={10} onPageChange={setIncidentPage} />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="messages" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Messages &amp; Complaints ({contactMessages.filter((message) => message.status === "new").length} new)</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {contactMessages.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No messages have been received.</p>
                ) : (
                  <>
                    <SearchFilter id="admin-message-search" label="Search messages and complaints" placeholder="Subject, sender, email, or message text" value={messageSearch} onChange={setMessageSearch} />
                    <div className="flex flex-wrap items-center gap-2"><Label htmlFor="admin-message-category">Type</Label><select id="admin-message-category" className="h-10 rounded-xl border border-foreground/30 bg-card px-3 text-sm" value={messageCategoryFilter} onChange={(event) => setMessageCategoryFilter(event.target.value)}><option value="all">Messages and complaints</option><option value="message">Messages</option><option value="complaint">Complaints</option></select><Label htmlFor="admin-message-status">Inbox status</Label><select id="admin-message-status" className="h-10 rounded-xl border border-foreground/30 bg-card px-3 text-sm" value={messageStatusFilter} onChange={(event) => setMessageStatusFilter(event.target.value)}><option value="all">All statuses</option><option value="new">New</option><option value="read">Read</option></select><Button type="button" size="sm" variant="ghost" onClick={() => { setMessageSearch(""); setMessageCategoryFilter("all"); setMessageStatusFilter("all"); }}>Clear filters</Button></div>
                    {filteredMessages.length === 0 ? (
                      <p className="text-sm text-muted-foreground">No messages or complaints match this search.</p>
                    ) : pagedMessages.items.map((message) => (
                  <article key={message.id} className="space-y-3 rounded-lg border p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="mb-1 flex flex-wrap items-center gap-2">
                          <h3 className="font-semibold">{message.subject}</h3>
                          <Badge variant={message.category === "complaint" ? "destructive" : "outline"}>
                            {message.category === "complaint" ? "Complaint" : "Message"}
                          </Badge>
                        </div>
                        <p className="text-sm text-muted-foreground">
                          {message.name} · <a className="underline" href={`mailto:${message.email}`}>{message.email}</a>
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {new Date(message.created_at).toLocaleString()}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant={message.status === "new" ? "default" : "secondary"}>{message.status}</Badge>
                        {message.status === "new" && (
                          <Button size="sm" variant="outline" onClick={() => void markContactMessageRead(message.id)}>
                            Mark as read
                          </Button>
                        )}
                      </div>
                    </div>
                    {message.category === "complaint" && (
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="text-sm text-muted-foreground">Complaint progress</span>
                        <Select
                          value={message.complaint_status || "submitted"}
                          onValueChange={(value: "submitted" | "in_progress" | "resolved") => void updateComplaintStatus(message.id, value)}
                        >
                          <SelectTrigger className="w-44" aria-label={`Update complaint status for ${message.subject}`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="submitted">Submitted</SelectItem>
                            <SelectItem value="in_progress">In progress</SelectItem>
                            <SelectItem value="resolved">Resolved</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                    <p className="whitespace-pre-wrap break-words text-sm">{message.message}</p>
                    {message.booking_id && (() => {
                      const booking = bookings.find((item) => item.id === message.booking_id);
                      return (
                        <p className="text-sm text-muted-foreground">
                          Related booking: {booking
                            ? `${booking.stations?.name || "Station"} · Locker ${booking.lockers?.locker_number || "—"} · ${new Date(booking.start_time).toLocaleString()} · ${booking.id.slice(0, 8)}`
                            : message.booking_id}
                        </p>
                      );
                    })()}
                  </article>
                    ))}
                    <PaginationControls page={pagedMessages.page} pageCount={pagedMessages.pageCount} itemCount={filteredMessages.length} pageSize={10} onPageChange={setMessagePage} />
                  </>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="emails">
            <Card>
              <CardHeader>
                <CardTitle>Email delivery history</CardTitle>
                <p className="text-sm text-muted-foreground">Review booking confirmations and reminders. Failed booking emails can be retried here.</p>
              </CardHeader>
              <CardContent className="space-y-3">
                <SearchFilter id="admin-email-search" label="Search email delivery history" placeholder="Booking ID, event, or delivery source" value={emailSearch} onChange={setEmailSearch} />
                <div className="flex flex-wrap items-center gap-2"><Label htmlFor="admin-email-status">Delivery status</Label><select id="admin-email-status" className="h-10 rounded-xl border border-foreground/30 bg-card px-3 text-sm" value={emailStatusFilter} onChange={(event) => setEmailStatusFilter(event.target.value)}><option value="all">All delivery statuses</option><option value="failed">Failed</option><option value="sending">Sending</option><option value="sent">Sent</option></select><Button type="button" size="sm" variant="ghost" onClick={() => { setEmailSearch(""); setEmailStatusFilter("all"); }}>Clear filters</Button></div>
                {emailDeliveryUnavailable ? (
                  <p className="text-sm text-muted-foreground">Email delivery history is unavailable. Apply the email delivery and booking reminder migrations, then refresh this page.</p>
                ) : filteredEmailDeliveries.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No email delivery attempts have been recorded.</p>
                ) : pagedEmailDeliveries.items.map((delivery) => (
                  <article key={`${delivery.source}-${delivery.id}`} className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 font-medium">
                        <span>{delivery.source === "booking" ? `Booking ${delivery.event}` : delivery.event === "before_start" ? "Before start reminder" : "Before end reminder"}</span>
                        <Badge variant={delivery.delivery_status === "failed" ? "destructive" : delivery.delivery_status === "sent" ? "secondary" : "outline"}>{delivery.delivery_status}</Badge>
                      </div>
                      <p className="text-sm text-muted-foreground">Booking {delivery.booking_id.slice(0, 8)} · {delivery.attempts} attempt{delivery.attempts === 1 ? "" : "s"} · Updated {new Date(delivery.updated_at).toLocaleString()}</p>
                    </div>
                    {delivery.delivery_status === "failed" && delivery.source === "booking" && <Button size="sm" variant="outline" onClick={() => void retryBookingEmail(delivery)}>Retry email</Button>}
                  </article>
                ))}
                {!emailDeliveryUnavailable && <PaginationControls page={pagedEmailDeliveries.page} pageCount={pagedEmailDeliveries.pageCount} itemCount={filteredEmailDeliveries.length} pageSize={10} onPageChange={setEmailPage} />}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
