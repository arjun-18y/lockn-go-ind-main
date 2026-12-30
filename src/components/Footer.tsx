import { Link } from "react-router-dom";
import { Mail } from "lucide-react";
import logo from "@/assets/logo.svg";

export const Footer = () => {
  return (
    <footer className="mt-20 border-t border-foreground/10 bg-card/90 shadow-soft">
      <div className="container mx-auto px-4 py-12">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-8">
          {/* Brand Section */}
          <div className="space-y-4">
            <Link to="/" className="inline-flex items-center" aria-label="LockNGo home">
              <img src={logo} alt="LockNGo" className="h-10 w-auto" />
            </Link>
            <p className="text-sm text-muted-foreground">
              Secure, smart luggage storage at stations. Travel light, travel safe.
            </p>
          </div>

          {/* Quick Links */}
          <div>
            <h3 className="font-semibold mb-4">Quick Links</h3>
            <ul className="space-y-2 text-sm">
              <li>
                <Link to="/stations" className="text-muted-foreground transition-colors hover:text-foreground hover:underline decoration-accent underline-offset-4">
                  Find Stations
                </Link>
              </li>
              <li>
                <Link to="/about" className="text-muted-foreground transition-colors hover:text-foreground hover:underline decoration-accent underline-offset-4">
                  About Us
                </Link>
              </li>
              <li>
                <Link to="/contact" className="text-muted-foreground transition-colors hover:text-foreground hover:underline decoration-accent underline-offset-4">
                  Contact
                </Link>
              </li>
              <li>
                <Link to="/dashboard" className="text-muted-foreground transition-colors hover:text-foreground hover:underline decoration-accent underline-offset-4">
                  My Bookings
                </Link>
              </li>
            </ul>
          </div>

          {/* Services */}
          <div>
            <h3 className="font-semibold mb-4">Services</h3>
            <ul className="space-y-2 text-sm text-muted-foreground">
              <li>Smart Lockers</li>
              <li>24/7 CCTV Monitoring</li>
              <li>Insurance Protected</li>
              <li>Flexible Duration</li>
            </ul>
          </div>

          {/* Contact Info */}
          <div>
            <h3 className="font-semibold mb-4">Contact Us</h3>
            <ul className="space-y-3 text-sm text-muted-foreground">
              <li className="flex items-center gap-2">
                <Mail className="h-4 w-4" />
                <a className="hover:text-foreground hover:underline decoration-accent underline-offset-4" href="mailto:lockngo04@gmail.com">lockngo04@gmail.com</a>
              </li>
            </ul>
          </div>
        </div>

        <div className="border-t mt-8 pt-8 text-center text-sm text-muted-foreground">
          <p>&copy; {new Date().getFullYear()} LockNGo. All rights reserved.</p>
        </div>
      </div>
    </footer>
  );
};
