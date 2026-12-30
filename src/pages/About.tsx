import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { Card, CardContent } from "@/components/ui/card";
import { Shield, Users, Target, Award } from "lucide-react";

export default function About() {
  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      <div className="container mx-auto px-4 py-12">
        {/* Hero Section */}
        <div className="text-center mb-16">
          <h1 className="text-4xl md:text-5xl font-bold mb-4">About LockNGo</h1>
          <p className="text-xl text-muted-foreground max-w-3xl mx-auto">
            Smart luggage storage that makes every trip more convenient and helps travelers
            explore hands-free.
          </p>
        </div>

        {/* Mission & Vision */}
        <div className="grid md:grid-cols-2 gap-8 mb-16">
          <Card className="border-2">
            <CardContent className="p-8 space-y-4">
              <div className="h-14 w-14 rounded-full bg-primary/10 flex items-center justify-center">
                <Target className="h-8 w-8 text-foreground" />
              </div>
              <h2 className="text-2xl font-bold">Our Mission</h2>
              <p className="text-muted-foreground">
                To make luggage storage at stations secure, simple, and accessible with smart
                lockers that help travelers enjoy every journey hands-free.
              </p>
            </CardContent>
          </Card>

          <Card className="border-2">
            <CardContent className="p-8 space-y-4">
              <div className="h-14 w-14 rounded-full bg-secondary/10 flex items-center justify-center">
                <Award className="h-8 w-8 text-foreground" />
              </div>
              <h2 className="text-2xl font-bold">Our Vision</h2>
              <p className="text-muted-foreground">
                To become a trusted luggage storage service at stations everywhere, making it
                easier for travelers to move freely and explore more.
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Features Section */}
        <div className="mb-16">
          <h2 className="text-3xl font-bold text-center mb-12">Why We're Different</h2>
          <div className="grid md:grid-cols-3 gap-8">
            <div className="text-center space-y-4">
              <div className="mx-auto h-16 w-16 rounded-full bg-primary/10 flex items-center justify-center">
                <Shield className="h-8 w-8 text-foreground" />
              </div>
              <h3 className="text-xl font-semibold">100% Secure</h3>
              <p className="text-muted-foreground">
                24/7 CCTV monitoring, insurance coverage, and advanced digital locks ensure your
                belongings are always safe.
              </p>
            </div>

            <div className="text-center space-y-4">
              <div className="mx-auto h-16 w-16 rounded-full bg-secondary/10 flex items-center justify-center">
                <Users className="h-8 w-8 text-foreground" />
              </div>
              <h3 className="text-xl font-semibold">Made for Travelers</h3>
              <p className="text-muted-foreground">
                Designed for travelers with convenient payment options and multi-language
                support.
              </p>
            </div>

            <div className="text-center space-y-4">
              <div className="mx-auto h-16 w-16 rounded-full bg-primary/10 flex items-center justify-center">
                <Target className="h-8 w-8 text-foreground" />
              </div>
              <h3 className="text-xl font-semibold">Tech-Enabled</h3>
              <p className="text-muted-foreground">
                PIN access, app-based booking, and instant confirmations make storage effortless.
              </p>
            </div>
          </div>
        </div>

        {/* How It Started */}
        <Card className="bg-gradient-card border-2">
          <CardContent className="p-8">
            <h2 className="text-3xl font-bold mb-6 text-center">Our Story</h2>
            <div className="max-w-3xl mx-auto space-y-4 text-muted-foreground">
              <p>
                LockNGo was born from a simple observation: travelers carrying luggage can miss
                out on exploring during layovers or waiting periods.
              </p>
              <p>
                We set out to make smart, secure lockers available at stations. LockNGo combines
                convenient technology with practical security measures, helping travelers store
                their belongings with peace of mind.
              </p>
              <p>
                LockNGo helps travelers move lighter and explore more wherever they go.
              </p>
            </div>
          </CardContent>
        </Card>

        {/* Stats */}
        <div className="mt-16 grid grid-cols-2 md:grid-cols-4 gap-8 text-center">
          <div>
            <div className="text-4xl font-bold text-foreground mb-2">50+</div>
            <div className="text-muted-foreground">Stations</div>
          </div>
          <div>
            <div className="text-4xl font-bold text-foreground mb-2">10K+</div>
            <div className="text-muted-foreground">Smart Lockers</div>
          </div>
          <div>
            <div className="text-4xl font-bold text-foreground mb-2">1M+</div>
            <div className="text-muted-foreground">Happy Travelers</div>
          </div>
          <div>
            <div className="text-4xl font-bold text-foreground mb-2">24/7</div>
            <div className="text-muted-foreground">Support Available</div>
          </div>
        </div>
      </div>

      <Footer />
    </div>
  );
}
