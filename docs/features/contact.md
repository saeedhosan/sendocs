# Contact — Technical Design

Visitors reach the team from the public Contact page: a message form, plus direct routes by email, WhatsApp, and LinkedIn.

## Scope

### In Scope

- A public contact form: name, email, topic, and message. No account or session needed.
- Topics: `support`, `billing`, `sales`, `privacy`, `other`.
- The message is emailed to the team inbox with Reply-To set to the sender.
- The sender gets an automatic "we received your message" email.
- Contact cards on the page: one email inbox, WhatsApp, and LinkedIn, plus the usual reply time.

### Out of Scope

- Storing messages in the database or a ticketing system.
- Attachments.
- CAPTCHA services (third-party scripts are not allowed; see `web/CLAUDE.md`).

## API Design

**`POST /api/v1/contact`** — Send a contact message.

- **Payload:** `{ "name", "email", "topic", "message", "website?" }`. No session or CSRF; the endpoint is public.
- **Response:** `202 Accepted` — Empty body. Both emails are queued.
- **Failure:** `422 Unprocessable Entity` — `validation_failed`, with `details` per field.
- **Failure:** `429 Too Many Requests` — `rate_limited`; 5 messages per hour per IP address.

Field rules: `name` 1–100 characters; `email` a strict address up to 254 characters, lower-cased; `topic` one of the five topics; `message` 10–5000 characters.

## Low-Level Design

**Spam protection**

- `website` is a honeypot. The form hides it from people and assistive technology. When it is filled, the API answers the same `202` and sends nothing, so a bot cannot tell it was caught.
- The per-IP limit keeps the form from being used to flood inboxes.
- The auto-reply never repeats the sender's name or message, so the form cannot deliver chosen text to someone else's inbox.

**Delivery**

- `ContactMailer` queues two notifications: `ContactMessageReceived` to the inbox and `ContactAutoReply` to the sender. A mail provider outage never fails the request.
- The inbox is `mail.contact.address` (`MAIL_CONTACT_ADDRESS`), falling back to `MAIL_FROM_ADDRESS`.
- The web cards read `VITE_EMAIL_CONTACT`, `VITE_CONTACT_LINKEDIN`, and `VITE_CONTACT_WHATSAPP` (international number, digits only; the WhatsApp card is hidden when it is empty).

### Core Components

**ContactController** — Validates, checks the honeypot, and hands off to the mailer.

**ContactMessageRequest** — Field rules and normalization.

**ContactTopic** — The topic enum and its labels.

**ContactMailer** — Queues the inbox email and the auto-reply.

## Testing

- A valid message returns 202 and queues both emails; the inbox email has Reply-To set to the sender.
- The auto-reply contains neither the message nor the sender's name.
- A filled honeypot returns 202 and sends nothing.
- Each invalid field returns 422 with its `details` key.
- The sixth message in an hour from one address returns 429.
