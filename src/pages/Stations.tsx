import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { PaginationControls } from "@/components/PaginationControls";
import { paginate } from "@/lib/pagination";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MapPin, Lock, Search } from "lucide-react";
import { toast } from "sonner";

interface Station {
  id: string;
  name: string;
  city: string;
  state: string;
  location: string;
  total_lockers: number;
  available_lockers: number;
  occupied_lockers: number;
  reserved_lockers: number;
  maintenance_lockers: number;
  platform_info: string | null;
}

export default function Stations() {
  const [stations, setStations] = useState<Station[]>([]);
  const [filteredStations, setFilteredStations] = useState<Station[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [bookableStateFilter, setBookableStateFilter] = useState("all");
  const [lockerAvailabilityFilter, setLockerAvailabilityFilter] = useState("all");
  const [stationPage, setStationPage] = useState(1);

  useEffect(() => {
    fetchStations();
  }, []);

  useEffect(() => {
    const channel = supabase
      .channel("stations-live-status")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "lockers" },
        () => {
          fetchStations();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "stations" },
        () => {
          fetchStations();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  useEffect(() => {
    const query = searchQuery.trim().toLowerCase();
    setFilteredStations(stations.filter((station) =>
      (!query || station.name.toLowerCase().includes(query) || station.city.toLowerCase().includes(query) || station.state.toLowerCase().includes(query)) &&
      (bookableStateFilter === "all" || station.state === bookableStateFilter) &&
      (lockerAvailabilityFilter === "all" ||
        (lockerAvailabilityFilter === "available" && station.available_lockers > 0) ||
        (lockerAvailabilityFilter === "unavailable" && station.available_lockers === 0))
    ));
  }, [searchQuery, stations, bookableStateFilter, lockerAvailabilityFilter]);

  const bookableStates = [...new Set(stations.map((station) => station.state).filter(Boolean))].sort();
  const pagedStations = paginate(filteredStations, stationPage, 12);

  const fetchStations = async () => {
    try {
      const { data, error } = await supabase
        .from("stations")
        .select("*")
        .eq("is_active", true)
        .order("name");

      if (error) throw error;

      const stationRows = data || [];
      const stationIds = stationRows.map((station) => station.id);

      if (stationIds.length === 0) {
        setStations([]);
        setFilteredStations([]);
        return;
      }

      const { data: counts, error: countsError } = await supabase.rpc("get_station_availability");
      if (countsError) throw countsError;
      const countsByStation = new Map((counts || []).map((row) => [row.station_id, row]));

      const stationsWithLiveCounts = stationRows.map((station) => {
        const count = countsByStation.get(station.id);
        return {
          ...station,
          total_lockers: count?.total_lockers ?? 0,
          available_lockers: count?.available_lockers ?? 0,
          occupied_lockers: count?.occupied_lockers ?? 0,
          reserved_lockers: count?.reserved_lockers ?? 0,
          maintenance_lockers: count?.maintenance_lockers ?? 0,
        };
      });

      setStations(stationsWithLiveCounts);
      setFilteredStations(stationsWithLiveCounts);
    } catch (error: unknown) {
      toast.error("Failed to load stations");
      console.error(error);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      <div className="container mx-auto px-4 py-12">
        <div className="mb-8">
          <h1 className="text-4xl font-bold mb-4">Available Stations</h1>
          <p className="text-muted-foreground mb-6">
            Find smart lockers at stations near you
          </p>

          {/* Search Bar */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="relative">
              <Search className="absolute left-3 top-3 h-5 w-5 text-muted-foreground" />
              <Input
                type="text"
                aria-label="Search stations by name or city"
                placeholder="Search by station or city..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-10"
              />
            </div>
            <Select value={bookableStateFilter} onValueChange={setBookableStateFilter}>
              <SelectTrigger aria-label="Filter bookable stations by state"><SelectValue placeholder="All states" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All states</SelectItem>
                {bookableStates.map((state) => <SelectItem key={state} value={state}>{state}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={lockerAvailabilityFilter} onValueChange={setLockerAvailabilityFilter}>
              <SelectTrigger aria-label="Filter by locker availability"><SelectValue placeholder="Any locker availability" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Any locker availability</SelectItem>
                <SelectItem value="available">Lockers available</SelectItem>
                <SelectItem value="unavailable">No lockers available</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {(searchQuery || bookableStateFilter !== "all" || lockerAvailabilityFilter !== "all") && <Button className="mt-3" size="sm" variant="ghost" onClick={() => { setSearchQuery(""); setBookableStateFilter("all"); setLockerAvailabilityFilter("all"); }}>Clear filters</Button>}
        </div>

        {loading ? (
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <Card key={i} className="animate-pulse">
                <CardHeader>
                  <div className="h-6 bg-muted rounded w-3/4"></div>
                </CardHeader>
                <CardContent>
                  <div className="space-y-3">
                    <div className="h-4 bg-muted rounded w-full"></div>
                    <div className="h-4 bg-muted rounded w-2/3"></div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : filteredStations.length === 0 ? (
          <Card className="text-center py-12">
            <CardContent>
              <p className="text-muted-foreground">No stations found matching your search.</p>
            </CardContent>
          </Card>
        ) : (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {pagedStations.items.map((station) => (
              <Card
                key={station.id}
                className="hover:shadow-medium transition-shadow border-2 hover:border-primary/50"
              >
                <CardHeader>
                  <CardTitle className="flex items-start justify-between">
                    <span>{station.name}</span>
                    {station.available_lockers > 0 ? (
                      <Badge className="bg-secondary">Available</Badge>
                    ) : (
                      <Badge variant="destructive">Full</Badge>
                    )}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <MapPin className="h-4 w-4" />
                    <span>
                      {station.city}, {station.state}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 text-sm">
                    <Lock className="h-4 w-4 text-foreground" />
                    <span>
                      <strong>{station.available_lockers}</strong> of{" "}
                      <strong>{station.total_lockers}</strong> lockers available
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">Occupied: {station.occupied_lockers} · Reserved later: {station.reserved_lockers} · Maintenance: {station.maintenance_lockers}</p>

                  {station.platform_info && (
                    <p className="text-sm text-muted-foreground">{station.platform_info}</p>
                  )}

                  <Link to={`/booking?station=${station.id}`}>
                    <Button
                      className="w-full"
                      disabled={station.available_lockers === 0}
                    >
                      {station.available_lockers > 0 ? "Book Locker" : "No Lockers Available"}
                    </Button>
                  </Link>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
        {!loading && filteredStations.length > 0 && <PaginationControls page={pagedStations.page} pageCount={pagedStations.pageCount} itemCount={filteredStations.length} pageSize={12} onPageChange={setStationPage} />}

      </div>

      <Footer />
    </div>
  );
}
