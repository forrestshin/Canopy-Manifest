# Set up the local hub

Choose a laptop or mini-PC on the operations network with a local disk, enough space for backups, and reliable power. Use wired Ethernet where practical. Disable sleep during operating hours. Keep the hub account and data directory accessible only to authorized staff.

## Install and start

1. Install Node.js 24 or newer from your OS package manager or [the Node.js downloads page](https://nodejs.org/en/download/). Open a terminal and check `node --version` and `npm --version`.
2. Clone this repository and open the checkout directory in the terminal. Run `npm ci`, `npm run db:migrate`, `npm run db:setup`, and `npm run build`.
3. Enter a private password twice when prompted. Input is hidden. Keep the password in the operator’s password manager. Start with `npm start` and sign in as `dzm`.
4. Open **Admin** and review prices, roster, capacity, and operating settings before entering bookings. With a fresh database the roster starts with the DZM alone.
5. To reset the password, stop the hub, run `npm run user:set-password` with the same database path, then restart. Each browser signs in again.

Initial package installation and browser test tooling need network access or a prefilled cache. The running app serves its own assets and uses the local hub for all requests.

## Connect other devices

- Read the **LAN** addresses printed by the hub. Open the address on a laptop or tablet on the same trusted LAN, including the port, for example `http://192.168.1.20:3000`. Select the interface on the drop zone’s network if the hub prints multiple addresses. Use `http://localhost:3000` on the hub.
- To find the IPv4 address manually, use **System Settings → Network** on macOS, `ipconfig` on Windows, or `ip -4 addr` on Linux.
- Reserve the hub’s IPv4 address in the router’s DHCP settings. Allow inbound TCP to the configured port on the trusted network only. Check Wi-Fi client isolation if devices cannot reach each other. Keep the port closed to the public internet.
- `HOST`, `PORT`, and `CANOPY_DB_PATH` override the defaults. On macOS or Linux, use `HOST=0.0.0.0 PORT=3000 npm start`. In Windows PowerShell, set `$env:HOST = '0.0.0.0'` and `$env:PORT = '3000'` before `npm start`. Use an absolute database path when configuring unattended startup.

### Fresh demo day

Run `npm run dev:fresh` from the repository root with dependencies installed and the demo hub stopped. It uses `data/canopy-demo.sqlite` unless `CANOPY_DB_PATH` specifies another demo file. The first run creates a marked demo. Later runs back up and reset the marked file before starting the hub. Production mode, unmarked databases, file symlinks, and pending SQLite changes are refused. The fresh day includes two untimed loads and fictional bookings for the current Denver date.

If the default demo file already exists without a demo marker, use a new filename with `CANOPY_DB_PATH=data/canopy-new-demo.sqlite npm run dev:fresh`. When using `demo:reset` or `dev` separately, pass the same `CANOPY_DB_PATH` to each command.

On macOS or Linux, run `CANOPY_DEMO_AUTO_ARRIVALS=4 npm run dev:fresh` to start one fictional arrival every four minutes. In PowerShell, set `$env:CANOPY_DEMO_AUTO_ARRIVALS = '4'` before running the command. This variable also works with `npm run dev` on a marked demo. Values must be whole minutes from 2 through 10. Production and unmarked databases ignore it. **Admin → Demo tools** shows the running timer and can stop it for the rest of that hub process.

To restart the day, stop the demo hub and run `npm run demo:reset` with the same path. The command prints the location of its timestamped snapshot in `CANOPY_BACKUP_DIR` or `data/backups`. It requires a demo marker and the original demo sign-in, and refuses production mode and unmarked files. A pre-polish demo can remain available on its original path while you create a new marked demo. For the history-rich sample, use `npm run db:seed-demo -- --with-history` on a new demo file or `npm run demo:reset -- --with-history` on a marked demo.

## Start after reboot

- **macOS** — Use a LaunchAgent for login startup, or a LaunchDaemon under a dedicated account for unattended startup. Set the repository as the working directory and use the absolute Node executable with `dist/server/src/index.js`. Allow inbound Node connections on the trusted network.
- **Windows** — Use Task Scheduler with an at-startup trigger, the dedicated user account, the repository as **Start in**, and the absolute `node.exe` path. Pass `dist/server/src/index.js` as the argument. Use a Private-profile inbound firewall rule restricted to the hub subnet and port.
- **Linux** — Use a systemd service with a dedicated `User`, the repository as `WorkingDirectory`, and an absolute Node path in `ExecStart`. Set `Restart=on-failure` and restrict inbound TCP at the OS firewall to the trusted subnet.

Use the same environment for startup and maintenance. Stop the supervisor before maintenance so it cannot automatically restart the hub. After a reboot, verify that the hub starts, then sign in from a second device. See the [rehearsal checklist](rehearsal-checklist.md).

The setup and local command tests ran on macOS. Actual firewall rules, DHCP reservations, supervisor setup after reboot, Linux and Windows hosts, and real LAN clients are unverified. Plain HTTP carries passwords, session cookies, and bookings in readable form to anyone who can intercept LAN traffic. Use an isolated trusted LAN for rehearsal. Plan HTTPS before using real customer records.
