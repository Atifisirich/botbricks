# Meta Tech Provider: steps, video scripts, review answers

Checked against Meta's documentation on 8 December 2026. Meta changes these pages often.

## What Meta asks for

| Item | Where we stand |
|---|---|
| Business verification | Done (portfolio "Edcruiter", ARKHAN Group Private Limited) |
| A separate app for BotBricks | Yours to confirm with **Create app** |
| App Review: Advanced access to `whatsapp_business_messaging` and `whatsapp_business_management` | To do (two videos and two written answers, below) |
| App icon, category, privacy policy | To do in the app's Basic settings |
| Data handling questions | To do inside the review form |
| Access verification | **No longer required** (Meta's Access Verification page, updated 23 Oct 2026). The Embedded Signup page still mentions it for the higher limit, so check the dashboard. |

Meta says App Review takes about 24 hours. Others report longer.

Limits to know:

- Until fully verified you can connect 10 new client accounts in any 7 days; after that, 200.
- Each client must add their own payment card in WhatsApp Manager. Meta bills them for messages; BotBricks bills its own charges separately.
- The button does not yet take a number that is already on the WhatsApp Business app (Meta calls that "coexistence"). It needs extra history syncing.

## Your steps, in order

Never paste a secret into chat or into this repository.

1. In Chrome, read the terms on the "Create an app" tab and press **Create app**.
2. **App settings → Basic**:
   - App domain `botbricks.in`; add platform **Website** `https://botbricks.in`
   - Privacy policy `https://botbricks.in/legal/privacy`
   - Terms `https://botbricks.in/legal/terms`
   - Data deletion instructions `https://botbricks.in/legal/privacy`
   - Category: Business and pages (or the closest offered)
   - App icon: 1024 × 1024 BotBricks logo
3. **Use cases → WhatsApp → Customize → Tech Provider onboarding**: read and accept. (Only on the BotBricks app, never on "edcruiter".)
4. Add these in Vercel (project `botbricks`), then redeploy:
   - `WHATSAPP_ENABLED=on`
   - `WHATSAPP_APP_SECRET` (secret; from the **BotBricks** app)
   - `WHATSAPP_VERIFY_TOKEN` (secret; any long random text you make up)
   - `META_APP_ID` (the BotBricks app ID)
   - `META_WA_SIGNUP_CONFIG_ID` (from step 6)
   - `WHATSAPP_GRAPH_VERSION=v27.0`
5. **WhatsApp → Configuration**: callback `https://botbricks.in/api/webhooks/whatsapp`, the same verify token, subscribe to `messages` and `account_update`.
6. **Facebook Login for Business**:
   - **Settings**: switch on Client OAuth login, Web OAuth login, Enforce HTTPS, Embedded Browser OAuth Login, Strict mode and Login with the JavaScript SDK. Add `https://botbricks.in/` to **Allowed domains** and `https://botbricks.in/` and `https://botbricks.in/settings/integrations` to **Valid OAuth redirect URIs**.
   - **Configurations → Create configuration**: login variation **WhatsApp Embedded Signup**, Cloud API only, the two WhatsApp permissions, token expiry **Never**. Do not use the 60-day template: clients would stop working after two months. Copy the configuration ID.
7. Record the two videos.
8. Submit App Review. After approval, switch the app to **Live**, then try **Connect WhatsApp** with a spare number.

## Before recording

- A BotBricks login for the review, with WhatsApp switched on, one agent, and some wallet balance. Meta's reviewers need this login too.
- In the app dashboard, **WhatsApp → API Setup**: note the test phone number ID and WhatsApp Business account ID, create a temporary token, and add your own phone as a test recipient.
- In BotBricks, **Settings → Integrations**, enter those by hand (if the button is already showing, open "Enter the details by hand"). Paste the token yourself. Keep the token off screen while recording.
- Open **WhatsApp → Templates** and press **Sync from WhatsApp** so `hello_world` appears.
- Set BotBricks to English and close other tabs.

## Video 1: sending a message (`whatsapp_business_messaging`)

About one minute. Record your computer screen with your phone visible (mirrored to the screen, or filmed beside it). Add short captions; no voice is needed.

| Step | Show | Caption |
|---|---|---|
| 1 | botbricks.in, signed in | "BotBricks: AI agents that call and message for a business" |
| 2 | Settings → Integrations, the connected WhatsApp number | "The business's WhatsApp number is connected" |
| 3 | Send a test message: type your number, choose `hello_world`, press **Send test** | "The business sends an approved template from BotBricks" |
| 4 | Your phone: the message arriving and opened in WhatsApp | "Received in WhatsApp" |
| 5 | Reply from the phone | "The customer replies" |
| 6 | BotBricks WhatsApp inbox showing the reply and the answer | "The reply reaches BotBricks and the agent answers" |

Steps 5 and 6 need the webhook from step 5 of your steps. If it is not ready, stop after step 4.

## Video 2: creating a template (`whatsapp_business_management`)

About one minute. Meta allows WhatsApp Manager for creating the template.

| Step | Show | Caption |
|---|---|---|
| 1 | WhatsApp Manager → Message templates → Create template | "Creating a message template" |
| 2 | Category Utility, name `fee_reminder`, English, body `Hello {{1}}, this is a reminder that your school fee is due on {{2}}.` with sample values, then Submit | "Submitted for approval" |
| 3 | The template in the list with its status | "Template status" |
| 4 | BotBricks → WhatsApp → Templates → **Sync from WhatsApp**; `fee_reminder` appears | "BotBricks reads the business's templates and their status" |

## App Review answers (drafts: check, then paste)

**About the app**

> BotBricks (botbricks.in) is a product of ARKHAN Group Private Limited. Businesses in India, such as schools, use it to run AI agents that talk to their own contacts. With WhatsApp, a business connects its own WhatsApp number through Embedded Signup, sends approved templates (for example fee or appointment reminders), and its agent answers replies. Staff can take over any chat.

**`whatsapp_business_messaging`**

> We use this permission to send and receive messages for the businesses that connect their number to BotBricks. A business sends approved templates from our app, one at a time or as a campaign to its own contact list. Replies arrive on our webhook; the business's agent answers within the 24-hour window and staff can take over in the inbox. We also use it to register the business's phone number during Embedded Signup. Contacts on the business's do-not-contact list are not messaged.

**`whatsapp_business_management`**

> We use this permission to manage the WhatsApp assets a business shares with us in Embedded Signup: to confirm the phone number that belongs to its account, to subscribe our app to that account's webhooks, and to read its message templates and their approval status so users can choose an approved template. We do not access accounts of businesses that have not connected them.

**Instructions for the reviewer** (type the login into Meta's form yourself)

> 1. Go to https://botbricks.in/login and sign in with the test login given in this submission.
> 2. Open Settings, then Integrations. The WhatsApp section shows the connected test number.
> 3. Under "Send a test message", enter a test recipient number, choose a template and press "Send test".
> 4. Open WhatsApp to see the conversation. Open WhatsApp, Templates and press "Sync from WhatsApp" to see templates.

## Data handling questions

Meta does not publish the exact wording; answer what the form asks. Facts to answer from:

- **Who is responsible for the data:** ARKHAN Group Private Limited, Plot No. 802 & 803, 5th Floor, Nexus Business Centre, Ayyappa Society, Madhapur, Hyderabad 500081, India. Contact info@edcruiter.com.
- **Companies that process it for us (service providers):** Vercel (hosting), Supabase (database), and the AI model provider set in `LLM_BASE_URL` (reads message text to write replies). **Check this list against what is really switched on**, including any separate server that runs background jobs.
- **Data from Meta:** account and phone number IDs, display number, templates, access token, message text, delivery status, sender number and profile name.
- **Protection:** HTTPS; data separated per business with database access rules; the access token is in a table only that business's admin can reach, is never shown again after saving and is not exported.
- **Government requests for data in the last 12 months, and your policy for them:** only you can answer. Do not claim a written policy you do not have.

## Fix before submitting

Found while checking the answers above, not changed in this work:

- A tenant data purge (`apps/web/src/lib/compliance/purge.ts`) leaves the WhatsApp connection, its access token and the contact threads behind.
- The retention job (`packages/jobs/src/retention.ts`) does not delete WhatsApp message text (`conversation_events`).

The privacy page promises deletion, so both should be fixed first.
