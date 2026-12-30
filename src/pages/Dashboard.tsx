import { useState, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { SearchFilter } from "@/components/SearchFilter";
import { PaginationControls } from "@/components/PaginationControls";
import { paginate } from "@/lib/pagination";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Clock, MapPin, Lock, LogOut, Plus } from "lucide-react";
import { toast } from "sonner";
import type { User } from "@supabase/supabase-js";

interface Booking {
  id: string;
  start_time: string;
  end_time: string;
  amount: number;
  payment_status: string;
  booking_status: string;
  pin_code: string | null;
  duration_type: string;
  stations: {
    name: string;
    city: string;
    timezone?: string;
  };
  lockers: {
    locker_number: string;
    size: string;
    hourly_rate: number;
    daily_rate: number;
  };
}

interface CustomerComplaint {
  id: string;
  subject: string;
  message: string;
  booking_id: string | null;
  created_at: string;
  complaint_status: "submitted" | "in_progress" | "resolved";
}

const matchesQuery = (query: string, ...values: Array<string | number | null | undefined>) => {
  const normalized = query.trim().toLowerCase();
  return !normalized || values.some((value) => String(value ?? "").toLowerCase().includes(normalized));
};

export default function Dashboard() {
  const [user, setUser] = useState<User | null>(null);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionBookingId, setActionBookingId] = useState<string | null>(null);
  const [profileName, setProfileName] = useState("");
  const [profilePhone, setProfilePhone] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [complaintSubject, setComplaintSubject] = useState("");
  const [complaintMessage, setComplaintMessage] = useState("");
  const [complaintBookingId, setComplaintBookingId] = useState("general");
  const [submittingComplaint, setSubmittingComplaint] = useState(false);
  const [complaintErrors, setComplaintErrors] = useState<{ subject?: string; message?: string }>({});
  const [complaints, setComplaints] = useState<CustomerComplaint[]>([]);
  const [complaintsLoading, setComplaintsLoading] = useState(true);
  const [complaintsUnavailable, setComplaintsUnavailable] = useState(false);
  const [historyQuery, setHistoryQuery] = useState("");
  const [activeBookingQuery, setActiveBookingQuery] = useState("");
  const [complaintQuery, setComplaintQuery] = useState("");
  const [complaintBookingQuery, setComplaintBookingQuery] = useState("");
  const [historyStatus, setHistoryStatus] = useState<"all" | "completed" | "cancelled">("all");
  const [historyFrom, setHistoryFrom] = useState("");
  const [historyTo, setHistoryTo] = useState("");
  const [activePage, setActivePage] = useState(1);
  const [historyPage, setHistoryPage] = useState(1);
  const [complaintPage, setComplaintPage] = useState(1);
  const navigate = useNavigate();
  const backendBaseUrl = (import.meta.env.VITE_BACKEND_URL || "http://localhost:8082").replace(/\/+$/, "");

  const checkAuth = useCallback(async () => {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session) {
      navigate("/auth");
      return null;
    }
    setUser(session.user);
    return session.user;
  }, [navigate]);

  useEffect(() => {
    const init = async () => {
      const currentUser = await checkAuth();
      if (!currentUser) return;
      await fetchProfile(currentUser);
      await runExpirySync();
      await fetchBookings();
      await fetchComplaints(currentUser.id);
    };
    init();

    const intervalId = window.setInterval(() => {
      runExpirySync();
    }, 60000);

    return () => window.clearInterval(intervalId);
  }, [checkAuth]);

  const fetchProfile = async (currentUser: User) => {
    const { data, error } = await supabase
      .from("profiles")
      .select("full_name, phone")
      .eq("id", currentUser.id)
      .single();

    if (error) {
      setProfileName(currentUser.email?.split("@")[0] || "User");
      setProfilePhone("");
      return;
    }

    setProfileName(data?.full_name || currentUser.email?.split("@")[0] || "User");
    setProfilePhone(data?.phone || "");
  };

  const fetchBookings = async () => {
    try {
      const { data, error } = await supabase
        .from("bookings")
        .select(
          `
          *,
          stations(name, city, timezone),
          lockers(locker_number, size, hourly_rate, daily_rate)
        `
        )
        .order("created_at", { ascending: false });

      if (error) throw error;
      setBookings(data || []);
    } catch (error: unknown) {
      console.error(error);
      toast.error("Failed to load bookings");
    } finally {
      setLoading(false);
    }
  };

  const fetchComplaints = async (userId: string) => {
    setComplaintsLoading(true);
    const { data, error } = await supabase
      .from("contact_messages")
      .select("id, subject, message, booking_id, created_at, complaint_status")
      .eq("category", "complaint")
      .eq("user_id", userId)
      .order("created_at", { ascending: false });

    if (error) {
      console.error("Failed to load customer complaints", error);
      setComplaintsUnavailable(true);
      setComplaints([]);
    } else {
      setComplaintsUnavailable(false);
      setComplaints((data || []).filter((complaint) => complaint.complaint_status !== null) as CustomerComplaint[]);
    }
    setComplaintsLoading(false);
  };

  const runExpirySync = async () => {
    const { error } = await supabase.rpc("process_booking_expiries");
    if (error) {
      console.error(error);
    }
  };

  const sendBookingActionEmail = async (bookingId: string, action: "extension" | "cancellation") => {
    const session = (await supabase.auth.getSession()).data.session;
    if (!session) throw new Error("Your booking was updated, but the email could not be sent because your session expired.");

    const emailEndpoint = action === "extension" ? "booking-extension" : "booking-status";
    const response = await fetch(`${backendBaseUrl}/api/email/${emailEndpoint}`, {
      method: "POST",
      signal: AbortSignal.timeout(30000),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ bookingId }),
    });
    if (!response.ok) {
      let message = `HTTP ${response.status}`;
      try {
        const body = await response.json();
        if (typeof body.message === "string") message = body.message;
      } catch {
        // Keep the HTTP status when the server does not return a JSON error.
      }
      throw new Error(message);
    }
  };

  const handleExtendBooking = async (booking: Booking) => {
    const isDaily = booking.duration_type === "daily";
    const unit = isDaily ? "day" : "hour";
    const extraAmount = Number(isDaily ? booking.lockers.daily_rate : booking.lockers.hourly_rate);
    if (!Number.isFinite(extraAmount) || extraAmount <= 0) {
      toast.error("This booking has no valid extension rate. Contact support before extending it.");
      return;
    }
    const accepted = window.confirm(
      `Extend this booking by 1 ${unit} for INR ${extraAmount.toFixed(2)}? The extension is allowed only if the locker is free for the added time. The additional amount will be recorded as pending; payment is not processed in this phase.`
    );
    if (!accepted) return;

    const bookingId = booking.id;
    setActionBookingId(bookingId);
    try {
      const { data, error } = await supabase.rpc("extend_booking", {
        p_booking_id: bookingId,
        p_units: 1,
      });

      if (error) throw error;

      const extraAmount =
        typeof data === "object" && data !== null && "extra_amount" in data
          ? Number((data as { extra_amount: number }).extra_amount)
          : null;

      let emailSent = true;
      try {
        await sendBookingActionEmail(bookingId, "extension");
      } catch (emailError) {
        emailSent = false;
        console.error("Booking extension email could not be sent", emailError);
      }

      const extensionMessage = extraAmount !== null
        ? `Booking extended successfully (+INR ${extraAmount}).`
        : "Booking extended successfully.";
      if (emailSent) toast.success(`${extensionMessage} Confirmation email sent.`);
      else toast.error(`${extensionMessage} The confirmation email could not be sent.`);
      await fetchBookings();
    } catch (error: unknown) {
      console.error(error);
      const message =
        error instanceof Error
          ? error.message
          : typeof error === "object" && error !== null && "message" in error
            ? String((error as { message: unknown }).message)
            : "Failed to extend booking";
      toast.error(message);
    } finally {
      setActionBookingId(null);
    }
  };

  const handleCancelBooking = async (booking: Booking) => {
    if (new Date(booking.start_time).getTime() <= Date.now()) {
      toast.error("Bookings can only be cancelled before their start time.");
      return;
    }
    const confirmed = window.confirm(
      "Cancel this booking? Cancellation is only allowed before the booking start time. No refund will be issued in this phase because payment processing is not connected."
    );
    if (!confirmed) return;

    const bookingId = booking.id;
    setActionBookingId(bookingId);
    try {
      const { error } = await supabase.rpc("cancel_booking", {
        p_booking_id: bookingId,
      });

      if (error) throw error;

      let emailSent = true;
      try {
        await sendBookingActionEmail(bookingId, "cancellation");
      } catch (emailError) {
        emailSent = false;
        console.error("Cancellation email could not be sent", emailError);
      }

      const cancellationMessage = "Booking cancelled. No refund was issued.";
      if (emailSent) toast.success(`${cancellationMessage} Confirmation email sent.`);
      else toast.error(`${cancellationMessage} The cancellation email could not be sent.`);
      await fetchBookings();
    } catch (error: unknown) {
      console.error(error);
      const message =
        error instanceof Error
          ? error.message
          : typeof error === "object" && error !== null && "message" in error
            ? String((error as { message: unknown }).message)
            : "Failed to cancel booking";
      toast.error(message);
    } finally {
      setActionBookingId(null);
    }
  };

  const handleResendBookingEmail = async (bookingId: string) => {
    try {
      const session = (await supabase.auth.getSession()).data.session;
      if (!session) throw new Error("Your session expired. Sign in again.");
      const response = await fetch(`${backendBaseUrl}/api/email/booking-status`, {
        method: "POST",
        signal: AbortSignal.timeout(30000),
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ bookingId }),
      });
      if (!response.ok) {
        let detail = `HTTP ${response.status}`;
        try { const body = await response.json(); if (typeof body?.message === "string") detail = body.message; } catch { /* Use HTTP status. */ }
        throw new Error(detail);
      }
      toast.success("Email request processed. A previously delivered email is not sent again.");
    } catch (error: unknown) {
      const detail = error instanceof TypeError
        ? `Email backend is unreachable at ${backendBaseUrl}. Start Spring Boot on port 8082.`
        : error instanceof Error ? error.message : "Unable to request the email.";
      toast.error(detail);
    }
  };

  const handleSaveProfile = async () => {
    if (!user) return;
    setSavingProfile(true);
    try {
      const { error } = await supabase.from("profiles").upsert(
        {
          id: user.id,
          email: user.email || "",
          full_name: profileName.trim() || "User",
          phone: profilePhone.trim() || null,
        },
        { onConflict: "id" }
      );

      if (error) throw error;
      toast.success("Profile updated");
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : "Failed to update profile";
      toast.error(message);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleRaiseComplaint = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const subject = complaintSubject.trim();
    const message = complaintMessage.trim();
    const errors = {
      ...(!subject ? { subject: "Enter a subject for your complaint." } : {}),
      ...(!message ? { message: "Describe the issue so the admin team can help." } : {}),
      ...(subject.length > 160 ? { subject: "Keep the subject under 160 characters." } : {}),
      ...(message.length > 5000 ? { message: "Keep your complaint under 5,000 characters." } : {}),
    };
    setComplaintErrors(errors);
    if (!user?.email || Object.keys(errors).length > 0) {
      if (!user?.email) toast.error("Your account email is missing. Sign in again.");
      return;
    }

    setSubmittingComplaint(true);
    try {
      const { error } = await supabase.from("contact_messages").insert({
        category: "complaint",
        complaint_status: "submitted",
        user_id: user.id,
        booking_id: complaintBookingId === "general" ? null : complaintBookingId,
        name: profileName.trim() || user.email.split("@")[0],
        email: user.email,
        subject,
        message,
      });
      if (error) throw error;
      setComplaintSubject("");
      setComplaintMessage("");
      setComplaintBookingId("general");
      await fetchComplaints(user.id);
      toast.success("Complaint submitted. The admin team can review it in Messages.");
    } catch (error) {
      const detail = error && typeof error === "object" && "message" in error && typeof error.message === "string"
        ? error.message
        : "Please try again.";
      toast.error(`Complaint could not be submitted: ${detail}`);
    } finally {
      setSubmittingComplaint(false);
    }
  };

  const handleLogout = async () => {
    await supabase.auth.signOut();
    toast.success("Logged out successfully");
    navigate("/");
  };

  const downloadReceipt = (booking: Booking) => {
    const receipt = [
      "LockNGo - Booking Receipt",
      "-------------------------",
      `Invoice ID: INV-${booking.id.slice(0, 8).toUpperCase()}`,
      `Booking ID: ${booking.id}`,
      `Station: ${booking.stations.name}, ${booking.stations.city}`,
      `Locker: ${booking.lockers.locker_number} (${booking.lockers.size})`,
      `Start: ${new Intl.DateTimeFormat("en-IN", { timeZone: booking.stations.timezone || "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(booking.start_time))}`,
      `End: ${new Intl.DateTimeFormat("en-IN", { timeZone: booking.stations.timezone || "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(booking.end_time))}`,
      `Duration Type: ${booking.duration_type}`,
      `Booking Status: ${booking.booking_status}`,
      `Payment Status: ${booking.payment_status}`,
      `Booking Amount: INR ${booking.amount}`,
      `Generated At: ${new Date().toLocaleString()}`,
    ].join("\n");

    const blob = new Blob([receipt], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `invoice-${booking.id.slice(0, 8)}.txt`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };

  const activeBookings = bookings.filter((b) => b.booking_status === "active");
  const pastBookings = bookings.filter((b) => b.booking_status !== "active");
  const filteredActiveBookings = activeBookings.filter((booking) => matchesQuery(
    activeBookingQuery,
    booking.id,
    booking.stations.name,
    booking.stations.city,
    booking.lockers.locker_number,
    booking.lockers.size
  ));
  const filteredComplaints = complaints.filter((complaint) => matchesQuery(
    complaintQuery,
    complaint.subject,
    complaint.message,
    complaint.complaint_status,
    complaint.booking_id
  ));
  const filteredComplaintBookings = bookings.filter((booking) =>
    booking.id === complaintBookingId || matchesQuery(
      complaintBookingQuery,
      booking.id,
      booking.stations.name,
      booking.stations.city,
      booking.lockers.locker_number,
      booking.lockers.size,
      booking.booking_status
    )
  );
  const filteredPastBookings = pastBookings.filter((booking) => {
    const query = historyQuery.trim().toLowerCase();
    const matchesQuery =
      query.length === 0 ||
      booking.stations.name.toLowerCase().includes(query) ||
      booking.stations.city.toLowerCase().includes(query) ||
      booking.lockers.locker_number.toLowerCase().includes(query) ||
      booking.lockers.size.toLowerCase().includes(query) ||
      booking.id.toLowerCase().includes(query) ||
      booking.booking_status.toLowerCase().includes(query) ||
      booking.payment_status.toLowerCase().includes(query);

    const matchesStatus =
      historyStatus === "all" || booking.booking_status === historyStatus;

    const bookingDate = new Date(booking.start_time);
    const fromOk = !historyFrom || bookingDate >= new Date(`${historyFrom}T00:00:00`);
    const toOk = !historyTo || bookingDate <= new Date(`${historyTo}T23:59:59`);

    return matchesQuery && matchesStatus && fromOk && toOk;
  });
  const pagedActiveBookings = paginate(filteredActiveBookings, activePage, 5);
  const pagedPastBookings = paginate(filteredPastBookings, historyPage, 10);
  const pagedComplaints = paginate(filteredComplaints, complaintPage, 5);
  const invalidHistoryRange = Boolean(historyFrom && historyTo && historyFrom > historyTo);

  if (loading) {
    return (
      <div className="min-h-screen bg-background">
        <Navbar />
        <div className="container mx-auto px-4 py-12">
          <div className="animate-pulse space-y-4">
            <div className="h-8 bg-muted rounded w-1/3"></div>
            <div className="h-64 bg-muted rounded"></div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      <div className="container mx-auto px-4 py-12">
        <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-4xl font-bold mb-2">My Dashboard</h1>
            <p className="text-muted-foreground">Welcome back, {profileName || user?.email}</p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button onClick={() => navigate("/stations")} className="w-full sm:w-auto">
              <Plus className="mr-2 h-4 w-4" />
              Book More Lockers
            </Button>
            <Button variant="outline" onClick={handleLogout} className="w-full sm:w-auto">
              <LogOut className="mr-2 h-4 w-4" />
              Logout
            </Button>
          </div>
        </div>

        <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
          {[
            ["Total bookings", bookings.length],
            ["Upcoming", bookings.filter((booking) => booking.booking_status === "active" && new Date(booking.start_time).getTime() > Date.now()).length],
            ["Active", activeBookings.length],
            ["Completed", bookings.filter((booking) => booking.booking_status === "completed").length],
            ["Cancelled", bookings.filter((booking) => booking.booking_status === "cancelled").length],
          ].map(([label, count]) => <Card key={label}><CardContent className="p-4"><div className="text-2xl font-bold">{count}</div><div className="text-sm text-muted-foreground">{label}</div></CardContent></Card>)}
        </div>

        <Card className="mb-6">
          <CardHeader>
            <CardTitle>My Profile</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="profile-name">Full Name</Label>
              <Input
                id="profile-name"
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                placeholder="Your full name"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="profile-phone">Phone</Label>
              <Input
                id="profile-phone"
                value={profilePhone}
                onChange={(e) => setProfilePhone(e.target.value)}
                placeholder="Phone number"
              />
            </div>
            <div className="flex items-end">
              <Button onClick={handleSaveProfile} disabled={savingProfile} className="w-full">
                {savingProfile ? "Saving..." : "Save Profile"}
              </Button>
            </div>
          </CardContent>
        </Card>

        <Tabs defaultValue="active" className="space-y-6">
          <TabsList>
            <TabsTrigger value="active">Active Bookings ({activeBookings.length})</TabsTrigger>
            <TabsTrigger value="past">Past Bookings ({pastBookings.length})</TabsTrigger>
            <TabsTrigger value="complaint">Raise a Complaint</TabsTrigger>
          </TabsList>

          <TabsContent value="active" className="space-y-4">
            {activeBookings.length > 0 && (
              <SearchFilter
                id="active-booking-search"
                label="Search active bookings"
                placeholder="Station, city, locker, or booking ID"
                value={activeBookingQuery}
                onChange={setActiveBookingQuery}
              />
            )}
            {activeBookings.length === 0 ? (
              <Card>
                <CardContent className="text-center py-12">
                  <Lock className="mx-auto h-12 w-12 text-muted-foreground mb-4" />
                  <h3 className="text-lg font-semibold mb-2">No Active Bookings</h3>
                  <p className="text-muted-foreground mb-4">
                    You don't have any active locker bookings.
                  </p>
                  <Button onClick={() => navigate("/stations")}>Book a Locker</Button>
                </CardContent>
              </Card>
            ) : filteredActiveBookings.length === 0 ? (
              <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">No active bookings match this search.</CardContent></Card>
            ) : (
              pagedActiveBookings.items.map((booking) => (
                <Card key={booking.id} className="border-2 border-primary/20">
                  <CardHeader>
                    <div className="flex justify-between items-start">
                      <CardTitle className="text-xl">{booking.stations.name}</CardTitle>
                      <Badge className="bg-secondary">Active</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid md:grid-cols-2 gap-4">
                      <div className="space-y-3">
                        <div className="flex items-center gap-2 text-sm">
                          <MapPin className="h-4 w-4 text-muted-foreground" />
                          <span>{booking.stations.city}</span>
                        </div>
                        <div className="flex items-center gap-2 text-sm">
                          <Lock className="h-4 w-4 text-muted-foreground" />
                          <span>
                            Locker {booking.lockers.locker_number} ({booking.lockers.size})
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-sm">
                          <Clock className="h-4 w-4 text-muted-foreground" />
                          <span>
                            {new Intl.DateTimeFormat("en-IN", { timeZone: booking.stations.timezone || "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(booking.start_time))} – {new Intl.DateTimeFormat("en-IN", { timeZone: booking.stations.timezone || "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(booking.end_time))}
                          </span>
                        </div>
                      </div>

                      <div className="bg-accent/50 p-4 rounded-lg space-y-2">
                        <div className="font-semibold">Access Details</div>
                        {booking.pin_code && (
                          <div className="text-sm">
                            <span className="text-muted-foreground">PIN: </span>
                            <span className="font-mono font-bold">{booking.pin_code}</span>
                          </div>
                        )}
                        <div className="text-sm">
                          <span className="text-muted-foreground">Amount: </span>
                          <span className="font-bold">INR {booking.amount}</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-3 pt-2">
                      <Button variant="outline" onClick={() => void handleResendBookingEmail(booking.id)}>Send confirmation email</Button>
                      <Button
                        variant="outline"
                        onClick={() => handleExtendBooking(booking)}
                        disabled={actionBookingId === booking.id || new Date(booking.end_time).getTime() <= Date.now()}
                      >
                        {actionBookingId === booking.id
                          ? "Please wait..."
                          : booking.duration_type === "daily" ? "Extend 1 day" : "Extend 1 hour"}
                      </Button>
                      <Button
                        variant="destructive"
                        onClick={() => handleCancelBooking(booking)}
                        disabled={actionBookingId === booking.id || new Date(booking.start_time).getTime() <= Date.now()}
                      >
                        {actionBookingId === booking.id
                          ? "Please wait..."
                          : new Date(booking.start_time).getTime() <= Date.now() ? "Cancellation closed" : "Cancel Booking"}
                      </Button>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Extend by one {booking.duration_type === "daily" ? "day" : "hour"} for INR {Number(booking.duration_type === "daily" ? booking.lockers.daily_rate : booking.lockers.hourly_rate).toFixed(2)} if the added time is available. The added amount stays pending; payment is not processed in this phase. Cancellation is available before the start time only; refunds are not available in this phase.
                    </p>
                  </CardContent>
                </Card>
              ))
            )}
            <PaginationControls page={pagedActiveBookings.page} pageCount={pagedActiveBookings.pageCount} itemCount={filteredActiveBookings.length} pageSize={5} onPageChange={setActivePage} />
          </TabsContent>

          <TabsContent value="past" className="space-y-4">
            <Card>
              <CardContent className="grid gap-3 py-4 md:grid-cols-4">
                <div className="space-y-2">
                  <Label htmlFor="booking-history-search">Search bookings</Label>
                  <Input id="booking-history-search" placeholder="Station, city, or locker" value={historyQuery} onChange={(e) => setHistoryQuery(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="booking-history-status">Status</Label>
                  <select id="booking-history-status" className="h-11 w-full rounded-2xl border border-foreground/30 bg-card px-4 text-sm shadow-soft" value={historyStatus} onChange={(e) => setHistoryStatus(e.target.value as "all" | "completed" | "cancelled")}>
                    <option value="all">All statuses</option>
                    <option value="completed">Completed</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="booking-history-from">From date</Label>
                  <Input id="booking-history-from" type="date" value={historyFrom} onChange={(e) => setHistoryFrom(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="booking-history-to">To date</Label>
                  <Input id="booking-history-to" type="date" value={historyTo} onChange={(e) => setHistoryTo(e.target.value)} />
                </div>
                <div className="flex items-end"><Button type="button" variant="ghost" onClick={() => { setHistoryQuery(""); setHistoryStatus("all"); setHistoryFrom(""); setHistoryTo(""); }}>Clear filters</Button></div>
                {invalidHistoryRange && <p role="alert" className="text-sm text-destructive md:col-span-4">The “from” date must be on or before the “to” date.</p>}
              </CardContent>
            </Card>

            {invalidHistoryRange ? (
              <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">Adjust the date range to view matching bookings.</CardContent></Card>
            ) : filteredPastBookings.length === 0 ? (
              <Card>
                <CardContent className="text-center py-12">
                  <p className="text-muted-foreground">No past bookings found.</p>
                </CardContent>
              </Card>
            ) : (
              pagedPastBookings.items.map((booking) => (
                <Card key={booking.id}>
                  <CardHeader>
                    <div className="flex justify-between items-start">
                      <CardTitle className="text-xl">{booking.stations.name}</CardTitle>
                      <Badge variant="secondary">{booking.booking_status}</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <MapPin className="h-4 w-4" />
                      <span>{booking.stations.city}</span>
                    </div>
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Lock className="h-4 w-4" />
                      <span>
                        Locker {booking.lockers.locker_number} ({booking.lockers.size})
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Clock className="h-4 w-4" />
                      <span>
                        {new Intl.DateTimeFormat("en-IN", { timeZone: booking.stations.timezone || "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(booking.start_time))} – {new Intl.DateTimeFormat("en-IN", { timeZone: booking.stations.timezone || "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(booking.end_time))}
                      </span>
                    </div>
                    <div className="text-sm">
                      <span className="text-muted-foreground">Booking Amount: </span>
                      <span className="font-bold">INR {booking.amount}</span>
                    </div>
                    <div className="pt-1">
                      <Button variant="outline" size="sm" onClick={() => downloadReceipt(booking)}>
                        Download Receipt
                      </Button>
                      <Button className="ml-2" variant="outline" size="sm" onClick={() => void handleResendBookingEmail(booking.id)}>
                        Retry status email
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
            <PaginationControls page={pagedPastBookings.page} pageCount={pagedPastBookings.pageCount} itemCount={filteredPastBookings.length} pageSize={10} onPageChange={setHistoryPage} />
          </TabsContent>

          <TabsContent value="complaint">
            <Card>
              <CardHeader>
                <CardTitle>Raise a Complaint</CardTitle>
                <p className="text-sm text-muted-foreground">Your account email and name will be included so an admin can follow up.</p>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleRaiseComplaint} noValidate className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="complaint-booking">Related booking</Label>
                    <SearchFilter
                      id="complaint-booking-search"
                      label="Search related bookings"
                      placeholder="Station, locker, booking ID, or status"
                      value={complaintBookingQuery}
                      onChange={setComplaintBookingQuery}
                    />
                    <Select value={complaintBookingId} onValueChange={setComplaintBookingId}>
                      <SelectTrigger id="complaint-booking">
                        <SelectValue placeholder="Choose a booking" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="general">General complaint (not about a booking)</SelectItem>
                        {filteredComplaintBookings.map((booking) => (
                          <SelectItem key={booking.id} value={booking.id}>
                            {booking.stations.name} · Locker {booking.lockers.locker_number} · {new Date(booking.start_time).toLocaleDateString()} · {booking.id.slice(0, 8)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="complaint-subject">Subject</Label>
                    <Input id="complaint-subject" value={complaintSubject} onChange={(event) => { setComplaintSubject(event.target.value); setComplaintErrors((current) => ({ ...current, subject: undefined })); }} maxLength={160} required aria-invalid={Boolean(complaintErrors.subject)} aria-describedby={complaintErrors.subject ? "complaint-subject-error" : undefined} />
                    {complaintErrors.subject && <p id="complaint-subject-error" role="alert" className="text-sm text-destructive">{complaintErrors.subject}</p>}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="complaint-message">Describe your complaint</Label>
                    <Textarea id="complaint-message" value={complaintMessage} onChange={(event) => { setComplaintMessage(event.target.value); setComplaintErrors((current) => ({ ...current, message: undefined })); }} maxLength={5000} rows={6} required aria-invalid={Boolean(complaintErrors.message)} aria-describedby={complaintErrors.message ? "complaint-message-error" : undefined} />
                    {complaintErrors.message && <p id="complaint-message-error" role="alert" className="text-sm text-destructive">{complaintErrors.message}</p>}
                    <p className="text-xs text-muted-foreground">Up to 5,000 characters.</p>
                  </div>
                  <Button type="submit" disabled={submittingComplaint}>
                    {submittingComplaint ? "Submitting..." : "Submit Complaint"}
                  </Button>
                </form>
              </CardContent>
            </Card>

            <Card className="mt-6">
              <CardHeader>
                <CardTitle>My Complaints</CardTitle>
                <p className="text-sm text-muted-foreground">Track the latest status of complaints you have submitted.</p>
              </CardHeader>
              <CardContent className="space-y-4">
                {complaints.length > 0 && (
                  <SearchFilter
                    id="my-complaint-search"
                    label="Search my complaints"
                    placeholder="Subject, complaint text, status, or booking ID"
                    value={complaintQuery}
                    onChange={setComplaintQuery}
                  />
                )}
                {complaintsUnavailable ? (
                  <p className="text-sm text-muted-foreground">Complaint tracking is unavailable. Ask the admin to apply `20261211133000_complaint_tracking.sql`.</p>
                ) : complaintsLoading ? (
                  <p className="text-sm text-muted-foreground">Loading your complaints…</p>
                ) : complaints.length === 0 ? (
                  <p className="text-sm text-muted-foreground">You have not submitted any complaints yet.</p>
                ) : filteredComplaints.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No complaints match this search.</p>
                ) : pagedComplaints.items.map((complaint) => (
                  <article key={complaint.id} className="space-y-2 rounded-lg border p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-semibold">{complaint.subject}</h3>
                      <Badge variant={complaint.complaint_status === "resolved" ? "secondary" : complaint.complaint_status === "in_progress" ? "default" : "outline"}>
                        {complaint.complaint_status === "in_progress" ? "In progress" : complaint.complaint_status === "resolved" ? "Resolved" : "Submitted"}
                      </Badge>
                    </div>
                    <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{complaint.message}</p>
                    <p className="text-xs text-muted-foreground">
                      Submitted {new Date(complaint.created_at).toLocaleString()}
                      {complaint.booking_id ? ` · Booking ${complaint.booking_id.slice(0, 8)}` : " · General complaint"}
                    </p>
                  </article>
                ))}
                <PaginationControls page={pagedComplaints.page} pageCount={pagedComplaints.pageCount} itemCount={filteredComplaints.length} pageSize={5} onPageChange={setComplaintPage} />
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>

      <Footer />
    </div>
  );
}
