/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{vue,js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: '#F7F8FA',
        card: '#FFFFFF',
        border: '#EAEDF2',
        text: '#111827',
        textsub: '#6B7280',
        accent: '#2563EB',
        income: '#10B981',
        expense: '#EF4444',
      },
      borderRadius: {
        card: '14px',
        btn: '10px',
      },
    },
  },
  plugins: [],
}
