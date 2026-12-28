-- Staff tools: walk-in bookings without an account, and attendance per court-time
ALTER TABLE "Booking" ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "Booking" ADD COLUMN "guestName" TEXT, ADD COLUMN "guestPhone" TEXT;
-- Only walk-ins may have no account
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_user_or_walkin" CHECK ("userId" IS NOT NULL OR "source" = 'walkin');

ALTER TABLE "BookingItem" ADD COLUMN "attendance" TEXT, ADD COLUMN "attendanceAt" TIMESTAMP(3), ADD COLUMN "attendanceById" TEXT;
