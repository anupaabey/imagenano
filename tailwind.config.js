/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: { sans: ['"Instrument Sans"', 'system-ui', 'sans-serif'] },
      colors: { accent: { DEFAULT: '#2f5bff', soft: '#7d98ff' } },
    },
  },
  plugins: [],
};
