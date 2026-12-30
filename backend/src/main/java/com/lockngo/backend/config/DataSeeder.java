package com.lockngo.backend.config;

import com.lockngo.backend.entity.Locker;
import com.lockngo.backend.entity.enums.LockerSize;
import com.lockngo.backend.entity.enums.LockerStatus;
import com.lockngo.backend.repository.LockerRepository;
import java.util.ArrayList;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.CommandLineRunner;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
public class DataSeeder implements CommandLineRunner {

    private final LockerRepository lockerRepository;

    @Override
    public void run(String... args) {
        seedLockers();
    }

    private void seedLockers() {
        if (lockerRepository.count() > 0) {
            return;
        }

        List<Locker> lockers = new ArrayList<>();
        lockers.addAll(buildLockers(LockerSize.SMALL, 10));
        lockers.addAll(buildLockers(LockerSize.MEDIUM, 8));
        lockers.addAll(buildLockers(LockerSize.LARGE, 6));
        lockerRepository.saveAll(lockers);
    }

    private List<Locker> buildLockers(LockerSize size, int count) {
        List<Locker> lockers = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            lockers.add(Locker.builder()
                    .lockerSize(size)
                    .status(LockerStatus.AVAILABLE)
                    .build());
        }
        return lockers;
    }
}

