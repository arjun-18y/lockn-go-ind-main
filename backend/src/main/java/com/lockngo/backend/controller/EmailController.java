package com.lockngo.backend.controller;

import com.lockngo.backend.dto.email.BookingStatusEmailRequest;
import com.lockngo.backend.service.EmailService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/email")
@RequiredArgsConstructor
public class EmailController {

    private final EmailService emailService;

    @PostMapping({"/booking-confirmation", "/booking-status"})
    public ResponseEntity<Void> sendBookingStatusEmail(
            @RequestHeader(value = "Authorization", required = false) String authorization,
            @Valid @RequestBody BookingStatusEmailRequest request
    ) {
        String token = authorization != null && authorization.startsWith("Bearer ")
                ? authorization.substring(7) : "";
        emailService.sendBookingStatus(token, request.bookingId());
        return ResponseEntity.ok().build();
    }

    @PostMapping("/booking-extension")
    public ResponseEntity<Void> sendBookingExtensionEmail(
            @RequestHeader(value = "Authorization", required = false) String authorization,
            @Valid @RequestBody BookingStatusEmailRequest request
    ) {
        String token = authorization != null && authorization.startsWith("Bearer ")
                ? authorization.substring(7) : "";
        emailService.sendBookingExtension(token, request.bookingId());
        return ResponseEntity.ok().build();
    }
}
