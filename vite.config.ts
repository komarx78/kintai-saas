import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    emptyOutDir: false,
    chunkSizeWarningLimit: 2000,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/,
            },
            {
              name: 'vendor-supabase',
              test: /node_modules[\\/]@supabase[\\/]/,
            },
            {
              name: 'vendor-icons',
              test: /node_modules[\\/]lucide-react[\\/]/,
            },
            {
              name: 'vendor-utils',
              test: /node_modules[\\/]/,
            },
            {
              name: 'official-docs',
              test: /src[\\/]components[\\/](Official|.*DocMasterInspector)/,
            },
            {
              name: 'company-settings',
              test: /src[\\/]pages[\\/]CompanySettingsDashboard/,
            },
            {
              name: 'onboarding-admin',
              test: /src[\\/]pages[\\/]OnboardingAdminDashboard/,
            },
            {
              name: 'payroll-suite',
              test: /src[\\/]components[\\/](PayslipManagement|BonusManagement|SalaryLedgerDashboard|PayrollAdvancedToolsPanel)/,
            },
          ],
        },
      },
    },
  },
})
