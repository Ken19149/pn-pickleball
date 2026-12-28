import { BrowserRouter, Route, Routes } from 'react-router'
import { Layout } from './components/Layout.tsx'
import { ComingSoon, Home } from './pages/Home.tsx'
import { ContentPage } from './pages/ContentPage.tsx'
import { ForgotPassword, Login, ResetPassword, Signup } from './pages/auth.tsx'
import { Profile } from './pages/Profile.tsx'
import { Book } from './pages/Book.tsx'
import { BookingDetail, MyBookings } from './pages/Bookings.tsx'
import { Receipt } from './pages/Receipt.tsx'
import { StaffSecurity } from './pages/TwoFactor.tsx'
import { StepUpProvider } from './components/StepUp.tsx'
import { AdminHome, AdminLayout } from './pages/admin/AdminLayout.tsx'
import { UserDetail, Users } from './pages/admin/Users.tsx'
import { Audit } from './pages/admin/Audit.tsx'
import { Texts } from './pages/admin/Texts.tsx'
import { Dashboard } from './pages/admin/Dashboard.tsx'
import { Backups } from './pages/admin/Backups.tsx'
import { System } from './pages/admin/System.tsx'
import { NewBooking } from './pages/admin/NewBooking.tsx'
import { Pages } from './pages/admin/Pages.tsx'
import { Integrations } from './pages/admin/Integrations.tsx'
import { Day } from './pages/admin/Day.tsx'
import { Week } from './pages/admin/Week.tsx'
import { AdminBookingDetailPage, AdminBookings } from './pages/admin/Bookings.tsx'
import { Schedule } from './pages/admin/Schedule.tsx'
import { Pricing } from './pages/admin/Pricing.tsx'
import { TicketGift, Tickets } from './pages/Tickets.tsx'

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="book" element={<Book />} />
          <Route path="bookings" element={<MyBookings />} />
          <Route path="bookings/:id" element={<BookingDetail />} />
          <Route path="bookings/:id/receipt" element={<Receipt />} />
          <Route path="tickets" element={<Tickets />} />
          <Route path="tickets/gift/:token" element={<TicketGift />} />
          <Route path="login" element={<Login />} />
          <Route path="signup" element={<Signup />} />
          <Route path="forgot-password" element={<ForgotPassword />} />
          <Route path="reset-password" element={<ResetPassword />} />
          <Route path="profile" element={<StepUpProvider><Profile /></StepUpProvider>} />
          <Route path="staff/security" element={<StaffSecurity />} />
          <Route path="rules" element={<ContentPage slug="rules" />} />
          <Route path="privacy" element={<ContentPage slug="privacy" />} />
          <Route path="terms" element={<ContentPage slug="terms" />} />
          <Route path="*" element={<ComingSoon />} />
        </Route>
        <Route path="admin" element={<AdminLayout />}>
          <Route index element={<AdminHome />} />
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="today" element={<Day />} />
          <Route path="week" element={<Week />} />
          <Route path="bookings" element={<AdminBookings />} />
          <Route path="bookings/new" element={<NewBooking />} />
          <Route path="bookings/:id" element={<AdminBookingDetailPage />} />
          <Route path="schedule" element={<Schedule />} />
          <Route path="pricing" element={<Pricing />} />
          <Route path="users" element={<Users />} />
          <Route path="users/:id" element={<UserDetail />} />
          <Route path="texts" element={<Texts />} />
          <Route path="pages" element={<Pages />} />
          <Route path="audit" element={<Audit />} />
          <Route path="integrations" element={<Integrations />} />
          <Route path="backups" element={<Backups />} />
          <Route path="system" element={<System />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
