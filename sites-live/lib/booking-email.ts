import { requireDatabase, runtimeEnv } from "@/lib/runtime";

type BookingNotice = {
  id: string; owner_email: string; service_title: string; requested_date: string;
  requested_time: string; customer_name: string; customer_email: string; customer_phone: string; notes: string;
};

// Retry with the same provider idempotency key, so a timeout cannot duplicate mail.
export async function deliverBookingNotice(bookingId: string): Promise<boolean> {
  const db = requireDatabase();
  const notice = await db.prepare(`SELECT b.*,p.owner_email FROM booking_email_notifications n
    JOIN profile_bookings b ON b.id=n.booking_id JOIN profiles p ON p.id=b.profile_id
    WHERE n.booking_id=? AND n.status='pending' LIMIT 1`).bind(bookingId).first<BookingNotice>();
  if (!notice) return true;
  if (!runtimeEnv.RESEND_API_KEY) return false;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${runtimeEnv.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": `taplex-booking-${notice.id}` },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          from: runtimeEnv.PASSWORD_RESET_FROM_EMAIL || "TapLex <accounts@taplex.co>",
          to: [notice.owner_email],
          subject: "New TapLex booking request",
          text: bookingNoticeText(notice),
        }),
      });
      if (!response.ok) {
        if (response.status !== 429 && response.status < 500) break;
        continue;
      }
      await db.prepare("UPDATE booking_email_notifications SET status='sent' WHERE booking_id=?").bind(bookingId).run();
      return true;
    } catch { /* Leave the persisted notification pending for retry. */ }
  }
  console.error(JSON.stringify({ event: "booking.email.pending", bookingId }));
  return false;
}

export function bookingNoticeText(notice: BookingNotice): string {
  return `You have a new booking request on TapLex.\n\nService: ${notice.service_title}\nCustomer: ${notice.customer_name}\nRequested date: ${notice.requested_date}\nRequested time: ${notice.requested_time} (as entered by the customer; confirm the time zone with them)\nEmail: ${notice.customer_email || "Not provided"}\nPhone: ${notice.customer_phone || "Not provided"}\nNotes: ${notice.notes || "None"}\n\nThis is a request, not a confirmed appointment. Review and confirm it in your booking inbox:\nhttps://taplex.co/dashboard/profile#booking-inbox`;
}
