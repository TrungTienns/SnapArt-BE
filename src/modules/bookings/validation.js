import { z } from "zod";

const studioCalendar = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" });

export function studioToday() {
  return studioCalendar.format(new Date());
}

export const bookingInput = z.object({
  workshopId: z.string().regex(/^[a-z0-9-]{1,64}$/, "Choose a workshop."),
  preferredDate: z.iso.date({ error: "Enter a valid preferred date." }).refine(
    (date) => date >= "1000-01-01",
    "Enter a valid preferred date.",
  ),
  // A realistic maximum group size for a photography workshop session.
  // Using the DB column max (INT UNSIGNED = 4 294 967 295) makes no business sense.
  seatCount: z.number().int().min(1).max(50, "Group size cannot exceed 50."),
  contactName: z.string().trim().min(1, "Enter your name.").max(100),
  contactEmail: z.string().trim().pipe(z.email().max(254)),
  contactPhone: z.string().trim().max(30)
    .regex(/^\+?[\d ()-]+$/, "Enter a valid phone number.")
    .transform((phone) => phone.replace(/[ ()-]/g, ""))
    .pipe(z.string().regex(/^\+?\d{8,15}$/, "Enter a phone number with 8 to 15 digits.")),
  notes: z.string().trim().max(500).optional().transform((notes) => notes || null),
});
