-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "amountDue" INTEGER,
ADD COLUMN     "changeCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "creditAmount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "replacesId" TEXT,
ADD COLUMN     "ticketHours" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "ticketId" TEXT;

-- Existing bookings: everything was charged
UPDATE "Booking" SET "amountDue" = "totalAmount";
ALTER TABLE "Booking" ALTER COLUMN "amountDue" SET NOT NULL;

-- CreateTable
CREATE TABLE "Ticket" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "sourceBookingId" TEXT NOT NULL,
    "hours" INTEGER NOT NULL,
    "value" INTEGER NOT NULL,
    "remainingHours" INTEGER NOT NULL,
    "remainingValue" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "expiresAt" TIMESTAMP(3),
    "giftToken" TEXT,
    "giftCreatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Ticket_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Ticket_code_key" ON "Ticket"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Ticket_sourceBookingId_key" ON "Ticket"("sourceBookingId");

-- CreateIndex
CREATE UNIQUE INDEX "Ticket_giftToken_key" ON "Ticket"("giftToken");

-- CreateIndex
CREATE INDEX "Ticket_ownerId_status_idx" ON "Ticket"("ownerId", "status");

-- CreateIndex
CREATE INDEX "Booking_replacesId_idx" ON "Booking"("replacesId");

-- CreateIndex
CREATE INDEX "Booking_ticketId_idx" ON "Booking"("ticketId");

-- AddForeignKey
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_replacesId_fkey" FOREIGN KEY ("replacesId") REFERENCES "Booking"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_sourceBookingId_fkey" FOREIGN KEY ("sourceBookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A ticket can never go below zero
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_remaining_check" CHECK ("remainingHours" >= 0 AND "remainingValue" >= 0);
