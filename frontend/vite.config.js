import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/auth": {
        target: "https://group-4-m7011e-ltu.se",
        changeOrigin: true,
        cookieDomainRewrite: "localhost",
        configure: (proxy) => {
          proxy.on("proxyRes", (proxyRes) => {
            const setCookie = proxyRes.headers["set-cookie"];
            if (setCookie) {
              proxyRes.headers["set-cookie"] = setCookie.map((cookie) =>
                cookie.replace(/;\s*Secure/gi, "")
              );
            }
          });
        },
      },
      "/user": { target: "https://group-4-m7011e-ltu.se", changeOrigin: true },
      "/activities": { target: "https://group-4-m7011e-ltu.se", changeOrigin: true },
      "/shoes": { target: "https://group-4-m7011e-ltu.se", changeOrigin: true },
      "/paces": { target: "https://group-4-m7011e-ltu.se", changeOrigin: true },
    },
  },
});