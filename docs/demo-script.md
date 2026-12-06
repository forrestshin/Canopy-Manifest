# Demo

1. Set up and start the demo hub using the commands and fictional DZM credentials in [README.md](../README.md). Open it in two browser sessions and sign in to both.
2. On **Today**, find a fictional expected arrival. Open the booking and mark the customer arrived, enter an integer weight in pounds, check the waiver box, and select **Paid**. Save and watch their block appear in both trays.
3. Create a **Walk-in** from **Customers**. Check that arrival is already set, then complete the other checklist steps. A measured weight above the configured limit displays an overweight label and darker block.
4. Change a booking’s scheduled arrival through **Edit booking**, then cancel it. Verify both changes under **Booking history** and confirm the canceled customer leaves the tray.
5. Stop the hub with a booking open. Verify that the banner shows the last received update time and disables edits. Restart the hub with the same database and confirm that the browser reconnects and enables edits again.

## Manifest

1. Open **Manifest** and create a load with a planned Denver time. Use a time outside the fictional completed instructor windows.
2. Drag an available instructor to an instructor slot. Drag an eligible tandem passenger into the instructor’s open mouth. The load should show two seats in use. Watch the tray update in the second browser.
3. For another load, open an empty slot, type a name, and activate a match. Move an instructor with **Pick** and a destination slot, then return the pair to the tray.
4. Record a delay with a reason, then select **Boarding**, **Airborne**, **Landed**, and **Completed**. Check that assignments lock at **Airborne**.
