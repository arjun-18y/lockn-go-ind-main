package com.lockngo.backend.dto.email;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;

public record BookingStatusEmailRequest(
        @NotBlank(message = "Booking ID is required")
        @Pattern(regexp = "(?i)[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", message = "Invalid booking ID")
        String bookingId
) {}
