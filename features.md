# aiDesk: Features

aiDesk is a multi-company help desk built around email. Customers write to a company's normal support mailbox. Their emails become tickets automatically, the team works them in one shared dashboard, and AI helps sort tickets, route them and suggest answers.

---

## For customers

Customers never need an account, a portal or a password. Everything works by email.

- **Email the address you already know.** Customers write to the company's existing support mailbox (Microsoft 365 / Outlook or any IMAP/SMTP provider), and every email becomes a ticket.
- **Replies arrive as normal emails.** Agent responses go out from the company's own mailbox, so they land in the customer's inbox, in the same thread.
- **Just hit reply.** A customer's reply is added to their existing ticket instead of opening a duplicate.
- **Cc'd colleagues stay in the loop.** Anyone copied on the original email is kept on the thread.
- **Attachments are kept.** Files, and even screenshots pasted straight into the email body, are captured on the ticket.
- **An instant reply after hours.** An email sent outside working hours gets an automatic reply in the company's own words, so the customer knows it was received.
- **A satisfaction survey in one click.** When a ticket is closed, the customer gets a link to a short survey. They answer each question by tapping one of 5 smiley faces and can add a comment. No login is needed, and it works on phone or desktop.
- **A public status page.** Customers can check whether your services are up, follow any ongoing issue step by step, and see planned maintenance, all on one simple page with no login. It refreshes itself every minute.
- **Arabic and English.** The survey and every customer-facing page are available in both languages, including full right-to-left layout.

---

## For agents

### A clear ticket workflow
- **Status flow:** New → Pending → In progress → Closed, so everyone knows where each ticket stands.
- **Take ownership** of a ticket in one click, or **reassign** it to any teammate. Every handover is recorded in the ticket's assignment history.
- **Close with a solution.** Closing a ticket requires a written solution, which builds the team's knowledge base over time.
- **Reopen with a reason.** A closed ticket can be reopened, and the reason is logged in the activity feed.
- **Create tickets manually** for phone calls and walk-ins, then assign them to yourself or a teammate.
- **Archive** finished tickets to keep the lists clean. They stay available in the Archived tickets view.

### Working a ticket
- **Reply to the customer** from the ticket. The email goes out from the company mailbox, with attachments and Cc's.
- **Internal notes** are visible to the team only and never emailed to the customer.
- **@mention a teammate** in a note to pull them in. They are notified instantly.
- **A full activity feed** shows every reply, note, customer response, reopen and archive in one timeline.
- **Categories and tags** keep tickets organized and searchable. Admins can search for similar tickets and tag them all in one go, rename a tag on all its tickets at once, or merge two tags that mean the same thing.
- **Suggested past solutions** (AI): similar tickets that were already solved, with their solutions, shown right on the ticket.

### Staying on top of the work
- **Live notifications** pop up the moment a new ticket arrives, and when someone replies or adds a note to one of your tickets.
- **A notification inbox** keeps every update with a preview, plus mark-as-read and mark-all-as-read, split into pages so it stays fast no matter how much history builds up.
- **Celebrate every win** — if your company switches it on, a little party popper bursts on everyone's screen whenever any agent closes a ticket.
- **Agent badges** — reward your team with badges you design: milestones like 100, 300 or 1,000 closed tickets are awarded automatically, the month's fastest responder and quickest closer are crowned on the 1st of every month, and you can hand out monthly honors like "Month hero" yourself. Agents get notified and see their badges on their profile, with the month and year for monthly awards; managers see everyone's badges on the performance page.
- **Personal reminders:** set a date, time and note on any ticket, and get an email when it's due.
- **Time tracking:** a start/stop timer on every ticket, with a per-agent breakdown of time spent. Starting a timer on another ticket stops the previous one automatically.
- **Inbox view:** prefer working like in Outlook? Choose the inbox view in your profile and the tickets page fills the window like a mail app: folders with live counts (my open tickets, unassigned, all open, and each status), the ticket list grouped by day, and the open ticket side by side. Read, reply, take over, reassign and close without leaving the list. New tickets are in bold, a dot marks tickets with an update you haven't read, and it works on phones too. Each employee picks the view they like, and it follows them to any computer.
- **Smart ticket lists:** switch between all tickets and only yours, filter by status (with live counts) and by date range, and optionally auto-refresh.
- **Dashboard home** with ticket totals by status and your most recent tickets.
- **My performance:** your own assigned, open and closed tickets, and your average resolution time.

---

## For supervisors

- **Team performance:** tickets assigned, open and closed per agent, plus average resolution time, over any date range. The numbers cover tickets received in the chosen period, so they always match the ticket list for the same dates, however many tickets you have.
- **Reports:** tickets opened per day, hours logged per day, top requesters, most common issues, tickets by status, and busiest days of the week and hours of the day.

---

## For company admins

### Team management
- **Invite agents by email.** They set their own password through a secure invitation link.
- **Skills per agent**, used by AI to route each ticket to the right person.
- **Supervisor role** to give team leads visibility into team performance and reports.
- **Disable an agent** instantly. A disabled agent can't log in or receive tickets.

### Mailbox and email handling
- **Connect the company mailbox:** Microsoft 365 / Outlook (secure sign-in with Microsoft) or any IMAP/SMTP provider.
- **Automatic junk filtering**, so spam doesn't become tickets.
- **Blocked senders list:** mail from these addresses is ignored completely.
- **Bounce and auto-reply protection:** delivery failures and out-of-office replies are filtered out, so they never create tickets or mail loops.
- **Clean ticket text:** quoted email history and signatures are removed, so agents see only the customer's new message.
- **Auto-assignment:** new tickets go to a default agent until someone takes ownership.
- **New-ticket email alerts** sent to any address you choose.

### Working hours
- **Set working hours** for each day of the week, in the company's time zone.
- **Write your own out-of-hours auto-reply**, sent automatically to anyone who emails outside those hours.

### Customer satisfaction survey
- **Turn it on with one switch** in settings.
- **Build your own survey:** add, edit, reorder and remove questions. Every question is answered with 5 smiley faces.
- **Write your own survey email:** customize the message and the link text. `{subject}` inserts the ticket subject.
- **Results dashboard:**
  - Overall satisfaction scores.
  - Each question ranked from lowest score up, so problem areas stand out immediately.
  - Satisfaction per agent.
  - Every individual response and customer comment, filterable by agent and date.

### AI (bring your own key)
- **Choose your provider:** OpenAI, Anthropic (Claude) or Google Gemini, using your company's own API key. Keys are stored encrypted.
- **Automatic classification that learns from your team** sorts each new ticket into a category. It reuses the tags you already have, and follows the ones your admins corrected or confirmed on similar tickets, so it tags more like your team over time.
- **Agent suggestion** recommends the best agent based on skills.
- **Suggested past solutions** search previously solved tickets for answers to new ones.
- **Junk detection** for mailboxes that have no built-in spam signal.
- **Usage tracking:** a monthly AI usage total is shown in settings.
- AI is fully optional. Everything works without it.

### Status page
- **Your own service status page** at a short address you choose (for example /status/your-company), with your logo and colors. Switch it on in settings.
- **List your services** (email, internet, VPN, anything your customers rely on) and set each one's status: operational, degraded, partial outage, major outage or under maintenance. A banner at the top sums it up.
- **Report incidents and post updates** (investigating, identified, monitoring, resolved), so customers see what's happening without opening a ticket. Resolving can put the affected services back to operational in one step.
- **Schedule maintenance** customers won't miss: a highlighted card with the title and date that opens to a live countdown, clear start and end times, the affected services and your updates. At the start time the main message at the top switches by itself to the maintenance title and the systems it affects, and goes back to normal when the planned time ends.
- **30 days of history** so customers can see past incidents and how they were handled, as a tidy list of titles and dates that open for the details.
- **Update it from your phone with Telegram.** Message your own Telegram bot in plain words, such as "email is down, we're looking into it", and AI prepares the update. You check the draft and tap Publish; nothing goes public before that. It can report, update and resolve incidents, schedule maintenance and change a service's status, in English or Arabic. (Needs AI switched on.)
- **Let your other tools post updates.** Create an API key so an AI agent or monitoring tool can read your services and publish updates on its own. Keys can be revoked at any time.

### Branding
- **Your logo and colors** throughout the help desk, including your own colors for the dashboard status cards.

---

## Platform

- **Multi-company:** one platform hosts many companies, each completely isolated from the others.
- **Platform admin** creates companies and invites each company's admin.
- **Roles:** platform admin, company admin, supervisor and agent, each seeing only what it should.
- **Bilingual:** full Arabic and English interface with right-to-left support.
- **Secure by design:**
  - Data isolation is enforced in the database itself, not just the app.
  - Login is invite-only, with no public sign-up.
  - Logins, password resets and comments are rate-limited.
  - Upload types and sizes are restricted.
  - Password reset works by email.
- **Personal profile** with language and auto-refresh preferences.
- **Cloud hosted:** runs on Vercel and Supabase, with nothing to install.
