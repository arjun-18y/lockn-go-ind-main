import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import Auth from "@/pages/Auth";
import Booking from "@/pages/Booking";
import Dashboard from "@/pages/Dashboard";

const mocks = vi.hoisted(() => ({
  auth: {
    getSession: vi.fn(),
    signUp: vi.fn(),
    signInWithPassword: vi.fn(),
    signOut: vi.fn(),
  },
  rpc: vi.fn(),
  from: vi.fn(),
  channel: vi.fn(),
  removeChannel: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: mocks.auth,
    rpc: mocks.rpc,
    from: mocks.from,
    channel: mocks.channel,
    removeChannel: mocks.removeChannel,
  },
}));

vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock("@/components/Navbar", () => ({ Navbar: () => <nav>Test navigation</nav> }));
vi.mock("@/components/Footer", () => ({ Footer: () => <footer>Test footer</footer> }));

const customer = {
  id: "customer-1",
  email: "customer@example.com",
  user_metadata: { full_name: "Test Customer" },
};
const session = { user: customer, access_token: "test-token" };
const station = {
  id: "station-1",
  name: "Mumbai Central",
  city: "Mumbai",
  opens_at: "06:00:00",
  closes_at: "23:00:00",
  timezone: "Asia/Kolkata",
};
const locker = {
  id: "locker-1",
  locker_number: "M-01",
  size: "large",
  hourly_rate: 50,
  daily_rate: 450,
};
const activeBooking = {
  id: "booking-12345678",
  start_time: "2026-12-12T03:30:00.000Z",
  end_time: "2026-12-12T07:30:00.000Z",
  amount: 200,
  payment_status: "pending",
  booking_status: "active",
  pin_code: "123456",
  duration_type: "hourly",
  stations: { name: "Mumbai Central", city: "Mumbai", timezone: "Asia/Kolkata" },
  lockers: { locker_number: "M-01", size: "large", hourly_rate: 50, daily_rate: 450 },
};

let bookings = [activeBooking];
let complaints: Array<Record<string, unknown>> = [];
let insertedComplaints: Array<Record<string, unknown>> = [];

function queryResult(table: string) {
  if (table === "stations") return { data: [station], error: null };
  if (table === "locker_sizes") return { data: [{ name: "large", display_name: "Large", dimensions: "60 x 75 cm" }], error: null };
  if (table === "profiles") return { data: { full_name: "Test Customer", phone: "" }, error: null };
  if (table === "bookings") return { data: bookings, error: null };
  if (table === "contact_messages") return { data: complaints, error: null };
  return { data: [], error: null };
}

function makeQuery(table: string) {
  let response = queryResult(table);
  const query: Record<string, unknown> = {};
  for (const method of ["select", "eq", "order", "limit", "match"]) {
    query[method] = vi.fn(() => query);
  }
  query.single = vi.fn(async () => response);
  query.insert = vi.fn(async (row: Record<string, unknown>) => {
    insertedComplaints.push(row);
    complaints = [{ ...row, id: "complaint-1", created_at: new Date().toISOString() }, ...complaints];
    return { data: null, error: null };
  });
  query.upsert = vi.fn(async () => ({ data: null, error: null }));
  query.update = vi.fn(() => query);
  query.then = (resolve: (result: unknown) => unknown, reject: (error: unknown) => unknown) => {
    response = queryResult(table);
    return Promise.resolve(response).then(resolve, reject);
  };
  return query;
}

function LocationPath() {
  const location = useLocation();
  return <output aria-label="Current route">{location.pathname}</output>;
}

function renderAt(path: string, page: React.ReactNode) {
  return render(
    <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <LocationPath />
      <Routes>
        <Route path="*" element={page} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  bookings = [activeBooking];
  complaints = [];
  insertedComplaints = [];
  mocks.auth.getSession.mockResolvedValue({ data: { session: null } });
  mocks.auth.signUp.mockResolvedValue({ data: { user: customer }, error: null });
  mocks.auth.signInWithPassword.mockResolvedValue({ data: { user: customer }, error: null });
  mocks.auth.signOut.mockResolvedValue({ error: null });
  mocks.rpc.mockImplementation(async (name: string) => {
    if (name === "has_role") return { data: false, error: null };
    if (name === "get_available_lockers") return { data: [locker], error: null };
    if (name === "reserve_locker_booking") return {
      data: { booking_id: "new-booking", locker_number: "M-01", locker_size: "large", amount: 200, pin_code: "123456", payment_status: "pending" },
      error: null,
    };
    if (name === "cancel_booking") return { data: { refund_amount: 0 }, error: null };
    return { data: null, error: null };
  });
  mocks.from.mockImplementation((table: string) => makeQuery(table));
  mocks.channel.mockReturnValue({ on: vi.fn().mockReturnThis(), subscribe: vi.fn().mockReturnThis() });
  mocks.removeChannel.mockResolvedValue(undefined);
  mocks.success.mockReset();
  mocks.error.mockReset();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));
  vi.stubGlobal("confirm", vi.fn(() => true));
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-12-11T00:00:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("signup and login", () => {
  it("creates a customer account with the supplied name, phone, email, and password", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderAt("/auth?signup=true", <Auth />);

    await user.type(await screen.findByLabelText("Full Name"), "Test Customer");
    await user.type(screen.getByLabelText("Phone Number"), "9876543210");
    await user.type(screen.getByLabelText("Email"), "customer@example.com");
    await user.type(screen.getByLabelText("Password"), "secret123");
    await user.click(screen.getByRole("button", { name: "Sign Up" }));

    await waitFor(() => expect(mocks.auth.signUp).toHaveBeenCalledWith({
      email: "customer@example.com",
      password: "secret123",
      options: { data: { full_name: "Test Customer", phone: "9876543210" } },
    }));
    expect(mocks.success).toHaveBeenCalledWith("Account created successfully! You can now login.");
    expect(await screen.findByText("Welcome Back")).toBeInTheDocument();
  });

  it("logs in and routes a non-admin to the customer dashboard", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderAt("/auth", <Auth />);
    await user.type(await screen.findByLabelText("Email"), "customer@example.com");
    await user.type(screen.getByLabelText("Password"), "secret123");
    await user.click(screen.getByRole("button", { name: "Login" }));

    await waitFor(() => expect(mocks.auth.signInWithPassword).toHaveBeenCalledWith({
      email: "customer@example.com", password: "secret123",
    }));
    await waitFor(() => expect(screen.getByLabelText("Current route")).toHaveTextContent("/dashboard"));
  });
});

describe("booking availability and reservation payment state", () => {
  it("shows only lockers returned as available for the selected time", async () => {
    mocks.auth.getSession.mockResolvedValue({ data: { session } });
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === "get_available_lockers") return { data: [locker], error: null };
      return { data: false, error: null };
    });
    renderAt("/booking?station=station-1", <Booking />);

    expect(await screen.findByText("Quantity available: 1")).toBeInTheDocument();
    expect(mocks.rpc).toHaveBeenCalledWith("get_available_lockers", expect.objectContaining({ p_station_id: "station-1" }));
  });

  it("reports no availability and does not offer a reservation when the time is full", async () => {
    mocks.auth.getSession.mockResolvedValue({ data: { session } });
    mocks.rpc.mockImplementation(async (name: string) => name === "get_available_lockers"
      ? { data: [], error: null }
      : { data: null, error: null });
    renderAt("/booking?station=station-1", <Booking />);

    expect(await screen.findByText(/No lockers are available for the selected time range/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm Reservation" })).not.toBeInTheDocument();
  });

  it("records the reservation as pending and explains payment has not been processed", async () => {
    mocks.auth.getSession.mockResolvedValue({ data: { session } });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderAt("/booking?station=station-1", <Booking />);
    await user.click(await screen.findByText("Large Locker"));
    await user.click(await screen.findByRole("button", { name: "Confirm Reservation" }));

    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("reserve_locker_booking", expect.objectContaining({
      p_station_id: "station-1",
      p_locker_size: "large",
      p_amount: 200,
    })));
    expect(await screen.findByText("Payment is not processed in this phase; the reservation amount is recorded as pending.")).toBeInTheDocument();
    await waitFor(() => expect(mocks.success).toHaveBeenCalledWith(expect.stringContaining("Payment is pending")));
  });

  it("surfaces a reservation failure without claiming payment succeeded", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.auth.getSession.mockResolvedValue({ data: { session } });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    mocks.rpc.mockImplementation(async (name: string) => name === "get_available_lockers"
      ? { data: [locker], error: null }
      : name === "reserve_locker_booking"
        ? { data: null, error: new Error("No lockers available for this time") }
        : { data: null, error: null });
    renderAt("/booking?station=station-1", <Booking />);
    await user.click(await screen.findByText("Large Locker"));
    await user.click(await screen.findByRole("button", { name: "Confirm Reservation" }));

    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("No lockers available for this time"));
    expect(mocks.success).not.toHaveBeenCalledWith(expect.stringContaining("Payment is pending"));
  });
});

describe("cancellation and complaints", () => {
  it("emails the customer after extending a booking", async () => {
    mocks.auth.getSession.mockResolvedValue({ data: { session } });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === "extend_booking") return { data: { extra_amount: 50 }, error: null };
      return { data: null, error: null };
    });
    renderAt("/dashboard", <Dashboard />);
    await user.click(await screen.findByRole("button", { name: "Extend 1 hour" }));

    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("1 hour for INR 50.00"));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("if the locker is free"));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("extend_booking", {
      p_booking_id: activeBooking.id,
      p_units: 1,
    }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining("/api/email/booking-extension"),
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer test-token" }),
        body: JSON.stringify({ bookingId: activeBooking.id }),
      }),
    ));
    expect(mocks.success).toHaveBeenCalledWith(expect.stringContaining("Confirmation email sent."));
  });

  it("cancels a customer booking through the guarded database operation", async () => {
    mocks.auth.getSession.mockResolvedValue({ data: { session } });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === "cancel_booking") {
        bookings = [{ ...activeBooking, booking_status: "cancelled" }];
        return { data: { refund_amount: 0 }, error: null };
      }
      return { data: null, error: null };
    });
    renderAt("/dashboard", <Dashboard />);
    await user.click(await screen.findByRole("button", { name: /Cancel Booking/i }));

    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("only allowed before the booking start time"));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("No refund will be issued"));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("cancel_booking", { p_booking_id: activeBooking.id }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining("/api/email/booking-status"),
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer test-token" }),
        body: JSON.stringify({ bookingId: activeBooking.id }),
      }),
    ));
    expect(mocks.success).toHaveBeenCalledWith(expect.stringContaining("Booking cancelled."));
    expect(mocks.success).toHaveBeenCalledWith(expect.stringContaining("Confirmation email sent."));
  });

  it("submits a complaint linked to the selected booking and displays its status", async () => {
    mocks.auth.getSession.mockResolvedValue({ data: { session } });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderAt("/dashboard", <Dashboard />);
    await user.click(await screen.findByRole("tab", { name: /Raise a Complaint/i }));

    const bookingSelect = screen.getByRole("combobox", { name: "Related booking" });
    await user.click(bookingSelect);
    await user.click(await screen.findByRole("option", { name: /Mumbai Central.*Locker M-01/i }));
    await user.type(screen.getByLabelText("Subject"), "Locker access issue");
    await user.type(screen.getByLabelText("Describe your complaint"), "The PIN did not open the locker.");
    await user.click(screen.getByRole("button", { name: "Submit Complaint" }));

    await waitFor(() => expect(insertedComplaints).toHaveLength(1));
    expect(insertedComplaints[0]).toMatchObject({
      category: "complaint",
      complaint_status: "submitted",
      user_id: customer.id,
      booking_id: activeBooking.id,
      subject: "Locker access issue",
    });
    expect(await screen.findByText("Locker access issue")).toBeInTheDocument();
    const complaintCard = screen.getByText("Locker access issue").closest("article");
    expect(within(complaintCard as HTMLElement).getByText("Submitted")).toBeInTheDocument();
  });
});
