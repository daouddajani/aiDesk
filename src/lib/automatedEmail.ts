// Bounces (NDRs) and auto-responder replies are skipped like junk during
// mailbox polling. Without this, the out-of-hours auto-reply bounces back as
// "Undeliverable: We received your message: …", becomes a new ticket, gets
// auto-replied to again, and loops every poll.
const AUTOMATED_SENDER = /^(postmaster|mailer-daemon|microsoftexchange[^@]*)@/i;
const AUTOMATED_SUBJECT =
  /^(undeliverable:|delivery status notification|mail delivery failed|returned mail:|delivery has failed|automatic reply:|auto-reply:|out of office)/i;

export function isAutomatedEmail(fromEmail: string | null, subject: string | null): boolean {
  return (
    (fromEmail !== null && AUTOMATED_SENDER.test(fromEmail.trim())) ||
    (subject !== null && AUTOMATED_SUBJECT.test(subject.trim()))
  );
}
