# Set up email (SMTP)

> Status: not yet tested on a real server, and not yet tested against a real mail provider. The screens, field names and behaviour below come from the program code. The Gmail and Zoho details are examples from those providers' usual settings: check the provider's own help if a value does not work.

SmartCare sends email through **your own mail account** (a mail service you already use, such as Google Workspace or Zoho Mail, or your hosting company's mail server). This costs the provider nothing and no SmartCare server is involved.

## What email is used for

- **Sign-in and password codes** (sign-in by code, "forgot password", changing a phone number) when WhatsApp is not connected, or for a user who has no WhatsApp number. The email subject is "<Your firm name> verification code" and the code works for 10 minutes. The order SmartCare tries is: WhatsApp if it is set up, then email if it is set up and the user has an email address, otherwise the screen says "Ask your administrator to reset your password".
- **The recovery notice** to the old owner when the provider resets the owner's sign-in (subject "Your SmartCare owner sign-in was reset"). See [OPERATIONS.md](OPERATIONS.md).
- **The test email** (subject "SmartCare email test").

If you skip email, those messages show "Setup needed" and nothing breaks: users who can use WhatsApp or a password keep working.

<!-- Sources: lib/auth-channels.ts (sendByEmail subject/text, channel order); lib/license/recovery-notice.ts (viaEmail); lib/integrations/email.ts (testEmail subject "SmartCare email test"); docs/ARCHITECTURE.md P2.11.5 -->

## What you need

From your mail provider:

| You need | Example |
|---|---|
| The outgoing mail server name (SMTP server) | `smtp.gmail.com` |
| The port | `587` (recommended) |
| A user name | Usually the full mailbox address |
| A password | For Gmail and Zoho this must be an **app password** (see below), not your normal login password |
| The sender address | A mailbox you own, for example `service@yourfirm.com` |

Your server must be allowed to connect out to that server and port. Some hosting companies block outgoing mail ports (25, 465 and sometimes 587) on new servers; if the test cannot connect, ask them.

## Port and "secure connection": which to choose

| Provider says | Port | "Use a secure connection (SSL/TLS)" |
|---|---|---|
| "STARTTLS" or "TLS" (most common) | `587` | leave **unticked** (SmartCare still upgrades the connection to encrypted) |
| "SSL" | `465` | **ticked** (it turns itself on when you type port 465) |

The box is in both places: the setup wizard and **Administration, Integrations, card Email**. In both, typing port `465` ticks it for you, and you can still click it to change the choice. Port `587` is the usual choice.

<!-- Sources: components/license/wizard.tsx ("Use a secure connection (SSL/TLS)", default port 587); components/owner/integrations-panel.tsx (EMAIL_FIELDS, no secure field); lib/integrations/email.ts:33-47 (secure defaults to port === 465); lib/services/ownerSettings.service.ts:211 (secure: input.secure ?? stored?.secure ?? port === 465) -->

## Example 1. Gmail or Google Workspace

1. Sign in to the Google account that will send the mail. Turn on **2-Step Verification** (Google Account, Security).
2. In the same Security area, create an **App password** (search the Google Account page for "App passwords"). Name it "SmartCare". Google shows a 16-letter password once. Copy it. (Google Workspace administrators may have to allow app passwords for the organisation.)
3. In SmartCare use:

| Field | Value |
|---|---|
| Mail server | `smtp.gmail.com` |
| Port | `587` |
| Use a secure connection (SSL/TLS) | unticked |
| User name | the full Gmail address, for example `service@yourfirm.com` |
| Password | the 16-letter app password (spaces are not needed) |
| Send from | `service@yourfirm.com`, or `Your Firm <service@yourfirm.com>` |

Gmail sends from the signed-in mailbox. A different "Send from" address only works if it is a verified alias in that account. Free Gmail accounts have a daily sending limit.

## Example 2. Zoho Mail

1. In Zoho Accounts, Security, turn on two-factor authentication and create an **application-specific password** named "SmartCare".
2. In SmartCare use:

| Field | Value |
|---|---|
| Mail server | `smtp.zoho.com` (use `smtp.zoho.in` if your Zoho account is on the Indian data centre, `.in`; check which one your mailbox uses) |
| Port | `587` |
| Use a secure connection (SSL/TLS) | unticked |
| User name | the full Zoho mailbox address |
| Password | the application-specific password |
| Send from | the same mailbox address |

## Other providers

A hosting company's mail server or Microsoft 365 works the same way. Use the "SMTP" or "outgoing server" settings the provider publishes. Both screens ask for a user name and a password, so a mail server that needs no login cannot be set up from the screens today. Use a mailbox with a login.

<!-- Source: lib/integrations/email.ts transportFor (auth only when a user is set); docs/API.md L4 (PUT email: user? password? optional) -->

## Where to type it

**In the setup wizard**, step 5 "Connect your services", card **Email (SMTP)**: fields **Mail server**, **Port**, **Use a secure connection (SSL/TLS)**, **User name**, **Password**, **Send from**, and **Send a test email to (optional)** (it starts with the owner's email address). Buttons: **Save and test connection** or **Skip email for now**.

**Later**, as the owner: **Administration, then Integrations, card Email** ("Sends reports and notices from your own mail server"): fields **Mail server**, **Port**, **Use a secure connection (SSL/TLS)**, **Username**, **Password**, **Send from**, and **Send a test email to**. Buttons: **Save** and **Test connection**. The badge shows **Connected** or **Setup needed**. Once saved, the server, port, username and sender address are filled in for you; only the password is blank.

The password is stored encrypted on your server. It is never shown again; the box then says "Saved. Leave blank to keep." Leave it blank to keep it. If you change the port or server and leave the password blank, the old password is kept, so type the new one if the account changed.

<!-- Sources: components/license/wizard.tsx (labels and buttons); components/owner/integrations-panel.tsx (Email card, "Send a test email to", "Test connection", "Save", placeholder "Saved. Leave blank to keep.", badges); docs/ARCHITECTURE.md P2.11.3 (AES-256-GCM encrypted under SETTINGS_ENCRYPTION_KEY) -->

## The test button

**Test connection** works in two ways:

1. With the address box **empty**: SmartCare connects to the mail server and logs in. Success shows "Connected to <server>. Enter an address to send a test email."
2. With an address typed in **Send a test email to**: it also sends a short message "This is a test email from SmartCare. Your email settings work." Success shows "Test email sent. Check the inbox." Look in the spam folder too.

If it fails it always says the same thing: **"Could not connect to the mail server"**. This is deliberate, so the test cannot be used to probe other servers. The cause is therefore in the server log. Run:

```
./smartcare logs app --no-follow
```

and look for a line starting `[email] test failed:` that ends with a short code in brackets:

| Code | Usual meaning |
|---|---|
| `EAUTH` | Wrong user name or password, or the provider needs an app password. |
| `ECONNECTION`, `ETIMEDOUT`, `ESOCKET` | The server cannot reach the mail host on that port (wrong name, wrong port, or the hosting company blocks it), or SSL/TLS is ticked for a STARTTLS port or the other way round. |
| `EDNS` | The server name could not be found. Check the spelling. |
| `EPRIVATE` | Only on a copy hosted by the provider: the mail server name points to a private address, which is refused. |

(These codes are the standard ones of the mail library SmartCare uses; the logs print only the code, never your password or the address.)

You can run the test 20 times an hour.

<!-- Sources: lib/integrations/email.ts (testEmail: messages "Connected to <host>. Enter an address to send a test email.", "Test email sent. Check the inbox.", EMAIL_TEST_FAILED "Could not connect to the mail server"; log line "[email] test failed: ..." from describeEmailError; EPRIVATE; message text "This is a test email from SmartCare. Your email settings work."); lib/services/ownerSettings.service.ts:287 (20 per hour) -->

## Changing it later

Open **Administration, Integrations, card Email**, change what you need, and press **Save**. Leave **Password** blank to keep the saved one; type it again if the account changed. Then press **Test connection**.

Email settings can also be given to the server as environment variables (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`), but the install package's `docker-compose.yml` does not pass them to the app. Use the screens above.

<!-- Sources: lib/integrations/email.ts envConfig; .env.example (SMTP_* optional); docker/docker-compose.yml (app environment has no SMTP_*) -->
