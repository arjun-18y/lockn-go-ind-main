package com.lockngo.backend.service;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

@Slf4j
@Service
@RequiredArgsConstructor
public class BookingReminderSchedulerService {

    private final EmailService emailService;

    @Scheduled(
            fixedDelayString = "${app.reminders.poll-interval-ms:60000}",
            initialDelayString = "${app.reminders.initial-delay-ms:15000}"
    )
    public void sendDueReminders() {
        emailService.sendDueBookingReminders();
        log.debug("Booking reminder scan completed");
    }
}
