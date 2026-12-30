import { useState } from "react";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Mail } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";

const CONTACT_EMAIL = "lockngo04@gmail.com";

export default function Contact() {
  const [loading, setLoading] = useState(false);
  const [formData, setFormData] = useState({ name: "", email: "", subject: "", message: "" });
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof typeof formData, string>>>({});

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const message = {
      name: formData.name.trim(),
      email: formData.email.trim(),
      subject: formData.subject.trim(),
      message: formData.message.trim(),
    };

    const errors: Partial<Record<keyof typeof formData, string>> = {};
    if (!message.name) errors.name = "Enter your name.";
    if (!message.email) errors.email = "Enter your email address.";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(message.email)) errors.email = "Enter a valid email address.";
    if (!message.subject) errors.subject = "Enter a subject.";
    if (!message.message) errors.message = "Describe what you need help with.";
    if (message.name.length > 100) errors.name = "Keep your name under 100 characters.";
    if (message.subject.length > 160) errors.subject = "Keep the subject under 160 characters.";
    if (message.message.length > 5000) errors.message = "Keep the message under 5,000 characters.";
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      return;
    }

    setLoading(true);
    try {
      const { error } = await supabase.from("contact_messages").insert(message);
      if (error) throw error;
      toast.success("Message sent. The LockNGo admin team can now see it.");
      setFormData({ name: "", email: "", subject: "", message: "" });
      setFieldErrors({});
    } catch (error) {
      const details = error && typeof error === "object" && "message" in error && typeof error.message === "string"
        ? error.message
        : "Please try again.";
      const errorCode = error && typeof error === "object" && "code" in error ? error.code : undefined;
      toast.error(errorCode === "PGRST205"
        ? "Contact inbox is not set up yet. Ask the project admin to apply 20261211091000_contact_messages_inbox.sql."
        : `Message could not be sent: ${details}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <div className="container mx-auto px-4 py-12">
        <div className="mb-12 text-center">
          <h1 className="mb-4 text-4xl font-bold">Contact Us</h1>
          <p className="mx-auto max-w-2xl text-muted-foreground">
            Send a message to the LockNGo team. An admin will review it.
          </p>
        </div>

        <Card className="mx-auto mb-8 max-w-2xl">
          <CardContent className="flex items-center justify-center gap-3 p-6 text-center">
            <Mail className="h-6 w-6 text-foreground" />
            <div>
              <h2 className="font-semibold">Email Us</h2>
              <a className="text-sm font-semibold text-foreground underline decoration-accent decoration-2 underline-offset-4 hover:text-accent" href={`mailto:${CONTACT_EMAIL}`}>
                {CONTACT_EMAIL}
              </a>
            </div>
          </CardContent>
        </Card>

        <div className="mx-auto max-w-2xl">
          <Card>
            <CardHeader>
              <CardTitle>Send us a Message</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSubmit} noValidate className="space-y-4">
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="name">Name</Label>
                    <Input id="name" name="name" maxLength={100} autoComplete="name" placeholder="Your name" value={formData.name} aria-invalid={Boolean(fieldErrors.name)} aria-describedby={fieldErrors.name ? "contact-name-error" : undefined} onChange={(event) => { setFormData({ ...formData, name: event.target.value }); setFieldErrors((current) => ({ ...current, name: undefined })); }} required />
                    {fieldErrors.name && <p id="contact-name-error" role="alert" className="text-sm text-destructive">{fieldErrors.name}</p>}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="email">Email</Label>
                    <Input id="email" name="email" type="email" maxLength={320} autoComplete="email" placeholder="your@email.com" value={formData.email} aria-invalid={Boolean(fieldErrors.email)} aria-describedby={fieldErrors.email ? "contact-email-error" : undefined} onChange={(event) => { setFormData({ ...formData, email: event.target.value }); setFieldErrors((current) => ({ ...current, email: undefined })); }} required />
                    {fieldErrors.email && <p id="contact-email-error" role="alert" className="text-sm text-destructive">{fieldErrors.email}</p>}
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="subject">Subject</Label>
                  <Input id="subject" name="subject" maxLength={160} placeholder="What is this regarding?" value={formData.subject} aria-invalid={Boolean(fieldErrors.subject)} aria-describedby={fieldErrors.subject ? "contact-subject-error" : undefined} onChange={(event) => { setFormData({ ...formData, subject: event.target.value }); setFieldErrors((current) => ({ ...current, subject: undefined })); }} required />
                  {fieldErrors.subject && <p id="contact-subject-error" role="alert" className="text-sm text-destructive">{fieldErrors.subject}</p>}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="message">Message</Label>
                  <Textarea id="message" name="message" maxLength={5000} placeholder="Tell us more..." rows={6} value={formData.message} aria-invalid={Boolean(fieldErrors.message)} aria-describedby={fieldErrors.message ? "contact-message-error" : undefined} onChange={(event) => { setFormData({ ...formData, message: event.target.value }); setFieldErrors((current) => ({ ...current, message: undefined })); }} required />
                  {fieldErrors.message && <p id="contact-message-error" role="alert" className="text-sm text-destructive">{fieldErrors.message}</p>}
                  <p className="text-xs text-muted-foreground">Up to 5,000 characters.</p>
                </div>
                <Button type="submit" className="w-full" disabled={loading}>
                  {loading ? "Sending..." : "Send Message"}
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      </div>
      <Footer />
    </div>
  );
}
