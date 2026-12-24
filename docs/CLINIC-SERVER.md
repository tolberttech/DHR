# A server inside the clinic

Phones and computers reach it over the clinic Wi-Fi. No internet is needed for daily work.

## What to have

- **A small computer (mini PC)** with 4 GB memory or more and an SSD. Choose one that keeps the time when unplugged: the server's clock dates the records. A Raspberry Pi 4 does **not** keep time without internet unless you add a clock module.
- **A UPS**, for the server and the Wi-Fi router. Saved records survive a power cut, but nobody can sync until power returns.
- **A Wi-Fi router** with a strong WPA2 or WPA3 password, not shared with patients.
- **Two USB drives** for backups, used in turn, one always outside the building.
- **A locked room or cabinet** for the server.

## Install (once, about half an hour, internet needed)

1. Install Ubuntu LTS. Choose **disk encryption** if someone can type its password after each power cut; without it, keep the server locked away.
2. Set the right date and time. Install Node.js 22.16 or newer for the whole computer.
3. In the router, give this computer a fixed address, for example `192.168.1.10`.
4. Copy this project folder to the computer, open a terminal in it, and run:
   ```
   sudo sh deploy/install-clinic.sh 192.168.1.10
   ```
   It prints the address and a setup code. From now on it starts by itself with the computer.

## Prepare each phone and computer (once each)

Print [print/device-setup.pdf](print/device-setup.pdf): one page with these steps for Android and Windows. To change it, edit `print/device-setup.html` and print that from a browser.

1. Copy `/etc/dhr/certs/clinic-ca.crt` to the device by USB cable or Bluetooth. It is not secret.
2. Install it:
   - **Android:** Settings, search for "CA certificate", Install anyway, choose the file. Use Chrome.
   - **Windows:** open the file, Install Certificate, Local Machine, Trusted Root Certification Authorities.
   - **iPhone:** open the file and install the profile, then Settings → General → About → Certificate Trust Settings → turn it on.
3. Join the clinic Wi-Fi and open `https://192.168.1.10`. If the browser shows a warning, **stop**: step 2 is not finished. Never teach staff to click past it.
4. Browser menu → **Add to Home screen**. Sign in once while on the Wi-Fi; after that the app also opens away from it.

When all devices are done, move `/etc/dhr/certs/clinic-ca.key` to a USB drive in a safe. Bring it back only to renew the certificate, or if the server's address changes.

## First sign in

1. Enter the setup code and create the owner account.
2. **Backup → Set passphrase.** Write it on paper and lock it away from the server.
3. **Staff → Add staff**, including a second system owner.

## Routine

| When | Who | Do |
|---|---|---|
| Every day | Owner | Look at the Backup page: it should be green |
| Every week | Owner | Backup → Download to the USB drive, take it out of the building, bring the other one back |
| Every month | Reports officer | Activity log → Check the log |
| Every 3 months | Owner | Restore a backup on a spare computer to prove that it works |
| Every 2 years | Technician | Renew the certificate: put `clinic-ca.key` back, then run the install command again |

## Commands on the server

```
sudo dhr status
sudo dhr backup
sudo dhr restore /media/usb/dhr-….dhrbackup
sudo dhr reset-password <username>
sudo dhr verify-audit
```

To update: download the new version and run the install command again. It makes a backup first and keeps all records.

If the server breaks: install on another computer with the **same address**, create a temporary owner account, then Backup → Restore. The new server has a new certificate, so install its `clinic-ca.crt` on each device. To avoid that, keep a copy of the whole `/etc/dhr/certs` folder in the safe and put it back before you install.
