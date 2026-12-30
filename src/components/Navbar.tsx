import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Menu, X, LogOut } from "lucide-react";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { User } from "@supabase/supabase-js";
import { toast } from "sonner";
import logo from "@/assets/logo.svg";

export const Navbar = () => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [displayName, setDisplayName] = useState<string>("");
  const [homePath, setHomePath] = useState("/dashboard");

  useEffect(() => {
    const loadSession = async () => {
      const { data } = await supabase.auth.getSession();
      setUser(data.session?.user ?? null);
    };

    loadSession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    const loadDisplayName = async () => {
      if (!user) {
        setDisplayName("");
        setHomePath("/dashboard");
        return;
      }

      const { data: isAdmin } = await supabase.rpc("has_role", { _user_id: user.id, _role: "admin" });
      setHomePath(isAdmin ? "/admin" : "/dashboard");

      const fallbackName = user.email?.split("@")[0] || "User";
      const { data } = await supabase
        .from("profiles")
        .select("full_name")
        .eq("id", user.id)
        .single();

      setDisplayName(data?.full_name || fallbackName);
    };

    loadDisplayName();
  }, [user]);

  const handleLogout = async () => {
    const { error } = await supabase.auth.signOut();
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("Logged out successfully");
    setIsMenuOpen(false);
  };

  return (
    <nav className="sticky top-0 z-50 w-full border-b border-foreground/10 bg-background/95 shadow-soft backdrop-blur supports-[backdrop-filter]:bg-background/90">
      <div className="container mx-auto px-4">
        <div className="flex h-16 items-center justify-between">
          <Link to="/" className="flex shrink-0 items-center" aria-label="LockNGo home">
            <img src={logo} alt="LockNGo" className="h-10 w-auto" />
          </Link>

          {/* Desktop Navigation */}
          <div className="hidden md:flex items-center gap-8">
            <Link to="/stations" className="text-foreground transition-colors hover:underline decoration-accent underline-offset-4">
              Stations
            </Link>
            <Link to="/about" className="text-foreground transition-colors hover:underline decoration-accent underline-offset-4">
              About
            </Link>
            <Link to="/contact" className="text-foreground transition-colors hover:underline decoration-accent underline-offset-4">
              Contact
            </Link>
          </div>

          {user ? (
            <div className="hidden md:flex items-center gap-3">
              <Link
                to={homePath}
                className="inline-flex items-center rounded-full px-3 py-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
              >
                Hello, <span className="font-semibold text-foreground">{displayName}</span>
              </Link>
              <Button variant="outline" onClick={handleLogout}>
                <LogOut className="mr-2 h-4 w-4" />
                Logout
              </Button>
            </div>
          ) : (
            <div className="hidden md:flex items-center gap-4">
              <Link to="/auth">
                <Button variant="outline">Login</Button>
              </Link>
              <Link to="/auth?signup=true">
                <Button>Sign Up</Button>
              </Link>
            </div>
          )}

          {/* Mobile Menu Button */}
          <button
            className="md:hidden"
            onClick={() => setIsMenuOpen(!isMenuOpen)}
            aria-label="Toggle menu"
          >
            {isMenuOpen ? <X /> : <Menu />}
          </button>
        </div>

        {/* Mobile Menu */}
        {isMenuOpen && (
          <div className="md:hidden py-4 space-y-4">
            <Link
              to="/stations"
              className="block py-2 text-foreground transition-colors hover:underline decoration-accent underline-offset-4"
              onClick={() => setIsMenuOpen(false)}
            >
              Stations
            </Link>
            <Link
              to="/about"
              className="block py-2 text-foreground transition-colors hover:underline decoration-accent underline-offset-4"
              onClick={() => setIsMenuOpen(false)}
            >
              About
            </Link>
            <Link
              to="/contact"
              className="block py-2 text-foreground transition-colors hover:underline decoration-accent underline-offset-4"
              onClick={() => setIsMenuOpen(false)}
            >
              Contact
            </Link>
            {user ? (
              <div className="flex flex-col gap-2 pt-4">
                <Link
                  to={homePath}
                  className="inline-flex items-center rounded-full px-3 py-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
                  onClick={() => setIsMenuOpen(false)}
                >
                  Hello, <span className="font-semibold text-foreground">{displayName}</span>
                </Link>
                <Button variant="outline" className="w-full" onClick={handleLogout}>
                  <LogOut className="mr-2 h-4 w-4" />
                  Logout
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-2 pt-4">
                <Link to="/auth" onClick={() => setIsMenuOpen(false)}>
                  <Button variant="outline" className="w-full">Login</Button>
                </Link>
                <Link to="/auth?signup=true" onClick={() => setIsMenuOpen(false)}>
                  <Button className="w-full">Sign Up</Button>
                </Link>
              </div>
            )}
          </div>
        )}
      </div>
    </nav>
  );
};
