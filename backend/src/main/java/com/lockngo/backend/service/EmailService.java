package com.lockngo.backend.service;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.mail.MessagingException;
import jakarta.mail.internet.MimeMessage;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.MailException;
import org.springframework.mail.MailAuthenticationException;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.web.util.UriComponentsBuilder;

@Service
@RequiredArgsConstructor
@Slf4j
public class EmailService {
    private final JavaMailSender mailSender;

    @Value("${app.supabase.url:}") private String supabaseUrl;
    @Value("${app.supabase.publishable-key:}") private String publishableKey;
    @Value("${app.supabase.service-role-key:}") private String serviceRoleKey;
    @Value("${spring.mail.username:}") private String mailUsername;
    @Value("${spring.mail.password:}") private String mailPassword;
    @Value("${app.mail.from:}") private String fromEmail;
    @Value("${app.reminders.enabled:true}") private boolean remindersEnabled;
    @Value("${app.reminders.lead-time-minutes:30}") private int reminderLeadTimeMinutes;

    public void sendDueBookingReminders() {
        if (!remindersEnabled || supabaseUrl.isBlank() || serviceRoleKey.isBlank()
                || mailUsername.isBlank() || mailPassword.isBlank() || fromEmail.isBlank()) {
            return;
        }
        sendDueReminders("before_start", "start_time");
        sendDueReminders("before_end", "end_time");
    }

    private void sendDueReminders(String reminderType, String timeColumn) {
        try {
            Instant now = Instant.now();
            Instant cutoff = now.plus(Duration.ofMinutes(reminderLeadTimeMinutes));
            List<String> bookingIds = findDueBookingIds(timeColumn, now, cutoff);
            for (String bookingId : bookingIds) {
                sendBookingReminder(bookingId, reminderType, timeColumn);
            }
        } catch (RuntimeException exception) {
            log.warn("Could not scan due booking reminders type={} failureType={}", reminderType, exception.getClass().getSimpleName());
        }
    }

    private List<String> findDueBookingIds(String timeColumn, Instant now, Instant cutoff) {
        List<String> bookingIds = new ArrayList<>();
        int offset = 0;
        final int pageSize = 500;
        while (true) {
            var uri = UriComponentsBuilder.fromUriString(supabaseUrl)
                    .path("/rest/v1/bookings")
                    .queryParam("select", "id")
                    .queryParam("booking_status", "eq.active")
                    .queryParam("order", "id.asc")
                    .queryParam(timeColumn, "gte." + now)
                    .queryParam(timeColumn, "lte." + cutoff)
                    .build()
                    .encode()
                    .toUri();
            JsonNode rows = client().get().uri(uri)
                    .header("apikey", serviceRoleKey)
                    .header("Authorization", "Bearer " + serviceRoleKey)
                    .header("Range", offset + "-" + (offset + pageSize - 1))
                    .retrieve().body(JsonNode.class);
            if (rows == null || !rows.isArray()) break;
            for (JsonNode row : rows) {
                String id = row.path("id").asText("");
                if (!id.isBlank()) bookingIds.add(id);
            }
            if (rows.size() < pageSize) break;
            offset += pageSize;
        }
        return bookingIds;
    }

    private void sendBookingReminder(String bookingId, String reminderType, String timeColumn) {
        JsonNode booking;
        try {
            booking = fetchBooking(bookingId);
            if (booking == null || !"active".equals(booking.path("booking_status").asText())) return;
        } catch (RuntimeException exception) {
            log.warn("Could not load booking for reminder bookingId={} type={} failureType={}", bookingId, reminderType, exception.getClass().getSimpleName());
            return;
        }

        String scheduledFor = booking.path(timeColumn).asText("");
        if (scheduledFor.isBlank()) return;
        boolean claimed;
        try {
            claimed = claimReminder(bookingId, reminderType, scheduledFor);
        } catch (RuntimeException exception) {
            log.warn("Could not claim booking reminder bookingId={} type={} failureType={}", bookingId, reminderType, exception.getClass().getSimpleName());
            return;
        }
        if (!claimed) return;

        try {
            String recipient = fetchCustomerEmail(booking.path("user_id").asText());
            if (recipient.isBlank()) throw new IllegalStateException("Booking customer has no email address");
            JsonNode station = booking.path("stations");
            JsonNode locker = booking.path("lockers");
            String timezone = station.path("timezone").asText("Asia/Kolkata");
            String start = formatTime(booking.path("start_time").asText(), timezone);
            String end = formatTime(booking.path("end_time").asText(), timezone);
            String title = "before_start".equals(reminderType)
                    ? "Your locker booking starts soon"
                    : "Your locker booking ends soon";
            String introduction = "before_start".equals(reminderType)
                    ? "Your LockNGo reservation is coming up. Keep this email handy for your locker access PIN."
                    : "Your LockNGo storage period ends soon. Please collect your luggage by the booked end time.";
            String html = """
                    <div style="font-family:Arial,sans-serif;color:#172b4d;max-width:600px;margin:auto;padding:24px">
                      <h1 style="color:#12304a">LockNGo</h1><h2>%s</h2><p>%s</p>
                      <table style="border-collapse:collapse;width:100%%">
                        <tr><td style="padding:8px;border-bottom:1px solid #ddd">Booking reference</td><td style="padding:8px;border-bottom:1px solid #ddd">%s</td></tr>
                        <tr><td style="padding:8px;border-bottom:1px solid #ddd">Station</td><td style="padding:8px;border-bottom:1px solid #ddd">%s, %s</td></tr>
                        <tr><td style="padding:8px;border-bottom:1px solid #ddd">Locker</td><td style="padding:8px;border-bottom:1px solid #ddd">#%s (%s)</td></tr>
                        <tr><td style="padding:8px;border-bottom:1px solid #ddd">Booked time</td><td style="padding:8px;border-bottom:1px solid #ddd">%s - %s (%s)</td></tr>
                        <tr><td style="padding:8px">Locker access PIN</td><td style="padding:8px;font-weight:bold">%s</td></tr>
                      </table>
                      <p style="color:#667085">This reminder was sent to the email address on your LockNGo account.</p>
                    </div>
                    """.formatted(escape(title), escape(introduction), escape(booking.path("id").asText()),
                    escape(station.path("name").asText()), escape(station.path("city").asText()),
                    escape(locker.path("locker_number").asText()), escape(locker.path("size").asText()),
                    escape(start), escape(end), escape(timezone), escape(booking.path("pin_code").asText("Not available")));

            MimeMessage message = mailSender.createMimeMessage();
            MimeMessageHelper helper = new MimeMessageHelper(message, true, "UTF-8");
            helper.setFrom(fromEmail);
            helper.setTo(recipient);
            helper.setSubject("LockNGo: " + title + " (" + booking.path("id").asText() + ")");
            helper.setText(introduction + " Booking reference: " + booking.path("id").asText(), html);
            mailSender.send(message);
            finishReminder(bookingId, reminderType, scheduledFor, true);
            log.info("Booking reminder sent bookingId={} type={}", bookingId, reminderType);
        } catch (Exception exception) {
            finishReminder(bookingId, reminderType, scheduledFor, false);
            log.warn("Booking reminder delivery failed bookingId={} type={} failureType={}", bookingId, reminderType, exception.getClass().getSimpleName());
        }
    }

    private boolean claimReminder(String bookingId, String reminderType, String scheduledFor) {
        try {
            Boolean claimed = client().post().uri("/rest/v1/rpc/claim_booking_reminder")
                    .header("apikey", serviceRoleKey).header("Authorization", "Bearer " + serviceRoleKey)
                    .body(java.util.Map.of(
                            "p_booking_id", bookingId,
                            "p_reminder_type", reminderType,
                            "p_scheduled_for", scheduledFor,
                            "p_lead_time_minutes", reminderLeadTimeMinutes))
                    .retrieve().body(Boolean.class);
            return Boolean.TRUE.equals(claimed);
        } catch (RestClientException exception) {
            throw new IllegalStateException("Unable to claim booking reminder", exception);
        }
    }

    private void finishReminder(String bookingId, String reminderType, String scheduledFor, boolean sent) {
        try {
            client().post().uri("/rest/v1/rpc/finish_booking_reminder")
                    .header("apikey", serviceRoleKey).header("Authorization", "Bearer " + serviceRoleKey)
                    .body(java.util.Map.of(
                            "p_booking_id", bookingId,
                            "p_reminder_type", reminderType,
                            "p_scheduled_for", scheduledFor,
                            "p_sent", sent))
                    .retrieve().toBodilessEntity();
        } catch (RestClientException exception) {
            log.error("Could not update booking reminder delivery status bookingId={} type={}", bookingId, reminderType);
        }
    }

    public void sendBookingStatus(String accessToken, String bookingId) {
        sendBookingEmail(accessToken, bookingId, null);
    }

    public void sendBookingExtension(String accessToken, String bookingId) {
        sendBookingEmail(accessToken, bookingId, "extended");
    }

    private void sendBookingEmail(String accessToken, String bookingId, String emailEvent) {
        if (accessToken == null || accessToken.isBlank()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in again to send booking email.");
        }
        if (supabaseUrl.isBlank() || publishableKey.isBlank() || serviceRoleKey.isBlank()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Email service is missing its Supabase configuration.");
        }

        JsonNode user = fetchSupabaseUser(accessToken);
        JsonNode booking = fetchBooking(bookingId);
        if (booking == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Booking was not found.");

        String authenticatedUserId = user.path("id").asText();
        String bookingUserId = booking.path("user_id").asText();
        boolean customerOwnsBooking = bookingUserId.equals(authenticatedUserId);
        if (!customerOwnsBooking && !isAdministrator(authenticatedUserId)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Booking was not found for this account.");
        }
        String recipient = customerOwnsBooking ? user.path("email").asText("") : fetchCustomerEmail(bookingUserId);
        if (recipient.isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "The account has no email address.");
        if (mailUsername.isBlank() || mailPassword.isBlank() || fromEmail.isBlank()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Email delivery is not configured on the backend.");
        }

        String status = booking.path("booking_status").asText("updated");
        if ("extended".equals(emailEvent) && !"active".equals(status)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Only active bookings can receive an extension confirmation.");
        }
        if (emailEvent == null) {
            boolean claimed = claimEmail(bookingId, status);
            if (!claimed) {
                log.info("Skipped duplicate booking email bookingId={} status={}", bookingId, status);
                return;
            }
        }
        String event = emailEvent == null ? status : emailEvent;
        String title = switch (event) {
            case "active" -> "Locker reservation confirmed";
            case "cancelled" -> "Locker reservation cancelled";
            case "completed" -> "Locker reservation completed";
            case "extended" -> "Locker reservation extended";
            default -> "Locker reservation updated";
        };
        String introduction = "extended".equals(event)
                ? "Your locker reservation has been extended. The updated storage period and reservation amount are below."
                : "Your booking details are below.";
        JsonNode station = booking.path("stations");
        JsonNode locker = booking.path("lockers");
        String timezone = station.path("timezone").asText("Asia/Kolkata");
        String start = formatTime(booking.path("start_time").asText(), timezone);
        String end = formatTime(booking.path("end_time").asText(), timezone);
        String html = """
                <div style="font-family:Arial,sans-serif;color:#172b4d;max-width:600px;margin:auto;padding:24px">
                  <h1 style="color:#12304a">LockNGo</h1><h2>%s</h2>
                  <p>%s</p>
                  <table style="border-collapse:collapse;width:100%%">
                    <tr><td style="padding:8px;border-bottom:1px solid #ddd">Booking reference</td><td style="padding:8px;border-bottom:1px solid #ddd">%s</td></tr>
                    <tr><td style="padding:8px;border-bottom:1px solid #ddd">Location</td><td style="padding:8px;border-bottom:1px solid #ddd">%s, %s</td></tr>
                    <tr><td style="padding:8px;border-bottom:1px solid #ddd">Locker</td><td style="padding:8px;border-bottom:1px solid #ddd">#%s (%s)</td></tr>
                    <tr><td style="padding:8px;border-bottom:1px solid #ddd">Storage period</td><td style="padding:8px;border-bottom:1px solid #ddd">%s – %s</td></tr>
                    <tr><td style="padding:8px;border-bottom:1px solid #ddd">Station timezone</td><td style="padding:8px;border-bottom:1px solid #ddd">%s</td></tr>
                    <tr><td style="padding:8px;border-bottom:1px solid #ddd">Booking status</td><td style="padding:8px;border-bottom:1px solid #ddd">%s</td></tr>
                    <tr><td style="padding:8px;border-bottom:1px solid #ddd">Payment status</td><td style="padding:8px;border-bottom:1px solid #ddd">%s</td></tr>
                    <tr><td style="padding:8px;border-bottom:1px solid #ddd">Reservation amount</td><td style="padding:8px;border-bottom:1px solid #ddd">INR %s</td></tr>
                    <tr><td style="padding:8px">Locker PIN</td><td style="padding:8px;font-weight:bold">%s</td></tr>
                  </table><p style="color:#667085">This email was sent to the address on your LockNGo account.</p>
                </div>
                """.formatted(escape(title), escape(introduction), escape(booking.path("id").asText()), escape(station.path("name").asText()),
                escape(station.path("city").asText()), escape(locker.path("locker_number").asText()),
                escape(locker.path("size").asText()), escape(start), escape(end), escape(timezone), escape(status),
                escape(booking.path("payment_status").asText()), escape(booking.path("amount").asText()),
                escape("active".equals(status) ? booking.path("pin_code").asText("Not available") : "Not available for this booking status"));

        try {
            MimeMessage message = mailSender.createMimeMessage();
            MimeMessageHelper helper = new MimeMessageHelper(message, true, "UTF-8");
            helper.setFrom(fromEmail);
            helper.setTo(recipient);
            helper.setSubject("LockNGo: " + title + " (" + booking.path("id").asText() + ")");
            helper.setText(introduction + " Booking reference: " + booking.path("id").asText(), html);
            mailSender.send(message);
            if (emailEvent == null) finishEmail(bookingId, status, true);
            log.info("Booking email sent bookingId={} event={}", bookingId, event);
        } catch (MessagingException | MailException exception) {
            if (emailEvent == null) finishEmail(bookingId, status, false);
            log.warn("Booking email delivery failed bookingId={} event={} failureType={}", bookingId, event, exception.getClass().getSimpleName());
            String message = exception instanceof MailAuthenticationException
                    ? "SMTP authentication failed. Check MAIL_USERNAME and MAIL_APP_PASSWORD, then retry."
                    : "Email delivery failed. Check SMTP settings and retry.";
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, message);
        }
    }

    private JsonNode fetchSupabaseUser(String token) {
        try {
            return client().get().uri("/auth/v1/user")
                    .header("apikey", publishableKey).header("Authorization", "Bearer " + token)
                    .retrieve().body(JsonNode.class);
        } catch (RestClientException exception) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Supabase session is invalid or expired. Sign in again.");
        }
    }

    private JsonNode fetchBooking(String bookingId) {
        try {
            JsonNode rows = client().get()
                    .uri("/rest/v1/bookings?select=id,user_id,station_id,start_time,end_time,amount,payment_status,booking_status,pin_code,stations(name,city,timezone),lockers(locker_number,size)&id=eq." + bookingId)
                    .header("apikey", serviceRoleKey).header("Authorization", "Bearer " + serviceRoleKey)
                    .retrieve().body(JsonNode.class);
            return rows != null && rows.isArray() && !rows.isEmpty() ? rows.get(0) : null;
        } catch (RestClientException exception) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Unable to load booking details from Supabase.");
        }
    }

    private boolean isAdministrator(String userId) {
        try {
            JsonNode rows = client().get()
                    .uri("/rest/v1/user_roles?select=role&user_id=eq." + userId + "&role=eq.admin")
                    .header("apikey", serviceRoleKey).header("Authorization", "Bearer " + serviceRoleKey)
                    .retrieve().body(JsonNode.class);
            return rows != null && rows.isArray() && !rows.isEmpty();
        } catch (RestClientException exception) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Unable to verify administrator access.");
        }
    }

    private String fetchCustomerEmail(String userId) {
        try {
            JsonNode rows = client().get()
                    .uri("/rest/v1/profiles?select=email&id=eq." + userId)
                    .header("apikey", serviceRoleKey).header("Authorization", "Bearer " + serviceRoleKey)
                    .retrieve().body(JsonNode.class);
            return rows != null && rows.isArray() && !rows.isEmpty() ? rows.get(0).path("email").asText("") : "";
        } catch (RestClientException exception) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Unable to load the booking customer's email address.");
        }
    }

    private boolean claimEmail(String bookingId, String status) {
        try {
            Boolean claimed = client().post().uri("/rest/v1/rpc/claim_booking_email")
                    .header("apikey", serviceRoleKey).header("Authorization", "Bearer " + serviceRoleKey)
                    .body(java.util.Map.of("p_booking_id", bookingId, "p_booking_status", status))
                    .retrieve().body(Boolean.class);
            return Boolean.TRUE.equals(claimed);
        } catch (RestClientException exception) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Unable to reserve this email delivery. Apply the email delivery migration and retry.");
        }
    }

    private void finishEmail(String bookingId, String status, boolean sent) {
        try {
            client().post().uri("/rest/v1/rpc/finish_booking_email")
                    .header("apikey", serviceRoleKey).header("Authorization", "Bearer " + serviceRoleKey)
                    .body(java.util.Map.of("p_booking_id", bookingId, "p_booking_status", status, "p_sent", sent))
                    .retrieve().toBodilessEntity();
        } catch (RestClientException exception) {
            log.error("Could not update email delivery status bookingId={} status={} sent={}", bookingId, status, sent);
        }
    }

    private RestClient client() {
        SimpleClientHttpRequestFactory requestFactory = new SimpleClientHttpRequestFactory();
        requestFactory.setConnectTimeout(Duration.ofSeconds(4));
        requestFactory.setReadTimeout(Duration.ofSeconds(8));
        return RestClient.builder().baseUrl(supabaseUrl).requestFactory(requestFactory).build();
    }

    private String formatTime(String isoTime, String timezone) {
        try {
            DateTimeFormatter formatter = DateTimeFormatter.ofPattern("dd MMM yyyy, hh:mm a")
                    .withZone(ZoneId.of(timezone));
            return formatter.format(Instant.parse(isoTime));
        }
        catch (Exception ignored) { return isoTime; }
    }

    private String escape(String value) {
        return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
                .replace("\"", "&quot;").replace("'", "&#39;");
    }
}
