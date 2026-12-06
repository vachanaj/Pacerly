import { createContext, useContext, useState } from 'react'

const AuthContext = createContext(null)
export const useAuth = () => useContext(AuthContext)

// Mock auth: replace login/logout with calls to your real backend.
export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try { return JSON.parse(localStorage.getItem('pacerly:user')) } catch { return null }
  })

  const login = async (email, password) => {
    if (!email || password.length < 4) throw new Error('Enter your email and a password of at least 4 characters.')
    const u = { email, name: email.split('@')[0] }
    localStorage.setItem('pacerly:user', JSON.stringify(u))
    setUser(u)
  }
  const logout = () => {
    localStorage.removeItem('pacerly:user')
    setUser(null)
  }
  return <AuthContext.Provider value={{ user, login, logout }}>{children}</AuthContext.Provider>
}
