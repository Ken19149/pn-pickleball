import { BrowserRouter, Route, Routes } from 'react-router'
import { Layout } from './components/Layout.tsx'
import { ComingSoon, Home } from './pages/Home.tsx'
import { ForgotPassword, Login, ResetPassword, Signup } from './pages/auth.tsx'
import { Profile } from './pages/Profile.tsx'
import { StaffSecurity } from './pages/TwoFactor.tsx'
import { StepUpProvider } from './components/StepUp.tsx'
import { AdminHome, AdminLayout } from './pages/admin/AdminLayout.tsx'
import { UserDetail, Users } from './pages/admin/Users.tsx'
import { Audit } from './pages/admin/Audit.tsx'
import { Integrations } from './pages/admin/Integrations.tsx'

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="book" element={<ComingSoon />} />
          <Route path="bookings" element={<ComingSoon />} />
          <Route path="login" element={<Login />} />
          <Route path="signup" element={<Signup />} />
          <Route path="forgot-password" element={<ForgotPassword />} />
          <Route path="reset-password" element={<ResetPassword />} />
          <Route path="profile" element={<StepUpProvider><Profile /></StepUpProvider>} />
          <Route path="staff/security" element={<StaffSecurity />} />
          <Route path="*" element={<ComingSoon />} />
        </Route>
        <Route path="admin" element={<AdminLayout />}>
          <Route index element={<AdminHome />} />
          <Route path="users" element={<Users />} />
          <Route path="users/:id" element={<UserDetail />} />
          <Route path="audit" element={<Audit />} />
          <Route path="integrations" element={<Integrations />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
