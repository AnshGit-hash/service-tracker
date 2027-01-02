# Set up WhatsApp with your own business number

> Status: not yet tested on a real server, and not yet tested with a real firm's own WhatsApp Business account. The template names, languages and variables below come from the program code and are exact. The wording of each message body is a suggestion (see "About the message wording").

SmartCare sends WhatsApp messages to your customers and engineers (RMA slip, status updates, delivery challan, on-site visit messages, sign-in codes). On your own server these go out from **your firm's own WhatsApp Business number**, not from the provider's. You pay Meta (WhatsApp's owner) for the messages, according to Meta's price list.

WhatsApp only lets a business start a conversation with an **approved message template**. So before messages work, you must create the templates below in your own WhatsApp Business account and wait for Meta to approve them. That is the longest step, so start early (approval often takes minutes to a day or two).

Your license must also include the "WhatsApp Notifications" feature; without it SmartCare does not send these messages even when WhatsApp is connected.

## Part 1. Get the WhatsApp Business account ready (in Meta's tools)

Meta changes its screens often. Use the names below to find the right pages, and check Meta's own help if a screen looks different.

1. Have a **Meta Business account** for your firm (business.facebook.com) and a **WhatsApp Business Account (WABA)** inside it.
2. Add a phone number that is not already used in the ordinary WhatsApp app, and verify it. This number is what customers see.
3. In the Meta developer tools (developers.facebook.com) create an **app** of type Business and add the **WhatsApp** product to it, linked to your WABA. Use the Cloud API (not the on-premises one).
4. Create a **permanent access token**: make a "system user" in Meta Business settings, give it access to the app and the WABA with messaging and template management rights, and generate a token that does not expire. The temporary token on the "API setup" page lasts only about a day and is only good for a first try.
5. Write down these five values. SmartCare asks for them:

| SmartCare field | Where it comes from in Meta |
|---|---|
| **Phone number ID** | WhatsApp, API setup page. A long number. It is **not** your phone number. |
| **Business account ID** | The WhatsApp Business Account ID (WABA ID), shown on the same page. |
| **Access token** | The permanent token from step 4. Keep it secret. |
| **App secret** | Your app's Settings, Basic, "App secret". Keep it secret. Used to check that incoming webhook calls really come from Meta. |
| **Webhook verify token** (called **Verify token** in Administration) | A made-up secret text that **you** invent (a long random string). You type the same text into Meta's webhook page in step 6 and into SmartCare. |

6. **Webhook.** In the app's WhatsApp configuration, set the webhook callback URL to `https://service.yourfirm.com/api/whatsapp/webhook` (your own address), set the verify token to the text you invented, and subscribe to the **messages** field. The webhook is how SmartCare learns that a message was delivered or read, and how replies arrive. Meta checks the address when you save, so SmartCare must already be running with the same verify token saved in SmartCare (do Part 3 first, then this step).

<!-- Sources: components/license/wizard.tsx (field labels and help text: "A long number from your Meta dashboard. It is not your phone number."); components/owner/integrations-panel.tsx (WHATSAPP_FIELDS); app/api/whatsapp/webhook/route.ts (callback path /api/whatsapp/webhook, verify token, X-Hub-Signature-256 with the app secret); lib/integrations/whatsapp-config.ts (WhatsAppConfig fields) -->

## Part 2. Create the message templates

Create each template in Meta's **WhatsApp Manager, Message templates** page (inside your Business account). For each one use exactly:

- **Name**: exactly as in the table (lower case, underscores). SmartCare finds the template by this name.
- **Language**: English, code `en` (shown as "English"). Not "English (US)" or "English (UK)": the code sent is `en`.
- **Category**: see the "Category" column. The category is picked when you submit and is not read by SmartCare. Meta may change the category it assigns; any approved category works.
- **Header and body**: as described. The number of `{{1}}`, `{{2}}`... variables, and their order, must match exactly, because SmartCare fills them in that order.
- Meta asks for an example value for each variable. Use any realistic sample.

### About the message wording

The program sends only the **template name, the language and the variable values**. The sentences around the variables live in your approved template and are yours to choose. The program code does not contain the sentences, so the "Suggested body" text below was written for this guide: keep the variables and their order, and change the words to suit your firm. If you want wording identical to what your provider uses, ask your provider for it.

The recovery notice has a fixed suggested wording, given with it below.

### Quick list

| # | Template name | Category | Language | Header | Body variables | Sent to |
|---|---|---|---|---|---|---|
| 1 | `rma_generation` | Utility | `en` | Document (PDF) | 3 | Customer |
| 2 | `service_request_item_update` | Utility | `en` | Text, 1 variable | 3 | Customer |
| 3 | `delivery` | Utility | `en` | Document (PDF) | 2 | Customer |
| 4 | `service_request_info_update_rma` | Utility | `en` | Document (PDF) | 2 | Customer |
| 5 | `service_closure_otp` | Utility | `en` | none | 1, plus a link button with 1 variable | Customer, staff (codes) |
| 6 | `onsite_request_created` | Utility | `en` | Text, 1 variable | 2 | Customer |
| 7 | `onsite_engineer_assigned` | Utility | `en` | Text, 1 variable | 4 | Customer |
| 8 | `onsite_request_closed` | Utility | `en` | Document (PDF) | 2 | Customer |
| 9 | `onsite_engineer_assignment_internal` | Utility | `en` | Text, 1 variable | 5 | Engineer |
| 10 | `direct_stock_bill` | Utility | `en` | Document (PDF) | 3 | Customer |
| 11 | `smartcare_recovery_notice` | Utility | `en` | none | 2 | Old owner contact |

All eleven are needed for every feature to work. If a template is missing, only the messages that use it fail (the rest of SmartCare keeps working, and the failure shows in the server log).

"Document (PDF)" header means the header type is **Document**: SmartCare attaches a PDF each time. In Meta, a Document header needs a sample PDF when you submit.

---

### 1. `rma_generation`

When: a new service request (RMA) is created and the customer has a phone number and an RMA slip PDF exists. Also when the "resend notification" action resends the first RMA message.

- Name: `rma_generation` | Category: Utility | Language: `en`
- Header: **Document**. The attached PDF is the RMA slip, named `RMA_<RMA code>.pdf`.
- Body variables:
  - `{{1}}` the customer's (contact's) name
  - `{{2}}` your firm's name
  - `{{3}}` the RMA code
- Suggested body: `Hello {{1}}, {{2}} has received your item for service. Your RMA number is {{3}}. The RMA slip is attached.`

<!-- Source: lib/services/serviceRequest.service.ts:541-566 and :2195-2220 (header document RMA_<code>.pdf; body: contactDetails.name, firmDetails.name, rmaCode). Default name: lib/integrations/whatsapp-config.ts:57 -->

### 2. `service_request_item_update`

When: the status of one or more items of a service request changes and the customer should be told (not when the request is finished, which uses template 3). One message can cover several items.

- Name: `service_request_item_update` | Category: Utility | Language: `en`
- Header: **Text**, with one variable:
  - header `{{1}}` your firm's name
- Body variables:
  - `{{1}}` the customer's name
  - `{{2}}` the RMA code
  - `{{3}}` the status line or lines, written like `- Product name (serial number): Status Words`. Several items are joined with a comma and a space on one line, for example `- Router X (SN123): Back From Service, - Router Y (SN456): In House Repair`. When staff tick "Tell the customer the charges on WhatsApp" on a return from the service center, and the customer pays, that item's line ends with the amount: `- Router X (SN123): Back From Service, charges Rs. 1330`. The template needs no change for this.
- Suggested header: `{{1}}`
- Suggested body: `Hello {{1}}, there is an update on your service request {{2}}: {{3}}`

<!-- Source: lib/services/serviceRequest.service.ts, applyStatusChanges, notifyCustomersItemsBackFromService and resendWhatsAppNotification (header text firm name; body contact name, rmaCode, and one line per item built by customerItemUpdateLine, joined with ", "). Default: whatsapp-config.ts:58 -->

### 3. `delivery`

When: all items of a service request reach a final status (for example returned to the customer) and a delivery challan PDF has been made.

- Name: `delivery` | Category: Utility | Language: `en`
- Header: **Document**. The PDF is the delivery challan, named `Delivery_Challan_<RMA code>.pdf`.
- Body variables:
  - `{{1}}` the customer's name
  - `{{2}}` the RMA code
- Suggested body: `Hello {{1}}, your service request {{2}} is complete. The delivery challan is attached.`

<!-- Source: lib/services/serviceRequest.service.ts:764-790, :1032-1058, :2264-2290 (document header Delivery_Challan_<rma>.pdf; body contactDetails.name, rmaCode). Default: whatsapp-config.ts:59 -->

### 4. `service_request_info_update_rma`

When: the details of a service request are edited and a new RMA slip is made, or the "resend notification" action resends an information update.

- Name: `service_request_info_update_rma` | Category: Utility | Language: `en`
- Header: **Document**. The PDF is the updated RMA slip, named `RMA_<RMA code>.pdf`.
- Body variables:
  - `{{1}}` the customer's name
  - `{{2}}` the RMA code
- Suggested body: `Hello {{1}}, the details of your service request {{2}} were updated. The new RMA slip is attached.`

<!-- Source: lib/services/serviceRequest.service.ts:1772-1798, :2230-2256. Default: whatsapp-config.ts:60 -->

### 5. `service_closure_otp`

When: a one-time code must be sent: closing a service request with the customer's code, closing an on-site visit, signing in with a code, "forgot password", customer sign-up, changing a phone number, and the WhatsApp **Test connection** with a number (that test sends the code `123456`). If WhatsApp is not connected, sign-in codes go by email instead (see [EMAIL.md](EMAIL.md)).

- Name: `service_closure_otp` | Category: Utility | Language: `en`
- Header: none.
- Body variables:
  - `{{1}}` the numeric one-time code
- Button: one **URL** button (Meta calls it "Visit website", first and only button, index 0), whose web address ends in a variable. SmartCare sends the same code as that button's variable:
  - button URL variable `{{1}}` the same one-time code
  - Example button address: `https://service.yourfirm.com/{{1}}`. The customer is not expected to use the button, so any address of your firm that ends in `{{1}}` is fine.
- Suggested body: `{{1}} is your verification code. Do not share it with anyone.`

Because SmartCare sends a URL button, create this as an ordinary Utility template with a URL button. Do not use Meta's special "Authentication" category with a "Copy code" button: it has a different button type and SmartCare's message would be rejected.

<!-- Sources: lib/services/serviceRequest.service.ts:1176-1199 (service closure); lib/whatsapp-utils.ts:243-262 (notifyOnSiteOtp); lib/auth-channels.ts:45-60 (sign-in, password reset, sign-up, phone change codes); lib/services/ownerSettings.service.ts:233 (TEST_CODE "123456") and :249-262 (test send). Body one text parameter = otp; button sub_type "url" index "0" one text parameter = otp. Default: whatsapp-config.ts:61 -->

### 6. `onsite_request_created`

When: a new on-site (field visit) request is created for a customer.

- Name: `onsite_request_created` | Category: Utility | Language: `en`
- Header: **Text**: header `{{1}}` your firm's name
- Body variables:
  - `{{1}}` the customer's name
  - `{{2}}` the on-site ticket number
- Suggested body: `Hello {{1}}, we have registered your on-site service request. Your ticket number is {{2}}.`

<!-- Source: lib/whatsapp-utils.ts:195-215 (notifyOnSiteCreation: header text firmName; body customerName, ticketId). Default: whatsapp-config.ts:62 -->

### 7. `onsite_engineer_assigned`

When: an engineer is assigned to an on-site request.

- Name: `onsite_engineer_assigned` | Category: Utility | Language: `en`
- Header: **Text**: header `{{1}}` your firm's name
- Body variables:
  - `{{1}}` the customer's name
  - `{{2}}` the engineer's name
  - `{{3}}` the engineer's phone number
  - `{{4}}` the on-site ticket number
- Suggested body: `Hello {{1}}, engineer {{2}} (phone {{3}}) has been assigned to your service request {{4}}.`

<!-- Source: lib/whatsapp-utils.ts:211-240 (notifyEngineerAssigned). Default: whatsapp-config.ts:63 -->

### 8. `onsite_request_closed`

When: an on-site request is closed and its Field Service Report (FSR) PDF is ready. If there is no FSR PDF, nothing is sent.

- Name: `onsite_request_closed` | Category: Utility | Language: `en`
- Header: **Document**. The PDF is the FSR, named `FSR_<ticket number>.pdf`.
- Body variables:
  - `{{1}}` the customer's name
  - `{{2}}` the on-site ticket number
- Suggested body: `Hello {{1}}, your on-site service request {{2}} is closed. The service report is attached.`

<!-- Source: lib/whatsapp-utils.ts:301-340 (notifyOnSiteClosure: document header FSR_<ticketId>.pdf; body customerName, ticketId). Default: whatsapp-config.ts:64 -->

### 9. `onsite_engineer_assignment_internal`

When: an engineer is assigned to an on-site request; this message goes to the **engineer**, not the customer.

- Name: `onsite_engineer_assignment_internal` | Category: Utility | Language: `en`
- Header: **Text**: header `{{1}}` your firm's name
- Body variables:
  - `{{1}}` the engineer's name
  - `{{2}}` the customer's name
  - `{{3}}` the on-site ticket number
  - `{{4}}` the visit address
  - `{{5}}` the expected visit date and time (written in the server's local format), or the words `As soon as possible` when no time was set
- Suggested body: `Hello {{1}}, you are assigned to ticket {{3}} for customer {{2}}. Address: {{4}}. Expected visit: {{5}}.`

<!-- Source: lib/whatsapp-utils.ts:262-300 (notifyEngineerAssignmentDetails; "As soon as possible" fallback; template name line 280). Default: whatsapp-config.ts:65 -->

### 10. `direct_stock_bill`

When: a direct stock bill (invoice) is sent to a customer.

- Name: `direct_stock_bill` | Category: Utility | Language: `en`
- Header: **Document**. The PDF is the invoice, named `Invoice_<bill number>.pdf`.
- Body variables:
  - `{{1}}` the customer's name
  - `{{2}}` your firm's name
  - `{{3}}` the bill number
- Suggested body: `Hello {{1}}, {{2}} has sent you invoice {{3}}. It is attached.`

<!-- Source: lib/whatsapp-utils.ts:340-392 (notifyDirectStockBill; Meta route: three body parameters customerName, firmName, billNumber). Default: whatsapp-config.ts:67 -->

### 11. `smartcare_recovery_notice` (the recovery notice)

When: the provider resets the owner's sign-in with a recovery code (see [OPERATIONS.md](OPERATIONS.md)). SmartCare tells the **old** owner contact, so a stranger cannot take over unnoticed. It also sends an email if email is set up. If neither WhatsApp nor email is set up, the recovery still works but nobody is told, so set this template up.

- Name: `smartcare_recovery_notice` (note: this one has a prefix, unlike the others) | Category: Utility | Language: `en`
- Header: none.
- Body variables:
  - `{{1}}` the date and time of the reset, in UTC, written like `2027-03-05 14:20 UTC`
  - `{{2}}` your license number (for example `LIC-2027-0001`)
- Suggested body : `The owner sign-in of your SmartCare server was reset with a recovery token on {{1}} (license {{2}}). If you did not ask for this, contact your provider and check your server now.`

Because the date already ends in "UTC", do not add "UTC" after `{{1}}` in your wording if you prefer a shorter message.

<!-- Sources: lib/license/recovery-notice.ts:20-50 (logical name recovery_notice; one body component with parameters utcStamp(at) then lid; utcStamp = "YYYY-MM-DD HH:MM UTC"); lib/integrations/whatsapp-config.ts:68-69 (default name smartcare_recovery_notice, language en) -->

---

## Part 3. Enter the credentials in SmartCare

Either in the setup wizard (step 5, **WhatsApp Business**) or later in **Administration, then Integrations, card WhatsApp Business**:

1. Fill in **Phone number ID**, **Business account ID**, **Access token**, **App secret** and **Webhook verify token** (called **Verify token** in Administration). In the wizard all five are required; in Administration a first save needs at least the Phone number ID and the Access token.
2. Optionally type a mobile number (with country code) in "Send a test message to".
3. Press **Save and test connection** (wizard) or **Save** then **Test connection** (Administration).

The secrets are stored encrypted on your server (using the key in your `.env`). They are never shown again; the page shows only whether each is "set", and the last four characters of the token. To change one later, type a new value; leaving a secret blank keeps the old one.

### What the test does

- With no number typed: it asks WhatsApp whether the Phone number ID and token are valid and shows "Connected to WhatsApp (<your number>)".
- With a number typed: it also sends a real message using template 5, `service_closure_otp`, with the code 123456. So **template 5 must already be approved** for the test message to arrive. If only the connection test passes and the message fails, the error text from WhatsApp is shown (for example "template not found" or "not approved yet").
- The test can be run 20 times an hour.

### Sending from a WhatsApp number that has other uses

The Cloud API number cannot be used in the ordinary WhatsApp or WhatsApp Business phone app at the same time. Use a number dedicated to SmartCare, or plan how replies will be handled: replies arrive through the webhook.

<!-- Sources: components/license/wizard.tsx (wizard step 5 buttons and fields); components/owner/integrations-panel.tsx (labels "Phone number ID", "Business account ID", "Access token", "App secret", "Verify token", "Send a test message to (mobile number)", "Test connection", "Save"); lib/services/ownerSettings.service.ts:238-270 (testWhatsApp), :287 (20 per hour); docs/API.md L4 (first save needs phoneNumberId and accessToken; secrets "set"/"not set" and last 4) -->

## Renaming templates (only if you must)

If Meta will not let you use one of these names (for example a name is already taken by an old template in your account), SmartCare can send a different name and language for any of the eleven. This setting has no screen today, so ask your provider to change it. The easier way is to keep the names above.

<!-- Source: lib/integrations/whatsapp-config.ts:55-72 (DEFAULT_TEMPLATES), resolveTemplate; no templateMap UI in components/owner/integrations-panel.tsx or components/license/wizard.tsx -->

## Problems and answers

| Problem | Answer |
|---|---|
| Test says "WhatsApp refused the credentials" | The Phone number ID or token is wrong or the token has expired. Use the permanent token. |
| Connection works but the test message fails | The template (`service_closure_otp`) is missing, not approved, or in a different language than `en`. |
| Customers get no messages, but the test works | A template used for that event is missing or not approved. Check the server log (`./smartcare logs app --no-follow`) for the template name. Also check your license includes WhatsApp Notifications. |
| WhatsApp refuses a message with a free-form text reply | Free text only works within 24 hours after the customer last wrote to you. Outside that window use a template. |
| No delivery or read status | The webhook is not set up, or the verify token or app secret in SmartCare does not match Meta. |
