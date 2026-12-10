# Onsite rehearsal checklist

Run with fictional data only. Use the intended hub, a laptop, and a second independent LAN browser on a laptop or tablet.

- Date and operator ____________________
- Hub OS and hardware ____________________
- Device and browser versions ____________________
- Wi-Fi or wired network ____________________
- Result key — Pass, Fail, or Not tried. Record times and any errors.

| Check | Expected | Result and notes |
| --- | --- | --- |
| Private first-run setup | Migrate a fresh database, set a private password, start in production, and sign in as DZM. Check base records and zero fictional bookings. | ____________________ |
| LAN connection | Both remote browsers reach the stable hub address and stay live. | ____________________ |
| Full demo day | Use a **separate** fictional database and follow the demo script through completion and Admin. Verify keyboard navigation and focus. | ____________________ |
| Internet unavailable, LAN up | Disconnect WAN while preserving the LAN. Both browsers continue working and show updates. | ____________________ |
| Active hold and hub unreachable | Set a hold, then disconnect the hub from the LAN during an attempted edit. Both browsers display stale state and a last-update timestamp, and edits are disabled. An unacknowledged edit shows no success. | ____________________ |
| Restore LAN connection | Both browsers refetch. Verify the hold remains active and still prevents boarding and airborne transitions. | ____________________ |
| Hub restart | Restart with the same database. Verify sessions recover if valid, the data matches, and the active hold is preserved. Check automatic startup after a hub reboot if configured. | ____________________ |
| Backup and restore | Back up live. Make a recognizable fictional change. Stop the hub and restore. Verify previous data, fresh sign-in, and recovery copy. Copy the backup off the hub. | ____________________ |
| Field accessibility | Check glare, legibility, keyboard-only use, and touchscreen dragging on intended devices. | ____________________ |

- Open issues ____________________
- Ready for real customer data? ____________________
- Owner and follow-up date ____________________
