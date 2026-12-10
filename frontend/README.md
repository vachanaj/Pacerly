# Pacerly

    npm install
    npm run dev

Routes: `/` landing → `/login` → `/dashboard` (protected).
Auth, shoes and runs are mocked with localStorage. Replace `login`/`logout` in `src/auth.jsx`
and the `usePersisted` hook in `src/pages/Dashboard.jsx` with calls to your backend.
Pace rule (`recommendedPace`): shoe-type base pace + up to 30 s/km as the shoe reaches its lifespan.
