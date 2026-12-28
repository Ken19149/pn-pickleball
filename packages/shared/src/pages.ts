/**
 * Content pages (SPEC §11): Rules, Privacy and Terms, edited per language in Staff area →
 * Pages. Until someone saves a page, the drafts below are shown. Bodies are simple Markdown
 * (see renderMarkdown in the web app) and may contain {placeholders} that are filled from
 * the current booking settings, so the rules never disagree with how the system behaves.
 */
import type { BookingRules } from './booking.ts'
import type { Locale } from './i18n/index.ts'

export const PAGE_SLUGS = ['rules', 'privacy', 'terms'] as const
export type PageSlug = (typeof PAGE_SLUGS)[number]
export const isPageSlug = (s: unknown): s is PageSlug => PAGE_SLUGS.includes(s as PageSlug)

export type PageContent = { title: string; body: string }
export type PageDto = PageContent & {
  slug: PageSlug
  locale: Locale
  /** The language actually shown (falls back to Thai when this one is empty) */
  shownLocale: Locale
  updatedAt: string | null
}
/** Staff area → Pages: every language of one page. */
export type AdminPageDto = {
  slug: PageSlug
  pages: Record<Locale, PageContent & { saved: boolean; updatedAt: string | null; updatedBy: string | null }>
}

/** Placeholders a page may use; filled in from the booking settings. */
export const PAGE_PLACEHOLDERS = ['daysAhead', 'holdMinutes', 'changeHoursBefore', 'maxChanges', 'ticketHoursBefore', 'ticketValidDays'] as const

export function fillPage(body: string, rules: BookingRules): string {
  const vars: Record<string, number> = {
    daysAhead: rules.daysAhead,
    holdMinutes: rules.holdMinutes,
    changeHoursBefore: rules.changeHoursBefore,
    maxChanges: rules.maxChanges,
    ticketHoursBefore: rules.ticketHoursBefore,
    ticketValidDays: rules.ticketValidDays,
  }
  return body.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m))
}

/** Drafts shipped with the system. Club rules are a starting point: check them with the club. */
export const DEFAULT_PAGES: Record<PageSlug, Record<Locale, PageContent>> = {
  rules: {
    th: {
      title: 'กติกาและข้อตกลง',
      body: `## การจองคอร์ท
- จองล่วงหน้าได้สูงสุด {daysAhead} วัน
- หลังเลือกเวลา มีเวลาชำระเงิน {holdMinutes} นาที หากไม่ชำระ เวลานั้นจะว่างให้ผู้อื่นจอง
- ชำระด้วย PromptPay การจองจะยืนยันเมื่อชำระเงินแล้ว และจะได้รับข้อความทาง LINE

## เปลี่ยนเวลา ยกเลิก และตั๋ว
- การจองที่ชำระแล้วไม่สามารถยกเลิกหรือขอคืนเงินได้ ไม่ว่ากรณีใดๆ
- เปลี่ยนวันหรือเวลาได้ถึง {changeHoursBefore} ชั่วโมงก่อนเริ่มเล่น ได้ {maxChanges} ครั้งต่อการจอง หากเวลาใหม่ราคาสูงกว่า ชำระส่วนต่าง หากถูกกว่า ไม่มีเงินคืน
- เก็บชั่วโมงไว้เป็นตั๋วได้ถึง {ticketHoursBefore} ชั่วโมงก่อนเริ่มเล่น แล้วใช้จองเวลาอื่นภายหลัง หรือส่งให้เพื่อน
- หากมาไม่ได้ ให้ผู้อื่นมาเล่นแทนได้
- หากสโมสรต้องปิดคอร์ท (เช่น ซ่อมบำรุง) การจองของคุณจะเปลี่ยนเป็นตั๋วเต็มมูลค่าที่ชำระไว้ ใช้จองเวลาอื่นภายหลังได้ และเราจะแจ้งให้ทราบทาง LINE

## ที่สโมสร
- กรุณามาถึงก่อนเวลาเล็กน้อย และแสดงรหัสการจองที่เคาน์เตอร์
- ใส่รองเท้าพื้นยางที่ไม่ทิ้งรอยบนพื้นคอร์ท
- เริ่มและเลิกตรงเวลา เพื่อให้ผู้เล่นคิวถัดไปได้เล่นเต็มเวลา
- ดูแลอุปกรณ์และพื้นที่ส่วนรวม

มีคำถาม ติดต่อเราทาง LINE`,
    },
    en: {
      title: 'Rules & policies',
      body: `## Booking a court
- You can book up to {daysAhead} days ahead.
- After choosing your times you have {holdMinutes} minutes to pay. If you do not pay, the times are freed for others.
- Pay with PromptPay. The booking is confirmed once paid, and you get a LINE message.

## Changes, cancelling and tickets
- Paid bookings cannot be cancelled or refunded, whatever the reason.
- You can change the date or time until {changeHoursBefore} hours before you play, {maxChanges} times per booking. A dearer time costs the difference; a cheaper time gives no money back.
- Until {ticketHoursBefore} hours before you play, you can keep the hours as a ticket and use them for another time later, or give them to a friend.
- If you cannot come, someone else may play instead.
- If the club has to close a court (for example for maintenance), your booking becomes a ticket worth everything you paid, to book another time later. We tell you on LINE.

## At the club
- Please arrive a little early and show your booking code at the counter.
- Wear non-marking court shoes.
- Start and finish on time so the next players get their full time.
- Take care of the equipment and shared areas.

Questions? Contact us on LINE.`,
    },
    zh: {
      title: '规则与条款',
      body: `## 预订场地
- 最多可提前 {daysAhead} 天预订。
- 选好时间后有 {holdMinutes} 分钟付款时间，未付款则该时间将释放给其他人。
- 使用 PromptPay 付款。付款后预订即确认，并会收到 LINE 消息。

## 更改、取消和球票
- 已付款的预订无论任何原因都不能取消或退款。
- 开始前 {changeHoursBefore} 小时内可更改日期或时间，每个预订最多 {maxChanges} 次。新时间更贵需补差价，更便宜不退差价。
- 开始前 {ticketHoursBefore} 小时内，可将时数保留为球票，以后预订其他时间或转赠朋友。
- 如果您不能来，可以让别人代替打球。
- 如果俱乐部需要关闭场地（例如维修），您的预订将转为价值等同于所付金额的球票，可以后预订其他时间。我们会通过 LINE 通知您。

## 在俱乐部
- 请稍早到达，并在柜台出示预订编号。
- 请穿不留痕迹的球鞋。
- 请准时开始和结束，让下一组球员打满时间。
- 请爱护器材和公共区域。

有问题请通过 LINE 联系我们。`,
    },
  },
  privacy: {
    th: {
      title: 'นโยบายความเป็นส่วนตัว',
      body: `PN Pickleball Club เก็บข้อมูลส่วนบุคคลเท่าที่จำเป็นสำหรับการจองและดูแลบัญชีของคุณ

## ข้อมูลที่เราเก็บ
- ชื่อ เบอร์โทรศัพท์ อีเมล (ถ้ามี) และรหัสผู้ใช้ LINE เมื่อเข้าสู่ระบบด้วย LINE
- การจอง การชำระเงิน ใบเสร็จ และตั๋วของคุณ
- ประวัติการเข้าสู่ระบบ: เวลา อุปกรณ์ เบราว์เซอร์ หมายเลข IP และตำแหน่งโดยประมาณ เพื่อความปลอดภัยของบัญชี

## เราใช้ข้อมูลเพื่อ
- รับจอง ยืนยัน และส่งข้อความเกี่ยวกับการจองทาง LINE หรืออีเมล
- ติดต่อคุณเมื่อจำเป็น เช่น การจองถูกเปลี่ยนหรือยกเลิก
- ทำบัญชีของสโมสร

## ผู้ให้บริการที่เกี่ยวข้อง
- Stripe ประมวลผลการชำระเงิน PromptPay
- LINE ใช้สำหรับเข้าสู่ระบบและส่งข้อความ
- Resend ใช้ส่งอีเมล
- Cloudflare ให้บริการเว็บไซต์

เราไม่ขายข้อมูลของคุณ

## สิทธิ์ของคุณ
คุณขอดู แก้ไข หรือลบบัญชีได้จากหน้าโปรไฟล์ หรือติดต่อเราทาง LINE เมื่อลบบัญชี ข้อมูลส่วนตัวจะถูกลบ ส่วนประวัติการจองที่ชำระแล้วจะเก็บไว้ตามที่กฎหมายบัญชีกำหนดโดยไม่ระบุตัวตน`,
    },
    en: {
      title: 'Privacy policy',
      body: `PN Pickleball Club keeps only the personal data needed for your bookings and your account.

## What we keep
- Your name, phone number, email (if you give one) and your LINE user ID when you log in with LINE.
- Your bookings, payments, receipts and tickets.
- Your login history: time, device, browser, IP address and approximate location, to keep your account safe.

## What we use it for
- Taking and confirming bookings, and sending booking messages by LINE or email.
- Contacting you when needed, for example when a booking is changed or cancelled.
- The club's accounts.

## Services we use
- Stripe processes PromptPay payments.
- LINE is used for logging in and for messages.
- Resend sends emails.
- Cloudflare serves the website.

We do not sell your data.

## Your rights
You can see and correct your details, or ask for your account to be deleted, on your profile page or by contacting us on LINE. When an account is deleted, personal data is removed; paid bookings are kept without your name for the club's accounts, as the law requires.`,
    },
    zh: {
      title: '隐私政策',
      body: `PN Pickleball Club 只保存预订和账户所需的个人数据。

## 我们保存的数据
- 姓名、电话、邮箱（如提供），以及使用 LINE 登录时的 LINE 用户 ID。
- 您的预订、付款、收据和球票。
- 登录记录：时间、设备、浏览器、IP 地址和大致位置，用于保护账户安全。

## 用途
- 接受和确认预订，并通过 LINE 或邮件发送预订消息。
- 必要时联系您，例如预订被更改或取消。
- 俱乐部记账。

## 使用的服务
- Stripe 处理 PromptPay 付款。
- LINE 用于登录和发送消息。
- Resend 发送邮件。
- Cloudflare 提供网站服务。

我们不会出售您的数据。

## 您的权利
您可以在个人资料页面查看和修改信息、申请删除账户，或通过 LINE 联系我们。删除账户后，个人数据将被删除；已付款的预订将按法律要求匿名保留以供记账。`,
    },
  },
  terms: {
    th: {
      title: 'ข้อกำหนดการใช้งาน',
      body: `การจองผ่านเว็บไซต์นี้ถือว่าคุณยอมรับข้อกำหนดต่อไปนี้

- การจองจะสมบูรณ์เมื่อชำระเงินแล้ว ราคาที่แสดงเป็นเงินบาท
- การจองที่ชำระแล้วไม่มีการคืนเงิน การเปลี่ยนเวลาและตั๋วเป็นไปตาม[กติกาและข้อตกลง](/rules)
- กรุณาให้ข้อมูลที่ถูกต้อง โดยเฉพาะเบอร์โทรศัพท์ เพื่อให้เราติดต่อได้
- ผู้เล่นรับผิดชอบความปลอดภัยของตนเองระหว่างเล่น และดูแลทรัพย์สินส่วนตัว
- สโมสรอาจปิดคอร์ทเพื่อซ่อมบำรุงหรือเหตุจำเป็น หากกระทบการจองของคุณ การจองจะเปลี่ยนเป็นตั๋วเต็มมูลค่าเพื่อใช้ภายหลัง และเราจะแจ้งให้ทราบ
- สโมสรอาจระงับบัญชีที่ใช้งานในทางที่ผิด

ติดต่อเราทาง LINE หากมีคำถาม`,
    },
    en: {
      title: 'Terms of use',
      body: `By booking on this website you agree to these terms.

- A booking is complete once it is paid. Prices are in Thai baht.
- Paid bookings are not refunded. Changes and tickets follow the [rules & policies](/rules).
- Please give correct details, especially your phone number, so we can reach you.
- Players are responsible for their own safety while playing, and for their belongings.
- The club may close courts for maintenance or when necessary. If this affects your booking, it becomes a ticket worth everything you paid, to use later, and we tell you.
- The club may suspend accounts that are misused.

Questions? Contact us on LINE.`,
    },
    zh: {
      title: '使用条款',
      body: `在本网站预订即表示您同意以下条款。

- 付款后预订才算完成。价格以泰铢计。
- 已付款的预订不予退款。更改和球票按照[规则与条款](/rules)执行。
- 请提供正确信息，尤其是电话号码，以便我们联系您。
- 球员需自行负责打球时的安全和个人物品。
- 俱乐部可能因维修或必要情况关闭场地。如影响您的预订，预订将转为等值球票供以后使用，我们会通知您。
- 俱乐部可暂停被滥用的账户。

有问题请通过 LINE 联系我们。`,
    },
  },
}
