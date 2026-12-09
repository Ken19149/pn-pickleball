-- CreateTable
CREATE TABLE "Court" (
    "id" SERIAL NOT NULL,
    "name" JSONB NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Court_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WeeklyHours" (
    "weekday" INTEGER NOT NULL,
    "openMinute" INTEGER,
    "closeMinute" INTEGER,

    CONSTRAINT "WeeklyHours_pkey" PRIMARY KEY ("weekday")
);

-- CreateTable
CREATE TABLE "DateOverride" (
    "date" DATE NOT NULL,
    "closed" BOOLEAN NOT NULL DEFAULT false,
    "openMinute" INTEGER,
    "closeMinute" INTEGER,
    "note" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DateOverride_pkey" PRIMARY KEY ("date")
);

-- CreateTable
CREATE TABLE "CourtBlock" (
    "id" TEXT NOT NULL,
    "courtId" INTEGER,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CourtBlock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceBand" (
    "id" SERIAL NOT NULL,
    "weekdays" INTEGER[],
    "startMinute" INTEGER NOT NULL,
    "endMinute" INTEGER NOT NULL,
    "price" INTEGER NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PriceBand_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Promotion" (
    "id" SERIAL NOT NULL,
    "name" JSONB NOT NULL,
    "description" JSONB,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "weekdays" INTEGER[],
    "startMinute" INTEGER,
    "endMinute" INTEGER,
    "courtIds" INTEGER[],
    "type" TEXT NOT NULL,
    "value" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Promotion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Booking" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdById" TEXT,
    "source" TEXT NOT NULL DEFAULT 'online',
    "status" TEXT NOT NULL,
    "holdExpiresAt" TIMESTAMP(3),
    "totalAmount" INTEGER NOT NULL,
    "paidAt" TIMESTAMP(3),
    "paymentMethod" TEXT,
    "note" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Booking_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BookingItem" (
    "id" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "courtId" INTEGER NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "price" INTEGER NOT NULL,
    "basePrice" INTEGER NOT NULL,
    "breakdown" JSONB NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "BookingItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CourtBlock_startsAt_idx" ON "CourtBlock"("startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "Booking_code_key" ON "Booking"("code");

-- CreateIndex
CREATE INDEX "Booking_userId_createdAt_idx" ON "Booking"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "Booking_status_holdExpiresAt_idx" ON "Booking"("status", "holdExpiresAt");

-- CreateIndex
CREATE INDEX "BookingItem_courtId_startsAt_idx" ON "BookingItem"("courtId", "startsAt");

-- CreateIndex
CREATE INDEX "BookingItem_bookingId_idx" ON "BookingItem"("bookingId");

-- AddForeignKey
ALTER TABLE "CourtBlock" ADD CONSTRAINT "CourtBlock_courtId_fkey" FOREIGN KEY ("courtId") REFERENCES "Court"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BookingItem" ADD CONSTRAINT "BookingItem_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BookingItem" ADD CONSTRAINT "BookingItem_courtId_fkey" FOREIGN KEY ("courtId") REFERENCES "Court"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- No two active bookings may overlap on the same court (SPEC §6). btree_gist was enabled in the init migration.
ALTER TABLE "BookingItem" ADD CONSTRAINT "BookingItem_no_overlap"
  EXCLUDE USING gist ("courtId" WITH =, tsrange("startsAt", "endsAt") WITH &&) WHERE (active);
ALTER TABLE "BookingItem" ADD CONSTRAINT "BookingItem_valid_range" CHECK ("endsAt" > "startsAt");

-- Defaults agreed with Panupun on 2026-12-09 (SPEC §6, §7). Everything is editable in the staff area.
INSERT INTO "Court" ("name", "sortOrder", "updatedAt") VALUES
  ('{"th":"คอร์ต 1","en":"Court 1","zh":"1号场"}', 1, now()),
  ('{"th":"คอร์ต 2","en":"Court 2","zh":"2号场"}', 2, now()),
  ('{"th":"คอร์ต 3","en":"Court 3","zh":"3号场"}', 3, now());

-- Every day 07:00–22:00
INSERT INTO "WeeklyHours" ("weekday", "openMinute", "closeMinute")
  SELECT d, 420, 1320 FROM generate_series(0, 6) AS d;

-- 07:00–17:00 350 THB, 17:00–22:00 400 THB
INSERT INTO "PriceBand" ("weekdays", "startMinute", "endMinute", "price", "sortOrder") VALUES
  ('{}', 420, 1020, 350, 1),
  ('{}', 1020, 1320, 400, 2);

-- Opening promotion until 31 Jan 2027: 50 THB off every hour (→ 300 / 350)
INSERT INTO "Promotion" ("name", "description", "startDate", "endDate", "weekdays", "courtIds", "type", "value", "updatedAt") VALUES
  ('{"th":"โปรโมชันเปิดสนาม","en":"Opening promotion","zh":"开业优惠"}',
   '{"th":"ลด 50 บาททุกชั่วโมง ถึง 31 ม.ค. 2570","en":"50 THB off every hour until 31 Jan 2027","zh":"至 2027 年 1 月 31 日每小时减 50 泰铢"}',
   '2026-12-01', '2027-01-31', '{}', '{}', 'amount', 50, now());
